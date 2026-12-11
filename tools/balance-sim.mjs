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
import { aggregateRunUpgradeEffects, RUN_UPGRADE_CATALOG } from "../js/domain/run-upgrades.js";
import { COOK_JUDGMENT } from "../js/domain/timing-cook.js";
import { ORDER_TIMEOUT_REPUTATION_DELTA } from "../js/domain/orders.js";
import { calculateDailyFixedCostG } from "../js/domain/day-initialization.js";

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

// 메뉴 전략.
export const MENU_STRATEGIES = Object.freeze({
  single: { label: "마진 제일 좋은 요리 하나만", pick: (unlocked) => [bestMargin(unlocked)] },
  rotate: { label: "열린 요리 전부 돌리기", pick: (unlocked) => unlocked },
  topTwo: { label: "마진 좋은 요리 둘", pick: (unlocked) => [...unlocked].sort((a, b) => b.marginG - a.marginG).slice(0, 2) },
});

function bestMargin(unlocked) {
  return [...unlocked].sort((a, b) => b.marginG - a.marginG)[0];
}

// 카드 고르는 방식. 실제 게임처럼 매일 3장이 나오고 그중 하나를 고른다.
const CARD_PRIORITY = Object.freeze({
  greedyGuests: ["card.signboard", "card.regular_menu", "card.chef_pride", "card.warm_tea", "card.seasoned_pan"],
  reputation: ["card.chef_pride", "card.regular_menu", "card.signboard", "card.seasoned_pan", "card.warm_tea"],
});

function effectsOf(picks) {
  const effects = aggregateRunUpgradeEffects({
    runUpgrades: { picks: picks.map((cardId, index) => ({ day: index + 2, cardId })) },
  });
  return {
    guests: effects.guestCountBonus,
    patienceMs: effects.patienceBonusMs,
    timingMs: effects.timingWindowBonusMs,
    variety: effects.varietyLimitBonus,
    perfect: effects.perfectCookReputationBonus,
  };
}

function offerCards(rng, picks) {
  const available = RUN_UPGRADE_CATALOG.filter((card) =>
    picks.filter((id) => id === card.cardId).length < card.maxStacks);
  const shuffled = [...available];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled.slice(0, 3);
}

export function simulateCampaign({ content, skill, menuStrategy, cardPriority, seed = 1, overrides = {} }) {
  const { balance, recipes, ingredients } = content;
  const rng = createRng(seed);
  const priceOf = new Map(ingredients.map((entry) => [entry.ingredientId, entry.basePriceG]));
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
      sum + priceOf.get(requirement.ingredientId) * requirement.quantity, 0) * (overrides.ingredientPriceMultiplier ?? 1)),
    threshold: recipe.unlock.type === "STARTING" ? 0 : recipe.unlock.reputationThreshold,
    requirements: recipe.ingredientRequirements,
  })).map((dish) => ({ ...dish, marginG: dish.priceG - dish.costG }));

  const days = overrides.days ?? balance.campaign.days;
  const economyBalance = {
    fixedCostG: overrides.fixedCostG ?? balance.economy.fixedCostG,
    fixedCostGrowthG: overrides.fixedCostGrowthG ?? balance.economy.fixedCostGrowthG,
  };
  let cashG = overrides.startCashG ?? balance.campaign.startCashG;
  let debtG = overrides.startDebtG ?? balance.campaign.startDebtG;
  let reputation = balance.campaign.startReputation;
  const target = balance.campaign.targetReputation;
  const picks = [];
  const log = [];
  let debtClearedDay = null;
  let reputationReachedDay = null;
  let bankrupt = false;
  let arrearsStreak = 0;

  for (let day = 1; day <= days; day += 1) {
    if (day >= 2) {
      const offers = offerCards(rng, picks);
      const order = CARD_PRIORITY[cardPriority];
      const chosen = [...offers].sort((a, b) => order.indexOf(a.cardId) - order.indexOf(b.cardId))[0];
      if (chosen) picks.push(chosen.cardId);
    }
    const effects = effectsOf(picks);
    const unlocked = dishes.filter((dish) => reputation >= dish.threshold);
    const menu = MENU_STRATEGIES[menuStrategy].pick(unlocked);
    const eventDelta = overrides.eventGuestDelta ?? 0;
    const guests = calculateScheduledGuestCount(eventDelta + calculateReputationGuestBonus(reputation) + effects.guests);
    const durationMs = balance.service.durationMs;
    const patienceMs = (overrides.basePatienceMs ?? balance.service.basePatienceMs) + effects.patienceMs;
    const perfectRate = Math.min(0.98, skill.perfectRate + effects.timingMs / 1000);
    const timeoutRate = Math.max(0, skill.timeoutRate - effects.patienceMs / 100_000);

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
    const bucketWidth = Math.floor(durationMs / guests);
    const arrivals = Array.from({ length: guests }, (_unused, index) =>
      shapeArrivalForRush(index * bucketWidth + Math.floor(rng() * bucketWidth), durationMs, overrides.rush));
    let handsFreeAtMs = 0;
    for (let guest = 0; guest < guests; guest += 1) {
      // 손님은 메뉴에서 고르는데, 같은 요리가 평판 한도를 넘기면 현명한 플레이어는 다른 요리를 권할 수 없다.
      // 그래서 손님 선택은 메뉴 안에서 고르게 퍼진다고 본다.
      const dish = menu[guest % menu.length];
      const orderedAtMs = arrivals[guest];
      const deliveredAtMs = Math.max(handsFreeAtMs, orderedAtMs) + skill.secondsPerDish * 1000;
      const tooLate = deliveredAtMs > orderedAtMs + patienceMs || deliveredAtMs > durationMs;
      if (tooLate || rng() < timeoutRate) {
        reputationDelta += ORDER_TIMEOUT_REPUTATION_DELTA;
        continue;
      }
      handsFreeAtMs = deliveredAtMs;
      const roll = rng();
      costG += dish.costG;
      if (roll < skill.failureRate) continue; // 태운 요리: 재료만 날림
      const judgment = roll < skill.failureRate + perfectRate ? COOK_JUDGMENT.SUCCESS : COOK_JUDGMENT.NORMAL;
      const prior = soldByRecipe.get(dish.recipeId) ?? 0;
      reputationDelta += calculateSaleReputationDelta({
        priorSameRecipeSalesToday: prior,
        cookJudgment: judgment,
        configuration: DIRECT_SERVICE_DEFAULTS,
        upgradeEffects: { varietyLimitBonus: effects.variety, perfectCookReputationBonus: effects.perfect },
      });
      soldByRecipe.set(dish.recipeId, prior + 1);
      revenueG += calculateSalePriceG({
        menuPriceG: dish.priceG,
        priorSameRecipeSalesToday: prior,
        dishQuality: overrides.ignoreQuality ? undefined
          : Math.min(100, dishQualityToday.get(dish.recipeId) + (judgment === COOK_JUDGMENT.SUCCESS ? 10 : 0)),
        configuration: overrides.repeatPriceBp === undefined ? DIRECT_SERVICE_DEFAULTS
          : { ...DIRECT_SERVICE_DEFAULTS, repeatSalePriceBp: overrides.repeatPriceBp },
        upgradeEffects: { varietyLimitBonus: effects.variety },
      });
      served += 1;
    }
    reputation = Math.max(0, Math.min(100, reputation + reputationDelta));
    // 마지막 날 밤에는 다음 날이 없으니 평판이 식지 않는다(실제 게임도 다음 날 준비 때 식힌다).
    const decay = overrides.reputationDecay && day < days ? overrides.reputationDecay(reputation) : 0;
    reputation = Math.max(0, reputation - decay);
    const todayFixedCostG = calculateDailyFixedCostG(economyBalance, day);
    cashG += revenueG - costG - todayFixedCostG;
    if (cashG < 0) {
      arrearsStreak = -cashG >= balance.bankruptcy.arrearsThresholdG ? arrearsStreak + 1 : 0;
      if (arrearsStreak >= balance.bankruptcy.consecutiveArrearsThreshold) { bankrupt = true; }
    } else {
      arrearsStreak = 0;
    }
    // 다음 날 재료값만 남기고 전부 갚는다.
    const reserveG = guests * Math.max(...menu.map((dish) => dish.costG));
    const repayG = Math.max(0, Math.min(debtG, cashG - reserveG));
    debtG -= repayG;
    cashG -= repayG;
    if (debtG === 0 && debtClearedDay === null) debtClearedDay = day;
    if (reputation >= target && reputationReachedDay === null) reputationReachedDay = day;
    log.push({ day, guests, served, menu: menu.map((dish) => dish.recipeId), revenueG, reputation, debtG, cashG });
    if (bankrupt) break;
  }
  const victory = !bankrupt && debtG === 0 && reputation >= target;
  return { victory, bankrupt, debtClearedDay, reputationReachedDay, finalReputation: reputation, finalCashG: cashG, finalDebtG: debtG, picks, log };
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
