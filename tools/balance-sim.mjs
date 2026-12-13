#!/usr/bin/env node
// 14일 캠페인 경제·평판 흐름을 전략별로 돌려 보는 밸런스 시뮬레이터.
// 실제 게임 규칙 함수(손님 수, 판매 평판, 업그레이드 카드)를 그대로 가져다 쓰고,
// 손으로 하는 부분(걷기, 타이밍 조리)은 실력 프로필의 확률로 대신한다.
// 목적: "이것만 하면 이긴다" 같은 지배 전략이 있는지, 승리가 너무 이르거나 늦지 않은지 본다.
//
//   node tools/balance-sim.mjs           사람이 읽는 표
//   node tools/balance-sim.mjs --json    기계가 읽는 결과
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { calculateReputationGuestBonus, calculateScheduledGuestCount, shapeArrivalForRush } from "../js/domain/demand.js";
import { calculateSalePriceG, calculateSaleReputationDelta, DIRECT_SERVICE_DEFAULTS } from "../js/domain/direct-service.js";
import {
  createRunEffectEvaluator,
  getRunUpgradeCard,
  offerRunUpgrades,
  ZERO_RUN_UPGRADE_EFFECTS,
} from "../js/domain/run-upgrades.js";
import {
  getIncident,
  getPerk,
  offerIncident,
  rogueliteRecordForNewRun,
} from "../js/domain/roguelite.js";
import { bestRoutePlan, getRouteNodeType, routeFor } from "../js/domain/route-map.js";
import { COOK_JUDGMENT } from "../js/domain/timing-cook.js";
import { ORDER_TIMEOUT_REPUTATION_DELTA } from "../js/domain/orders.js";
import { calculateDailyFixedCostG } from "../js/domain/day-initialization.js";
import { adjustIngredientPriceG, challengeSaleAdjustment, NO_CHALLENGE_SALE_RULES } from "../js/domain/challenge.js";
import { catchUpForWalkouts, catchUpSalePriceBonusBp, isCalmRouteType } from "../js/domain/catch-up.js";
import {
  GUEST_KIND,
  GUEST_PARTY_RULES,
  guestKindRules,
  cravingSaleEffects,
  guestKindSaleAdjustment,
  planGuestParties,
  todayCravingRecipeId,
} from "../js/domain/guest-kinds.js";
import { COMFORT_PATIENCE_MS_PER_POINT, DECOR_CATALOG } from "../js/domain/tavern-decor.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readJson(relative) {
  return JSON.parse(await readFile(path.join(root, relative), "utf8"));
}

// 결정론적 난수. 같은 시드면 같은 결과가 나와야 표를 비교할 수 있다.
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

// 실력 프로필. 걷기와 묶어 조리하는 손 속도는 "한 접시에 드는 초"로 뭉뚱그렸다.
// 지도상 화로↔테이블이 15~25타일, 이동 150px/s(약 4.7타일/s)라 왕복만 6~10초가 든다.
// timeoutRate는 밀려서 놓치는 손님이 아니라 실수(엉뚱한 테이블, 깜빡함)로 놓치는 비율이다.
// 밀려서 놓치는 건 아래 영업 시간 줄 세우기가 직접 계산한다.
export const SKILL_PROFILES = Object.freeze({
  casual: { label: "처음 하는 사람", secondsPerDish: 15, perfectRate: 0.3, failureRate: 0.12, timeoutRate: 0.06 },
  steady: { label: "익숙한 사람", secondsPerDish: 11, perfectRate: 0.6, failureRate: 0.04, timeoutRate: 0.02 },
  expert: { label: "잘하는 사람", secondsPerDish: 8, perfectRate: 0.85, failureRate: 0.01, timeoutRate: 0.0 },
});

// 도전 단계별 목표(가장 좋은 전략의 승률 %, [하한, 상한]). docs/roguelite-plan.md 10절에서 정하고 14절에서 다시 맞췄다.
// tools/validate-balance.mjs가 LADDER_SEED_COUNT개 시드로 재서 한 시드만큼 여유를 두고 확인하고,
// tools/balance-ladder.mjs가 벗어난 칸을 표시한다. 처음 하는 사람의 3~4단계는 목표가 없다(0~100).
export const LADDER_SEED_COUNT = 48;
export const LADDER_TARGETS = Object.freeze({
  casual: [[60, 80], [20, 40], [5, 20], [0, 100], [0, 100], [0, 0]],
  steady: [[85, 100], [70, 85], [55, 70], [40, 55], [25, 45], [10, 30]],
  expert: [[90, 100], [90, 100], [90, 100], [90, 100], [75, 100], [50, 80]],
});

// 메뉴 전략. pick(unlocked, { cravingId })의 cravingId는 오늘의 입맛(guest-kinds.js, 준비 단계에 보인다).
// craving: 마진 제일 좋은 요리 + 오늘의 입맛 요리(입맛이 그 요리면 둘째 요리). 날마다 둘째 자리가 바뀐다.
export const MENU_STRATEGIES = Object.freeze({
  single: { label: "마진 제일 좋은 요리 하나만", pick: (unlocked) => [bestMargin(unlocked)] },
  rotate: { label: "열린 요리 전부 돌리기", pick: (unlocked) => unlocked },
  topTwo: { label: "마진 좋은 요리 둘", pick: (unlocked) => byMargin(unlocked).slice(0, 2) },
  craving: { label: "제일 좋은 요리 + 오늘의 입맛", pick: (unlocked, { cravingId = null } = {}) => {
    const sorted = byMargin(unlocked);
    const craving = sorted.find((dish) => dish.recipeId === cravingId);
    if (!craving || craving === sorted[0]) return sorted.slice(0, 2);
    return [sorted[0], craving];
  } },
});

function byMargin(unlocked) {
  return [...unlocked].sort((a, b) => b.marginG - a.marginG);
}

function bestMargin(unlocked) {
  return [...unlocked].sort((a, b) => b.marginG - a.marginG)[0];
}

// 카드 고르는 방식. 실제 게임처럼 매일 3장이 나오고(보물 상자 날은 유물) 그중 하나를 고른다.
// 유물은 늘 일반 카드보다 먼저 고르고, 유물끼리는 아래 순서를 따른다.
const CARD_PRIORITY = Object.freeze({
  // 손님 욕심: 손님 수·제값 한도·인내심을 먼저, 값 카드는 그다음. 2차 카드는 예전 다섯 장 뒤에 둔다.
  greedyGuests: [
    "card.signboard", "card.regular_menu", "card.chef_pride", "card.warm_tea", "card.seasoned_pan",
    "card.daily_special", "card.spice_pouch", "card.tally_sticks", "card.lantern_row", "card.prep_board", "card.bulk_order", "card.greeter",
    // 3차 카드는 2차 뒤에.
    "card.rope_line", "card.night_ledger", "card.mise_en_place", "card.forager_basket", "card.signed_contract", "card.quiet_corner",
    "card.goodwill_jar",
  ],
  // 평판: 평판이 오르는 카드를 먼저.
  reputation: [
    "card.chef_pride", "card.regular_menu", "card.signboard", "card.seasoned_pan", "card.warm_tea",
    "card.greeter", "card.spice_pouch", "card.daily_special", "card.prep_board", "card.tally_sticks", "card.lantern_row", "card.bulk_order",
    "card.quiet_corner", "card.goodwill_jar", "card.mise_en_place", "card.signed_contract", "card.forager_basket", "card.night_ledger",
    "card.rope_line",
  ],
});
// 유물 순서는 "그 유물 하나를 들고 5단계를 시작했을 때 판 끝 순자산이 얼마나 느나"(익숙한·잘하는 사람 평균)로 잰 순위다.
// 조건부 유물(지도 칸·맛·빚)은 시뮬레이션 전략이 그 조건을 노리지 않으므로 값어치가 낮게 나오는 편이다.
// overrides.relicChoice === "value"면 고정 순서 대신 남은 날 동안의 값어치를 어림해서 고른다(비교용).
// 3차 유물(문장 셋, 이웃의 냄비, 길드 면허장, 전리품 벽, 빚쟁이의 배짱, 잔불 화덕)도 같은 방식으로 잰 자리에 끼웠다.
const RELIC_PRIORITY = Object.freeze([
  "relic.demon_cleaver", "relic.golden_ladle", "relic.kings_ledger", "relic.ember_hearth", "relic.lucky_coin",
  "relic.bottomless_pot", "relic.dragon_ember", "relic.guild_charter", "relic.debtors_gambit", "relic.price_board",
  "relic.moneylender_seal", "relic.tasting_menu", "relic.ferment_jar",
  "relic.honey_crock", "relic.adventurer_banner", "relic.harvest_charm", "relic.haggler_scales", "relic.abacus",
  "relic.brine_barrel", "relic.spice_rack", "relic.brass_bell", "relic.kitchen_crest", "relic.ledger_crest",
  "relic.wide_awning", "relic.early_kettle",
  "relic.mercenary_tab", "relic.gilded_cloche", "relic.festival_lanterns", "relic.paid_stamp", "relic.pepper_mill",
  "relic.trophy_wall", "relic.neighbor_pot", "relic.hall_crest",
  "relic.hourglass", "relic.tavern_songbook", "relic.gossip_jar", "relic.regulars_board", "relic.mimic_chest",
  "relic.copper_pots",
]);

function cardRank(cardPriority, cardId) {
  const relicIndex = RELIC_PRIORITY.indexOf(cardId);
  if (relicIndex >= 0) return relicIndex - 100;
  const commonIndex = CARD_PRIORITY[cardPriority].indexOf(cardId);
  return commonIndex >= 0 ? commonIndex : 99;
}

// 갈림길 사건 고르는 방식. 카드 성향과 짝을 맞춘다: 손님 욕심 = 손님·값, 평판 = 평판을 아낀다.
const INCIDENT_WEIGHTS = Object.freeze({
  greedyGuests: { reputationDelta: 4, guestCountBonus: 9, salePriceBonusBp: 0.08, dishQualityBonus: 0.5,
    perfectCookPriceBonusBp: 0.04, patienceBonusMs: 0.0012, varietyLimitBonus: 5, saleReputationBonus: 6, timingWindowBonusMs: 0.05,
    perfectCookReputationBonus: 5, marketPriceBonusBp: -0.03 },
  reputation: { reputationDelta: 12, guestCountBonus: 5, salePriceBonusBp: 0.04, dishQualityBonus: 0.3,
    perfectCookPriceBonusBp: 0.02, patienceBonusMs: 0.002, varietyLimitBonus: 6, saleReputationBonus: 10, timingWindowBonusMs: 0.05,
    perfectCookReputationBonus: 8, marketPriceBonusBp: -0.02 },
});

// 로그라이트 전 규칙: 고른 카드 효과만 더한다(세트 보너스 없음).
function plainCardEffects(picks) {
  const total = { ...ZERO_RUN_UPGRADE_EFFECTS };
  for (const cardId of picks) {
    const card = getRunUpgradeCard(cardId);
    for (const effect of card.effects ?? [card.effect]) total[RUN_EFFECT_FIELD_BY_TYPE[effect.type]] += effect.value;
  }
  return total;
}
const RUN_EFFECT_FIELD_BY_TYPE = Object.freeze({
  GUEST_COUNT_BONUS: "guestCountBonus",
  PATIENCE_BONUS_MS: "patienceBonusMs",
  TIMING_WINDOW_BONUS_MS: "timingWindowBonusMs",
  VARIETY_LIMIT_BONUS: "varietyLimitBonus",
  PERFECT_COOK_REPUTATION_BONUS: "perfectCookReputationBonus",
});

// 지도 칸 고르는 방식. 카드 성향과 짝을 맞춘다: 손님 욕심 = 대담한 길(엘리트·축제), 평판 = 안전한 길(정비·장날).
// 점수는 칸 하나가 아니라 앞길 전체의 합으로 비교한다(bestRoutePlan).
export const ROUTE_SCORES = Object.freeze({
  bold: { elite: 6, festival: 4, critic: 3, guild: 3, event: 2, market: 2, service: 1, rest: 0 },
  safe: { rest: 4, market: 4, guild: 3, service: 2, event: 2, critic: 1, festival: 1, elite: 0 },
});
const ROUTE_POLICY_BY_CARDS = Object.freeze({ greedyGuests: "bold", reputation: "safe" });

export function chooseIncidentOption(incident, policy, { daysLeft = 7 } = {}) {
  const weights = INCIDENT_WEIGHTS[policy] ?? INCIDENT_WEIGHTS.greedyGuests;
  const fieldValue = (effects) => Object.entries(effects ?? {}).reduce((sum, [field, amount]) => sum + amount * (weights[field] ?? 0), 0);
  // 판 끝까지 남는 효과는 남은 날 수만큼 값어치가 있다.
  const value = (option) => option.reputationDelta * weights.reputationDelta + fieldValue(option.effects) +
    fieldValue(option.nextDayEffects) + fieldValue(option.lastingEffects) * daysLeft;
  return [...incident.options].sort((a, b) => value(b) - value(a))[0];
}

// 시뮬레이션이 앞으로 갈 길(지금 정책 그대로 끝까지 고른다고 볼 때). 유물 값어치 어림에 쓴다.
function plannedRoutePicks(route, routePicks, fromDay, days, routeScores) {
  const planned = [...routePicks];
  for (let day = fromDay; day <= days; day += 1) {
    if (planned.some((entry) => entry.day === day)) continue;
    const node = bestRoutePlan(route, planned, day, (entry) => routeScores[entry.type] ?? 0);
    if (!node) break;
    planned.push({ day, nodeId: node.nodeId, type: node.type });
  }
  return planned;
}

/**
 * 카드 하나를 지금 고르면 남은 날 동안 대략 몇 G 값어치인가. 하루 효과는 손님·인내심·타이밍·시장값을 어림 무게로,
 * 판매 효과는 오늘 메뉴의 요리마다 실제 calculateSalePriceG/calculateSaleReputationDelta 차이로 잰다.
 * 정확한 예측이 아니라 "조건이 맞을 날이 많은 유물"을 그렇지 않은 유물보다 앞에 두려는 정도의 어림이다.
 */
function estimateCardValues(cardIds, { record, picks, incidents, routePicks, day, days, menu, skill, reputation, debtG, durationMs }) {
  const extensionsFor = (ids) => ({
    runUpgrades: { picks: ids.map((id, index) => ({ day: index + 2, cardId: id })) },
    roguelite: { ...record, incidents, routePicks },
  });
  const guests = Math.min(12, Math.floor(durationMs / (skill.secondsPerDish * 1000)));
  const repValue = reputation < 70 ? 6 : 1;
  const judgments = [[COOK_JUDGMENT.SUCCESS, skill.perfectRate], [COOK_JUDGMENT.NORMAL, 1 - skill.perfectRate]];
  const share = menu.length > 0 ? guests / menu.length : 0;
  // 요리마다 첫 접시와 질리기 직전 접시 두 번만 재고 접시 수만큼 곱한다.
  const priors = share > 1 ? [[0, 1], [2, share - 1]] : [[0, share]];
  const samples = menu.flatMap((dish) => priors.flatMap(([prior, plates]) => judgments.map(([cookJudgment, weight]) => ({
    dish, prior, weight: weight * plates,
    sale: { recipe: { ingredientRequirements: dish.requirements }, priorSameRecipeSalesToday: prior,
      saleIndexToday: prior * menu.length, cookJudgment, debtG, arrearsG: 0 },
  }))));
  const ingredients = menu.flatMap((dish) => dish.requirements);
  // 하루 효과 → G 어림. 판매 효과는 실제 가격·평판 함수로.
  const daySummary = (evaluator) => {
    let total = evaluator.day.guestCountBonus * 25 +
      evaluator.day.patienceBonusMs * 0.0008 * skill.secondsPerDish +
      Math.max(0, evaluator.day.timingWindowBonusMs) * guests * (repValue + 4) / 1000;
    for (const { dish, prior, weight, sale } of samples) {
      const effects = evaluator.sale(sale);
      total += weight * (calculateSalePriceG({ menuPriceG: dish.priceG, priorSameRecipeSalesToday: prior, dishQuality: 50,
        cookJudgment: sale.cookJudgment, upgradeEffects: effects }) +
        calculateSaleReputationDelta({ priorSameRecipeSalesToday: prior, cookJudgment: sale.cookJudgment, upgradeEffects: effects }) * repValue);
    }
    for (const requirement of ingredients) total -= (evaluator.market(requirement.ingredientId) ?? 0) / 10_000 * requirement.quantity * 12 * share;
    return total;
  };
  // 이틀에 하루씩 재고 두 배로 센다(어림이라 충분하고, 시뮬레이션이 느려지지 않게).
  const sampleDays = [];
  for (let day2 = day; day2 <= days; day2 += 2) sampleDays.push(day2);
  const without = extensionsFor(picks);
  const base = sampleDays.map((day2) => daySummary(createRunEffectEvaluator(without, day2)));
  const values = new Map();
  for (const cardId of cardIds) {
    const withCard = extensionsFor([...picks, cardId]);
    values.set(cardId, sampleDays.reduce((sum, day2, index) => sum + 2 * (daySummary(createRunEffectEvaluator(withCard, day2)) - base[index]), 0));
  }
  return values;
}

export function simulateCampaign({ content, skill, menuStrategy, cardPriority, seed = 1, overrides = {} }) {
  const { balance, recipes, ingredients } = content;
  const rng = createRng(seed);
  // 도전 단계 재료값은 게임(applyChallengeToIngredients)처럼 재료마다 반올림한 기본값에 붙는다.
  const priceOf = new Map(ingredients.map((entry) => [entry.ingredientId,
    adjustIngredientPriceG(entry.basePriceG, overrides.ingredientPriceDeltaBp ?? 0)]));
  const distributionOf = new Map(ingredients.map((entry) => [entry.ingredientId, entry.qualityDistribution]));
  // 시장에는 재료마다 그날 품질이 하나 붙는다. 같은 분포에서 뽑아 요리 품질(수량 가중 평균)을 만든다.
  const sampleQuality = (distribution) => {
    let roll = rng();
    for (const bucket of distribution) {
      if (roll < bucket.weight) return bucket.minQuality + Math.floor(rng() * (bucket.maxQuality - bucket.minQuality + 1));
      roll -= bucket.weight;
    }
    const last = distribution[distribution.length - 1];
    return last.minQuality;
  };
  const dishes = recipes.map((recipe) => ({
    recipeId: recipe.recipeId,
    priceG: recipe.basePriceG,
    costG: Math.round(recipe.ingredientRequirements.reduce((sum, requirement) =>
      sum + priceOf.get(requirement.ingredientId) * requirement.quantity, 0)),
    threshold: recipe.unlock.type === "STARTING" ? 0 : recipe.unlock.reputationThreshold,
    requirements: recipe.ingredientRequirements,
  })).map((dish) => ({ ...dish, marginG: dish.priceG - dish.costG }));

  const days = overrides.days ?? balance.campaign.days;
  const economyBalance = {
    fixedCostG: overrides.fixedCostG ?? balance.economy.fixedCostG,
    fixedCostGrowthG: overrides.fixedCostGrowthG ?? balance.economy.fixedCostGrowthG,
  };
  // 로그라이트: 판 시드(campaignId)로 카드·유물·사건이 정해진다. legacy는 메타 해금 상태(명성, 특전).
  // overrides.roguelite === false면 유물·사건·특전 없이 예전 규칙만 돈다(전후 비교용).
  const roguelite = overrides.roguelite !== false;
  const campaignId = `sim-campaign:${seed}`;
  const fullRecord = roguelite
    ? rogueliteRecordForNewRun({ seed, legacy: overrides.legacy ?? { renown: 0, selectedPerkId: null }, seasonId: overrides.seasonId })
    : { relicPool: [], startRelicIds: [], perkId: null, incidents: [] };
  // 부분 비교용: relics === false면 유물 풀을 비우고, incidents === false면 갈림길 사건을 건너뛴다.
  const trimmed = overrides.relics === false ? { ...fullRecord, relicPool: [], startRelicIds: [] } : fullRecord;
  // 유물 하나의 값어치를 재려고 들고 시작하게 할 수 있다(overrides.startRelicIds).
  const record = overrides.startRelicIds ? { ...trimmed, startRelicIds: [...trimmed.startRelicIds, ...overrides.startRelicIds] } : trimmed;
  const perk = record.perkId ? getPerk(record.perkId) : null;
  let cashG = (overrides.startCashG ?? balance.campaign.startCashG) + (perk?.startCashDeltaG ?? 0);
  let debtG = overrides.startDebtG ?? balance.campaign.startDebtG;
  let reputation = balance.campaign.startReputation + (perk?.startReputationDelta ?? 0);
  const target = balance.campaign.targetReputation;
  const picks = [];
  const incidents = [];
  const routePicks = [];
  // 지도: overrides.route === false면 지도 없이 예전처럼 매일 사건이 온다(전후 비교용).
  const useRoute = roguelite && overrides.route !== false;
  const route = useRoute ? routeFor(campaignId) : null;
  const routeScores = overrides.routeScores ?? ROUTE_SCORES[overrides.routePolicy ?? ROUTE_POLICY_BY_CARDS[cardPriority] ?? "bold"];
  const log = [];
  let debtClearedDay = null;
  let reputationReachedDay = null;
  let bankrupt = false;
  let arrearsStreak = 0;
  // 장식: overrides.decorPolicy === "buy"면 준비 단계에서 오늘 재료값을 남기고 살 수 있는 장식을 산다.
  // 아늑함 1마다 손님 인내심 +0.5초(js/domain/tavern-decor.js). 기본은 사지 않는다(예전 규칙과 같다).
  const decorPolicy = overrides.decorPolicy ?? "none";
  const ownedDecor = [];
  let comfort = 0;
  // 동네 인심(catch-up.js): 어제 기다리다 떠난 손님 수로 오늘 인내심·첫 접시 값 도움이 정해진다.
  // overrides.catchUp === false면 도움 없이 돈다(전후 비교용). 도전 판매 규칙은 overrides.challengeSale.
  let walkoutsYesterday = 0;
  let catchUpDays = 0;
  const challengeSale = overrides.challengeSale ?? NO_CHALLENGE_SALE_RULES;
  const finalRepay = overrides.finalRepay ?? "allIn";
  const craving = roguelite && overrides.craving !== false;

  for (let day = 1; day <= days; day += 1) {
    let routeType = null;
    if (route && day >= 2) {
      const node = bestRoutePlan(route, routePicks, day, (entry) => routeScores[entry.type] ?? 0);
      routePicks.push({ day, nodeId: node.nodeId, type: node.type });
      routeType = getRouteNodeType(node.type);
      reputation = Math.max(0, Math.min(100, reputation + routeType.reputationDelta));
    }
    if (day >= 2) {
      const yesterday = routePicks.find((entry) => entry.day === day - 1);
      const offers = offerRunUpgrades({
        campaignId,
        day,
        state: { picks: picks.map((cardId, index) => ({ day: index + 2, cardId })) },
        relicPool: record.relicPool,
        ownedRelicIds: record.startRelicIds,
        relicDay: Boolean(yesterday && getRouteNodeType(yesterday.type).grantsRelicNextDay),
      });
      const relicOffers = offers.filter((cardId) => getRunUpgradeCard(cardId).rarity !== "common");
      let chosen;
      if (relicOffers.length > 0 && overrides.relicChoice === "value") {
        // 비교용: 유물을 고정 순서 대신 남은 날 동안의 값어치를 실제 규칙 함수로 어림해서 고른다.
        const plannedRoute = route ? plannedRoutePicks(route, routePicks, day, days, routeScores) : routePicks;
        const provisionalUnlocked = dishes.filter((dish) => reputation >= dish.threshold);
        const provisionalMenu = MENU_STRATEGIES[menuStrategy].pick(provisionalUnlocked, {
          cravingId: craving ? todayCravingRecipeId({ campaignId, day, recipeIds: provisionalUnlocked.map((dish) => dish.recipeId) }) : null,
        });
        const context = { record, picks, incidents, routePicks: plannedRoute, day, days, menu: provisionalMenu, skill, reputation, debtG,
          durationMs: balance.service.durationMs };
        const values = estimateCardValues(relicOffers, context);
        chosen = [...relicOffers].sort((a, b) => values.get(b) - values.get(a) ||
          cardRank(cardPriority, a) - cardRank(cardPriority, b))[0];
      } else {
        chosen = [...offers].sort((a, b) => cardRank(cardPriority, a) - cardRank(cardPriority, b))[0];
      }
      if (chosen) picks.push(chosen);
    }
    const incidentDay = route ? routeType?.type === "event" : true;
    const incidentId = roguelite && overrides.incidents !== false && incidentDay ? offerIncident({ campaignId, day }) : null;
    if (incidentId) {
      const incident = getIncident(incidentId);
      // 사건 하나의 선택지 값어치를 재려고 고정할 수 있다(overrides.incidentChoices[incidentId] = optionId).
      const forced = overrides.incidentChoices?.[incidentId];
      const option = incident.options.find((candidate) => candidate.optionId === forced) ??
        chooseIncidentOption(incident, cardPriority, { daysLeft: days - day });
      incidents.push({ day, incidentId, optionId: option.optionId });
      reputation = Math.max(0, Math.min(100, reputation + option.reputationDelta));
    }
    const simExtensions = {
      runUpgrades: { picks: picks.map((cardId, index) => ({ day: index + 2, cardId })) },
      roguelite: { ...record, incidents, routePicks },
    };
    const evaluator = roguelite ? createRunEffectEvaluator(simExtensions, day) : null;
    const upgradeEffects = roguelite ? evaluator.day : plainCardEffects(picks);
    const effects = {
      guests: upgradeEffects.guestCountBonus,
      patienceMs: upgradeEffects.patienceBonusMs,
      timingMs: Math.max(0, upgradeEffects.timingWindowBonusMs),
    };
    const catchUp = catchUpForWalkouts(overrides.catchUp === false ? 0 : walkoutsYesterday,
      { calmDay: isCalmRouteType(routeType?.type) });
    effects.patienceMs += catchUp.patienceBonusMs;
    if (catchUp.active) catchUpDays += 1;
    // 장날 같은 시장값 보정은 오늘 산 재료(= 오늘 낸 요리의 원가)에만 붙는다. 재료별 유물 할인도 같은 함수로 본다.
    const ingredientBp = (ingredientId) => (roguelite
      ? evaluator.market(ingredientId) ?? 0
      : upgradeEffects.marketPriceBonusBp ?? 0);
    // 게임(market.js effectiveMarketUnitPriceG)처럼 시장값 보정은 ±50%에서 막힌다.
    const unlocked = dishes.filter((dish) => reputation >= dish.threshold).map((dish) => {
      const bps = dish.requirements.map((requirement) => Math.max(-5_000, Math.min(5_000, ingredientBp(requirement.ingredientId))));
      // 요리마다 다른 값 보정(이번 철 요리, 맛 유물)은 메뉴를 고를 때 보이므로 마진 순위에 넣는다(r12).
      const dishBp = roguelite ? (evaluator.sale({ recipe: { ingredientRequirements: dish.requirements } }).salePriceBonusBp ?? 0) -
        (upgradeEffects.salePriceBonusBp ?? 0) : 0;
      const marginG = Math.round(dish.priceG * (10_000 + dishBp) / 10_000);
      if (bps.every((bp) => bp === 0)) return dishBp === 0 ? dish : { ...dish, marginG: marginG - dish.costG };
      const costG = Math.max(1, Math.round(dish.requirements.reduce((sum, requirement, index) =>
        sum + priceOf.get(requirement.ingredientId) * requirement.quantity * (10_000 + bps[index]) / 10_000, 0)));
      return { ...dish, costG, marginG: marginG - costG };
    });
    // 오늘의 입맛: 열린 요리 중 하나(준비 단계에 보인다). overrides.craving === false면 없다(전후 비교용).
    const cravingId = craving ? todayCravingRecipeId({ campaignId, day, recipeIds: unlocked.map((dish) => dish.recipeId) }) : null;
    const menu = MENU_STRATEGIES[menuStrategy].pick(unlocked, { cravingId });
    const eventDelta = overrides.eventGuestDelta ?? 0;
    const guests = calculateScheduledGuestCount(eventDelta + calculateReputationGuestBonus(reputation) + effects.guests);
    if (decorPolicy === "buy") {
      const ingredientReserveG = guests * Math.max(...menu.map((dish) => dish.costG));
      for (const decor of DECOR_CATALOG) {
        if (ownedDecor.includes(decor.decorId) || reputation < decor.unlockReputation) continue;
        if (cashG - ingredientReserveG < decor.costG) continue;
        cashG -= decor.costG;
        comfort += decor.comfort;
        ownedDecor.push(decor.decorId);
      }
    }
    const comfortPatienceMs = comfort * COMFORT_PATIENCE_MS_PER_POINT;
    const durationMs = balance.service.durationMs;
    const patienceMs = Math.max(20_000, (overrides.basePatienceMs ?? balance.service.basePatienceMs) + effects.patienceMs + comfortPatienceMs);
    const perfectRate = Math.min(0.98, skill.perfectRate + effects.timingMs / 1000);
    const timeoutRate = Math.max(0, skill.timeoutRate - (effects.patienceMs + comfortPatienceMs) / 100_000);

    const dishQualityToday = new Map(menu.map((dish) => {
      const total = dish.requirements.reduce((sum, requirement) => sum + requirement.quantity, 0);
      const weighted = dish.requirements.reduce((sum, requirement) =>
        sum + sampleQuality(distributionOf.get(requirement.ingredientId)) * requirement.quantity, 0);
      return [dish.recipeId, Math.floor(weighted / total)];
    }));
    let revenueG = 0;
    let costG = 0;
    let reputationDelta = 0;
    const soldByRecipe = new Map();
    let served = 0;
    // 실제 게임처럼 손님은 몰리는 시간대에 더 많이 오고(demand.js의 같은 변환), 앉자마자 주문한다.
    // 플레이어는 한 번에 한 접시만 들 수 있어서 접시를 하나씩 처리한다. 인내심 안에 못 가져가면 손님이 떠난다.
    // 손님은 일행(2~3명이 같이)으로 묶여 오고 종류(바쁜 모험가·단골·평론가)가 있다. 게임과 같은
    // planGuestParties 규칙을 쓰고, 도착 시각도 일행 단위로 칸을 나눈다(demand.js와 같은 모양).
    // overrides.guestKinds === false면 예전처럼 모두 혼자 온 보통 손님이다(전후 비교용).
    const parties = overrides.guestKinds === false
      ? Array.from({ length: guests }, () => ({ size: 1, kinds: [GUEST_KIND.NORMAL] }))
      : planGuestParties({ day, guestCount: guests, nextInt: (bound) => Math.floor(rng() * bound) });
    const arrivals = [];
    const kinds = [];
    const bucketWidth = Math.floor(durationMs / parties.length);
    parties.forEach((party, index) => {
      const partyAt = shapeArrivalForRush(index * bucketWidth + Math.floor(rng() * bucketWidth), durationMs, overrides.rush);
      party.kinds.forEach((kind, member) => {
        arrivals.push(Math.min(durationMs - 1, Math.max(arrivals.at(-1) ?? 0, partyAt + member * GUEST_PARTY_RULES.memberArrivalGapMs)));
        kinds.push(kind);
      });
    });
    let handsFreeAtMs = 0;
    let walkoutsToday = 0;
    // 마지막 날은 아침(마지막 준비)에 빚을 다 갚느라 재료값을 덜 남겼을 수 있다. 그날 산 재료만큼만 팔 수 있어서
    // 남은 돈(고정비 뺀 몫)이 바닥나면 더 못 판다(게임의 품절, 평판·인심 영향 없음). 다른 날은 늘 하루치 재료값을 남긴다.
    let ingredientBudgetG = day === days && finalRepay === "allIn"
      ? Math.max(0, cashG - calculateDailyFixedCostG(economyBalance, day)) : Infinity;
    for (let guest = 0; guest < guests; guest += 1) {
      // 손님은 메뉴에서 고르는데, 같은 요리가 평판 한도를 넘기면 현명한 플레이어는 다른 요리를 권할 수 없다.
      // 그래서 손님 선택은 메뉴 안에서 고르게 퍼진다고 본다.
      const dish = menu[guest % menu.length];
      const kind = kinds[guest];
      const kindRules = guestKindRules(kind);
      const guestPatienceMs = Math.min(60_000, Math.max(20_000, patienceMs + kindRules.patienceDeltaMs));
      const orderedAtMs = arrivals[guest];
      const deliveredAtMs = Math.max(handsFreeAtMs, orderedAtMs) + skill.secondsPerDish * 1000;
      const tooLate = deliveredAtMs > orderedAtMs + guestPatienceMs || deliveredAtMs > durationMs;
      // 동네 인심은 기다리다 떠난 손님(게임의 주문 시간 초과)만 센다. 영업이 끝나 정리된 손님은 세지 않는다.
      if (!tooLate && ingredientBudgetG < dish.costG) continue;
      const mistake = !tooLate && rng() < timeoutRate;
      if (tooLate || mistake) {
        reputationDelta += ORDER_TIMEOUT_REPUTATION_DELTA;
        if (mistake || deliveredAtMs > orderedAtMs + guestPatienceMs) walkoutsToday += 1;
        continue;
      }
      handsFreeAtMs = deliveredAtMs;
      const roll = rng();
      costG += dish.costG;
      ingredientBudgetG -= dish.costG;
      if (roll < skill.failureRate) continue; // 태운 요리: 재료만 날림
      const judgment = roll < skill.failureRate + perfectRate ? COOK_JUDGMENT.SUCCESS : COOK_JUDGMENT.NORMAL;
      const prior = soldByRecipe.get(dish.recipeId) ?? 0;
      const cravingEffects = cravingSaleEffects(cravingId, dish.recipeId);
      // 판매 조건(재료 맛, 요리별 첫 접시, 하루 몇 번째 접시, 판정, 빚·연체)이 붙은 카드·유물은 접시마다 다시 본다.
      const runSaleEffects = roguelite ? evaluator.sale({
        recipe: { ingredientRequirements: dish.requirements },
        priorSameRecipeSalesToday: prior,
        saleIndexToday: served,
        cookJudgment: judgment,
        debtG,
        arrearsG: Math.max(0, -cashG),
        catchUpActive: catchUp.active,
        guildLevied: challengeSaleAdjustment(challengeSale, { saleIndexToday: served, perfect: false }).levyBp < 0,
      }) : upgradeEffects;
      const saleEffects = cravingEffects.craving
        ? { ...runSaleEffects, varietyLimitBonus: (runSaleEffects.varietyLimitBonus ?? 0) + cravingEffects.varietyLimitBonus }
        : runSaleEffects;
      // 단골은 기억하는 요리(가장 잘 낸 요리)를 시키므로 받은 요리가 곧 좋아하는 요리라고 본다.
      const guestAdjustment = guestKindSaleAdjustment({
        plan: kind === GUEST_KIND.REGULAR ? { guestKind: kind, favoriteRecipeId: dish.recipeId } : { guestKind: kind },
        recipeId: dish.recipeId,
        cookJudgment: judgment,
      });
      // 게임(direct-service.js saleRuleBreakdown)처럼 동네 인심 값과 도전 판매 규칙(길드 몫, 까다로운 손님)을 더한다.
      const ruleBp = catchUpSalePriceBonusBp(catchUp, served) +
        challengeSaleAdjustment(challengeSale, { saleIndexToday: served, perfect: judgment === COOK_JUDGMENT.SUCCESS }).totalBp;
      const extraBp = ruleBp + guestAdjustment.salePriceBonusBp + cravingEffects.salePriceBonusBp;
      reputationDelta += Math.max(0, calculateSaleReputationDelta({
        priorSameRecipeSalesToday: prior,
        cookJudgment: judgment,
        configuration: DIRECT_SERVICE_DEFAULTS,
        upgradeEffects: saleEffects,
      }) + guestAdjustment.reputationDelta);
      soldByRecipe.set(dish.recipeId, prior + 1);
      revenueG += calculateSalePriceG({
        menuPriceG: dish.priceG,
        priorSameRecipeSalesToday: prior,
        dishQuality: overrides.ignoreQuality ? undefined
          : Math.min(100, dishQualityToday.get(dish.recipeId) + (judgment === COOK_JUDGMENT.SUCCESS ? 10 : 0)),
        cookJudgment: judgment,
        configuration: overrides.repeatPriceBp === undefined ? DIRECT_SERVICE_DEFAULTS
          : { ...DIRECT_SERVICE_DEFAULTS, repeatSalePriceBp: overrides.repeatPriceBp },
        upgradeEffects: extraBp === 0 ? saleEffects
          : { ...saleEffects, salePriceBonusBp: (saleEffects.salePriceBonusBp ?? 0) + extraBp },
      });
      served += 1;
    }
    walkoutsYesterday = walkoutsToday;
    reputation = Math.max(0, Math.min(100, reputation + reputationDelta));
    // 마지막 날 밤에는 다음 날이 없으니 평판이 식지 않는다(실제 게임도 다음 날 준비 때 식힌다).
    const decay = overrides.reputationDecay && day < days ? overrides.reputationDecay(reputation) : 0;
    reputation = Math.max(0, reputation - decay);
    const todayFixedCostG = calculateDailyFixedCostG(economyBalance, day);
    cashG += revenueG - costG - todayFixedCostG;
    // 게임(terminal-result.js)처럼 못 낸 고정비가 한도 이상이면 그날 바로, 한도 밑이라도 이틀 이어지면 파산이다.
    if (cashG < 0) {
      arrearsStreak += 1;
      if (-cashG >= balance.bankruptcy.arrearsThresholdG ||
        arrearsStreak >= balance.bankruptcy.consecutiveArrearsThreshold) { bankrupt = true; }
    } else {
      arrearsStreak = 0;
    }
    // 빚은 다음 날 준비 단계에서만 갚을 수 있다(economy.js, 연체가 없을 때). 그래서 다음 날 재료값만 남기고 전부 갚는다.
    // 마지막 날은 다음 준비 단계가 없어 그날 번 돈으로는 못 갚는다. 그 전 밤(= 마지막 날 준비)까지 갚은 것만 친다.
    // 마지막 준비(마지막 날 아침)는 빚을 갚을 마지막 기회다. 다음 날 고정비만 남기면 빚이 다 갚아지는 판은 그렇게 갚고
    // (남는 돈으로 마지막 날 재료를 산다), 그래도 모자라는 판은 예전처럼 하루치 재료값을 남긴다(어차피 못 이기니 장사라도 한다).
    // 고정비를 남겼으니 파산하지 않고, 승패는 이 밤에 정해진다. overrides.finalRepay === "reserve"면 늘 재료값을 남긴다(예전 방식).
    const lastFixedCostG = calculateDailyFixedCostG(economyBalance, days);
    const lastPrep = day === days - 1 && finalRepay === "allIn" && cashG - lastFixedCostG >= debtG;
    const reserveG = lastPrep ? lastFixedCostG : guests * Math.max(...menu.map((dish) => dish.costG));
    const canRepay = day < days && cashG >= 0;
    const repayG = canRepay ? Math.max(0, Math.min(debtG, cashG - reserveG)) : 0;
    debtG -= repayG;
    cashG -= repayG;
    if (debtG === 0 && debtClearedDay === null) debtClearedDay = day;
    if (reputation >= target && reputationReachedDay === null) reputationReachedDay = day;
    log.push({ day, guests, served, menu: menu.map((dish) => dish.recipeId), revenueG, reputation, debtG, cashG });
    if (bankrupt) break;
  }
  const victory = !bankrupt && debtG === 0 && reputation >= target;
  const soldTotal = log.reduce((sum, entry) => sum + entry.served, 0);
  return {
    victory, bankrupt, debtClearedDay, reputationReachedDay, finalReputation: reputation, finalCashG: cashG, finalDebtG: debtG,
    days: log.length, soldTotal, catchUpDays, picks, incidents, routePicks, ownedDecor, comfort, log, seasonId: record.seasonId ?? null,
  };
}

/**
 * r12: 판마다 얼마나 다른가. 같은 실력·전략으로 여러 시드를 돌려
 *   - mainMenus: 6일차부터 가장 자주 낸 메뉴 짝(판의 "주력 메뉴")이 몇 가지 나왔나, 가장 흔한 짝의 몫(topShare)
 *   - seasons: 나온 이번 철 종류 수
 *   - distance: 두 판의 지문(이번 철, 고른 카드·유물, 고른 갈림길 선택지, 지나간 지도 칸 종류) Jaccard 거리 평균(0 같음 ~ 1 전혀 다름)
 * 을 잰다. validate-balance의 runs-differ-across-seeds와 balance-ladder --variety가 쓴다.
 */
export function measureRunVariety(content, { seeds, skill = "steady", menuStrategy = "topTwo", cardPriority = "reputation", overrides = {} }) {
  const runs = seeds.map((seed) => simulateCampaign({ content, skill: SKILL_PROFILES[skill], menuStrategy, cardPriority, seed, overrides }));
  const mainMenus = new Map();
  for (const run of runs) {
    const counts = new Map();
    for (const entry of run.log.filter((item) => item.day >= 6)) {
      const key = [...entry.menu].sort().join("+");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const main = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? "-";
    mainMenus.set(main, (mainMenus.get(main) ?? 0) + 1);
  }
  const fingerprint = (run) => new Set([
    ...(run.seasonId ? [run.seasonId] : []),
    ...run.picks,
    ...run.incidents.map((entry) => `${entry.incidentId}:${entry.optionId}`),
    ...run.routePicks.map((entry) => `route:${entry.type}:${entry.day}`),
  ]);
  const prints = runs.map(fingerprint);
  let distance = 0;
  let pairs = 0;
  for (let a = 0; a < prints.length; a += 1) {
    for (let b = a + 1; b < prints.length; b += 1) {
      const shared = [...prints[a]].filter((key) => prints[b].has(key)).length;
      distance += 1 - shared / new Set([...prints[a], ...prints[b]]).size;
      pairs += 1;
    }
  }
  const sortedMenus = [...mainMenus].sort((a, b) => b[1] - a[1]);
  return {
    runs: runs.length,
    wins: runs.filter((run) => run.victory).length,
    mainMenus: Object.fromEntries(sortedMenus),
    distinctMainMenus: mainMenus.size,
    topShare: sortedMenus.length === 0 ? 0 : sortedMenus[0][1] / runs.length,
    seasons: new Set(runs.map((run) => run.seasonId).filter(Boolean)).size,
    distance: pairs === 0 ? 0 : distance / pairs,
  };
}

export async function loadContent() {
  const [balance, recipeData, ingredientData] = await Promise.all([
    readJson("data/balance.json"),
    readJson("data/recipes.json"),
    readJson("data/ingredients.json"),
  ]);
  return { balance, recipes: recipeData.recipes, ingredients: ingredientData.ingredients };
}

export function runMatrix(content, { seeds = [1, 2, 3, 4, 5], overrides = {} } = {}) {
  const rows = [];
  for (const [skillId, skill] of Object.entries(SKILL_PROFILES)) {
    for (const menuStrategy of Object.keys(MENU_STRATEGIES)) {
      for (const cardPriority of Object.keys(CARD_PRIORITY)) {
        const runs = seeds.map((seed) => simulateCampaign({ content, skill, menuStrategy, cardPriority, seed, overrides }));
        const average = (values) => {
          const present = values.filter((value) => value !== null);
          return present.length === 0 ? null : Math.round((present.reduce((a, b) => a + b, 0) / present.length) * 10) / 10;
        };
        rows.push({
          skill: skillId,
          menuStrategy,
          cardPriority,
          winRate: runs.filter((run) => run.victory).length / runs.length,
          debtClearedDay: average(runs.map((run) => run.debtClearedDay)),
          reputationReachedDay: average(runs.map((run) => run.reputationReachedDay)),
          finalCashG: average(runs.map((run) => run.finalCashG)),
          finalReputation: average(runs.map((run) => run.finalReputation)),
        });
      }
    }
  }
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const content = await loadContent();
  const rows = runMatrix(content);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    console.log("skill   menu    cards         win   debt0  rep70  cash   rep");
    for (const row of rows) {
      console.log([
        row.skill.padEnd(7), row.menuStrategy.padEnd(7), row.cardPriority.padEnd(13),
        String(Math.round(row.winRate * 100)).padStart(3) + "%",
        String(row.debtClearedDay ?? "-").padStart(6), String(row.reputationReachedDay ?? "-").padStart(6),
        String(row.finalCashG).padStart(6), String(row.finalReputation).padStart(5),
      ].join(" "));
    }
  }
}
