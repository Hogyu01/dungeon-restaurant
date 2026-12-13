#!/usr/bin/env node
// 콘텐츠 목록(일반 카드·유물·갈림길 사건)을 확인한다: 두 언어 글, 아이콘, 조건(hook) 모양,
// 그리고 "들고 있으면 시뮬레이션이 실제로 달라지는가". 새 카드·유물·사건을 넣으면 여기서 걸러진다.
import { existsSync, readFileSync } from "node:fs";

import { challengeSimOverrides } from "../js/domain/challenge.js";
import {
  getIncident,
  incidentEffectsForDay,
  INCIDENT_CATALOG,
  RUN_EFFECT_FIELDS,
  SEASON_CATALOG,
} from "../js/domain/roguelite.js";
import { ROUTE_NODE_CATALOG } from "../js/domain/route-map.js";
import {
  createRunEffectEvaluator,
  HOOK_DAY_KEYS,
  HOOK_MARKET_FIELDS,
  HOOK_MARKET_KEYS,
  HOOK_PER_KEYS,
  HOOK_SALE_FIELDS,
  HOOK_SALE_KEYS,
  hookScope,
  readRunUpgradeState,
  RELIC_IDS,
  RUN_UPGRADE_CATALOG,
  RUN_UPGRADE_EFFECT,
  validateRunUpgradeState,
} from "../js/domain/run-upgrades.js";
import { COOK_JUDGMENT } from "../js/domain/timing-cook.js";
import { EN_STRINGS } from "../js/ui/locale-en.js";
import { CARD_ICON_PATH, INCIDENT_ICON_PATH, seasonIconPath } from "../js/ui/ui-icons.js";
import { loadContent, MENU_STRATEGIES, simulateCampaign, SKILL_PROFILES } from "./balance-sim.mjs";

const results = [];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function check(id, execute) {
  try {
    const detail = await execute();
    results.push(true);
    console.log(`PASS  ${id}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${id} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

const ROOT = new URL("..", import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));
const INGREDIENT_IDS = new Set(json("data/ingredients.json").ingredients.map((entry) => entry.ingredientId));
const RECIPES = json("data/recipes.json").recipes;
const ROUTE_TYPES = ROUTE_NODE_CATALOG.map((entry) => entry.type);
const TAGS = ["hall", "kitchen", "ledger"];
const EFFECT_TYPES = new Set(Object.values(RUN_UPGRADE_EFFECT));
const COMMONS = RUN_UPGRADE_CATALOG.filter((card) => card.rarity === "common");

/** 1차(예전 세이브)에 있던 ID. 저장 파일이 이 ID를 들고 있으므로 지우거나 바꾸면 안 된다. */
const SAVED_CARD_IDS = [
  "card.signboard", "card.warm_tea", "card.seasoned_pan", "card.regular_menu", "card.chef_pride",
  "relic.brass_bell", "relic.spice_rack", "relic.price_board", "relic.hourglass", "relic.lucky_coin",
  "relic.tavern_songbook", "relic.golden_ladle", "relic.kings_ledger", "relic.adventurer_banner", "relic.dragon_ember",
];
const SAVED_INCIDENT_IDS = [
  "incident.wandering_merchant", "incident.alley_festival", "incident.monster_raid", "incident.health_inspector",
  "incident.ingredient_shortage", "incident.wandering_bard", "incident.guild_gourmet", "incident.heavy_rain",
  "incident.apprentice_cook", "incident.rival_opening",
];

function hasEnglish(key) {
  return typeof key === "string" && key.trim() !== "" && typeof EN_STRINGS[key] === "string" && EN_STRINGS[key] !== key;
}

/** PNG 머리(IHDR)에서 가로·세로를 읽는다. */
function pngSize(path) {
  const bytes = readFileSync(new URL(path, ROOT));
  assert(bytes.toString("ascii", 1, 4) === "PNG", `${path}는 PNG가 아닙니다.`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function checkIcon(path, owner) {
  assert(typeof path === "string", `${owner} 아이콘 경로가 없습니다(js/ui/ui-icons.js).`);
  assert(existsSync(new URL(path, ROOT)), `${owner} 아이콘 파일이 없습니다: ${path} (python3 tools/draw-ui-icons.py)`);
  const { width, height } = pngSize(path);
  assert(width === 16 && height === 16, `${owner} 아이콘이 16x16이 아닙니다(${width}x${height}).`);
}

await check("catalog-sizes", () => {
  const relics = RUN_UPGRADE_CATALOG.filter((card) => card.rarity !== "common");
  assert(COMMONS.length >= 10, `일반 카드가 ${COMMONS.length}장뿐입니다.`);
  assert(relics.length >= 28, `유물이 ${relics.length}개뿐입니다.`);
  assert(INCIDENT_CATALOG.length >= 18, `사건이 ${INCIDENT_CATALOG.length}개뿐입니다.`);
  for (const tag of TAGS) {
    const commons = COMMONS.filter((card) => card.tags.includes(tag)).length;
    const tagged = relics.filter((card) => card.tags.includes(tag)).length;
    assert(commons >= 3, `${tag} 일반 카드가 ${commons}장뿐입니다.`);
    assert(tagged >= 8, `${tag} 유물이 ${tagged}개뿐입니다.`);
  }
  const legendary = relics.filter((card) => card.rarity === "legendary").length;
  return `commons ${COMMONS.length}, relics ${relics.length} (legendary ${legendary}), incidents ${INCIDENT_CATALOG.length}`;
});

await check("saved-ids-still-exist", () => {
  const cardIds = new Set(RUN_UPGRADE_CATALOG.map((card) => card.cardId));
  for (const id of SAVED_CARD_IDS) assert(cardIds.has(id), `예전 세이브의 ${id}가 사라졌습니다.`);
  for (const id of SAVED_INCIDENT_IDS) assert(getIncident(id), `예전 세이브의 ${id}가 사라졌습니다.`);
});

await check("cards-have-both-languages-and-icons", () => {
  for (const card of RUN_UPGRADE_CATALOG) {
    assert(hasEnglish(card.displayName), `${card.cardId} 이름 "${card.displayName}"에 영어가 없습니다(js/ui/locale-en.js).`);
    assert(hasEnglish(card.description), `${card.cardId} 설명에 영어가 없습니다.`);
    for (const hook of card.hooks ?? []) assert(hasEnglish(hook.label), `${card.cardId} 조건 "${hook.label}"에 영어가 없습니다.`);
    assert(card.tags.length > 0 && card.tags.every((tag) => TAGS.includes(tag)), `${card.cardId} 계열이 올바르지 않습니다.`);
    checkIcon(CARD_ICON_PATH[card.cardId], card.cardId);
  }
  return `${RUN_UPGRADE_CATALOG.length} cards`;
});

await check("incidents-have-both-languages-icons-and-real-choices", () => {
  for (const incident of INCIDENT_CATALOG) {
    const id = incident.incidentId;
    assert(hasEnglish(incident.displayName) && hasEnglish(incident.description), `${id} 이름·설명에 영어가 없습니다.`);
    checkIcon(INCIDENT_ICON_PATH[id], id);
    assert(incident.options.length >= 2 && incident.options.length <= 3, `${id} 선택지가 2~3개가 아닙니다.`);
    const signatures = new Set();
    for (const option of incident.options) {
      assert(hasEnglish(option.label) && hasEnglish(option.description), `${id}/${option.optionId} 글에 영어가 없습니다.`);
      for (const field of [...Object.keys(option.effects ?? {}), ...Object.keys(option.lastingEffects ?? {}), ...Object.keys(option.nextDayEffects ?? {})]) {
        assert(RUN_EFFECT_FIELDS.includes(field), `${id}/${option.optionId}의 ${field}는 모르는 효과입니다.`);
      }
      signatures.add(JSON.stringify([option.reputationDelta, option.effects ?? {}, option.lastingEffects ?? {}, option.nextDayEffects ?? {}]));
    }
    assert(signatures.size === incident.options.length, `${id} 선택지 중 효과가 똑같은 것이 있습니다.`);
    // 고른 선택지가 실제 하루 효과(incidentEffectsForDay)로 이어지는지: 오늘과, 남는 효과라면 다음 날도.
    for (const option of incident.options) {
      const extensions = { roguelite: { incidents: [{ day: 3, incidentId: id, optionId: option.optionId }] } };
      const today = incidentEffectsForDay(extensions, 3);
      for (const [field, value] of Object.entries(option.effects ?? {})) {
        assert(today[field] === value + (option.lastingEffects?.[field] ?? 0), `${id}/${option.optionId} 오늘 ${field}가 적용되지 않습니다.`);
      }
      const later = incidentEffectsForDay(extensions, 9);
      for (const [field, value] of Object.entries(option.lastingEffects ?? {})) {
        assert(later[field] === value, `${id}/${option.optionId}의 남는 효과 ${field}가 나중 날에 없습니다.`);
      }
      if (!option.lastingEffects) {
        assert(Object.values(later).every((value) => value === 0), `${id}/${option.optionId} 하루 효과가 다음 날까지 남습니다.`);
      }
      // r12: '내일' 효과(nextDayEffects)는 다음 날 하루만 붙는다.
      const tomorrow = incidentEffectsForDay(extensions, 4);
      for (const [field, value] of Object.entries(option.nextDayEffects ?? {})) {
        assert(Number.isSafeInteger(value) && value !== 0, `${id}/${option.optionId} 내일 효과 ${field} 값이 올바르지 않습니다.`);
        assert(tomorrow[field] === value + (option.lastingEffects?.[field] ?? 0), `${id}/${option.optionId} 내일 ${field}가 다음 날에 붙지 않습니다.`);
      }
    }
  }
  return `${INCIDENT_CATALOG.length} incidents`;
});

await check("hooks-are-well-formed", () => {
  let count = 0;
  // r12: 이번 철(시즌) 규칙도 카드와 같은 조건 모양을 쓴다.
  const seasonsAsCards = SEASON_CATALOG.map((season) => ({ cardId: season.seasonId, effects: season.effects, hooks: season.hooks }));
  for (const card of [...RUN_UPGRADE_CATALOG, ...seasonsAsCards]) {
    for (const effect of card.effects ?? (card.effect ? [card.effect] : [])) {
      assert(EFFECT_TYPES.has(effect.type) && Number.isSafeInteger(effect.value) && effect.value !== 0, `${card.cardId} 효과가 올바르지 않습니다.`);
    }
    for (const hook of card.hooks ?? []) {
      count += 1;
      const where = `${card.cardId} "${hook.label}"`;
      const when = hook.when ?? {};
      const scope = hookScope(hook);
      for (const key of Object.keys(when)) {
        assert([...HOOK_DAY_KEYS, ...HOOK_SALE_KEYS, ...HOOK_MARKET_KEYS].includes(key), `${where}: 모르는 조건 ${key}`);
      }
      assert(!(Object.keys(when).some((key) => HOOK_MARKET_KEYS.includes(key)) && Object.keys(when).some((key) => HOOK_SALE_KEYS.includes(key))),
        `${where}: 판매 조건과 시장 조건을 섞을 수 없습니다.`);
      for (const type of when.routeTypes ?? []) assert(ROUTE_TYPES.includes(type), `${where}: 모르는 지도 칸 ${type}`);
      for (const id of [...(when.dishIngredients ?? []), ...(when.marketIngredients ?? [])]) {
        assert(INGREDIENT_IDS.has(id), `${where}: 모르는 재료 ${id}`);
      }
      if (when.judgment) assert(Object.values(COOK_JUDGMENT).includes(when.judgment), `${where}: 모르는 조리 판정 ${when.judgment}`);
      if (when.tagPointsAtLeast) assert(TAGS.includes(when.tagPointsAtLeast.tag), `${where}: 모르는 계열`);
      for (const key of Object.keys(hook.per ?? {})) assert(HOOK_PER_KEYS.includes(key), `${where}: 모르는 배수 ${key}`);
      if (hook.per?.tagPoints) assert(TAGS.includes(hook.per.tagPoints), `${where}: 모르는 계열 배수`);
      for (const type of hook.per?.routeTaken ?? []) assert(ROUTE_TYPES.includes(type), `${where}: 모르는 지도 칸 배수 ${type}`);
      if (hook.per) assert(Number.isSafeInteger(hook.cap) && hook.cap > 0, `${where}: 배수에는 상한(cap)이 있어야 합니다.`);
      assert(Array.isArray(hook.effects) && hook.effects.length > 0, `${where}: 효과가 없습니다.`);
      for (const effect of hook.effects) {
        assert(EFFECT_TYPES.has(effect.type) && Number.isSafeInteger(effect.value) && effect.value !== 0, `${where}: 효과가 올바르지 않습니다.`);
      }
      const allowed = scope === "sale" ? HOOK_SALE_FIELDS : scope === "market" ? HOOK_MARKET_FIELDS : null;
      if (allowed) {
        const fieldOf = (type) => RUN_EFFECT_FIELDS.find((field) => field.toLowerCase() === type.replaceAll("_", "").toLowerCase());
        for (const effect of hook.effects) {
          assert(allowed.includes(fieldOf(effect.type)), `${where}: ${scope} 조건에는 ${effect.type}를 쓸 수 없습니다.`);
        }
      }
    }
  }
  return `${count} hooks`;
});

// --- 들고 있으면 시뮬레이션 입력이 달라지는가 ------------------------------------
/**
 * 계열마다 7점 넘게 채워 둔 기본 손패. 카드 하나를 더해도 세트 보너스 단계가 바뀌지 않는다.
 * 하루 한 장 규칙(2~14일차) 안에 들도록 전설 유물은 "들고 시작한 유물"(startRelicIds)로 넣는다.
 */
function fillerHand(excludeId) {
  const points = { hall: 0, kitchen: 0, ledger: 0 };
  const startRelicIds = [];
  const picks = [];
  const add = (card) => { for (const tag of card.tags) points[tag] += card.rarity === "legendary" ? 2 : 1; };
  for (const card of RUN_UPGRADE_CATALOG.filter((entry) => entry.rarity === "legendary" && entry.cardId !== excludeId)) {
    if (card.tags.every((tag) => points[tag] >= 8)) continue;
    startRelicIds.push(card.cardId);
    add(card);
  }
  for (const card of COMMONS) {
    if (card.cardId === excludeId) continue;
    for (let stack = 0; stack < card.maxStacks && picks.length < 12; stack += 1) {
      if (card.tags.every((tag) => points[tag] >= 8)) break;
      picks.push(card.cardId);
      add(card);
    }
  }
  assert(TAGS.every((tag) => points[tag] >= 7), `기본 손패로 계열 점수 7점을 채우지 못했습니다(${JSON.stringify(points)}).`);
  return { picks, startRelicIds };
}

function extensionsFor({ picks, startRelicIds }, day, routeType) {
  const routePicks = [];
  for (let past = 2; past < day; past += 1) routePicks.push({ day: past, nodeId: `d${past}s0`, type: past % 2 === 0 ? "market" : "event" });
  if (day >= 2) routePicks.push({ day, nodeId: `d${day}s0`, type: routeType });
  const incidents = [];
  // 둘째 날은 판 끝까지 남는 선택(대장장이): 남는 갈림길 수를 세는 카드(도장 찍힌 계약서)도 시험된다.
  for (let past = 2; past <= day; past += 1) {
    incidents.push(past === 2
      ? { day: past, incidentId: "incident.traveling_smith", optionId: "sharpen" }
      : { day: past, incidentId: "incident.rival_opening", optionId: "hold" });
  }
  return {
    runUpgrades: { picks: picks.map((cardId, index) => ({ day: index + 2, cardId })) },
    roguelite: { incidents, routePicks, startRelicIds },
  };
}

const SALES = RECIPES.flatMap((recipe) => [COOK_JUDGMENT.SUCCESS, COOK_JUDGMENT.NORMAL].flatMap((cookJudgment) =>
  // 마지막 두 칸: 그 접시에 동네 인심이 붙었는지, 도전 단계의 길드 몫이 붙었는지(direct-service가 넘긴다).
  [[0, 0, 2_000, 0, false, false], [3, 6, 0, 0, true, false], [1, 1, 900, 120, false, false], [0, 9, 1_200, 0, true, true]]
    .map(([prior, saleIndexToday, debtG, arrearsG, catchUpActive, guildLevied]) => ({
      recipe, priorSameRecipeSalesToday: prior, saleIndexToday, cookJudgment, debtG, arrearsG, catchUpActive, guildLevied,
    }))));

function changesEvaluator(cardId) {
  for (const base of [{ picks: [], startRelicIds: [] }, fillerHand(cardId)]) {
    const hand = { ...base, picks: [...base.picks, cardId] };
    for (const day of [1, 3, 6, 9, 12, 14]) {
      for (const routeType of ROUTE_TYPES) {
        const without = createRunEffectEvaluator(extensionsFor(base, day, routeType), day);
        const withCard = createRunEffectEvaluator(extensionsFor(hand, day, routeType), day);
        if (JSON.stringify(without.day) !== JSON.stringify(withCard.day)) return true;
        for (const sale of SALES) {
          if (JSON.stringify(without.sale(sale)) !== JSON.stringify(withCard.sale(sale))) return true;
        }
        for (const ingredientId of INGREDIENT_IDS) {
          if (without.market(ingredientId) !== withCard.market(ingredientId)) return true;
        }
      }
    }
  }
  return false;
}

await check("every-card-changes-the-effects-it-feeds", () => {
  // 기본 손패가 규칙상 올바른 기록인지(아니면 효과가 0으로 읽혀 아무것도 못 잰다).
  const fillerExtensions = extensionsFor(fillerHand(null), 9, "service");
  assert(validateRunUpgradeState(readRunUpgradeState(fillerExtensions)).ok, "기본 손패 기록이 규칙에 맞지 않습니다.");
  const inert = RUN_UPGRADE_CATALOG.filter((card) => !changesEvaluator(card.cardId)).map((card) => card.cardId);
  assert(inert.length === 0, `들고 있어도 아무 효과가 없는 카드: ${inert.join(", ")}`);
  return `${RUN_UPGRADE_CATALOG.length} cards`;
});

const content = await loadContent();

// r12: 판 시작 때 정해지는 '이번 철'. 두 언어 글, 제 그림(주인공 재료의 그림, 철끼리 겹치지 않음), 실제로 판을 바꾸는지.
await check("seasons-have-both-languages-own-pictures-and-change-a-run", () => {
  const ingredientNames = new Map(json("data/ingredients.json").ingredients.map((entry) => [entry.ingredientId, entry.displayName]));
  const borrowed = new Set([...Object.values(CARD_ICON_PATH), ...Object.values(INCIDENT_ICON_PATH)]);
  const pictures = new Set();
  assert(SEASON_CATALOG.length >= 8, `이번 철이 ${SEASON_CATALOG.length}개뿐입니다.`);
  for (const season of SEASON_CATALOG) {
    const id = season.seasonId;
    assert(hasEnglish(season.displayName) && hasEnglish(season.description), `${id} 이름·설명에 영어가 없습니다.`);
    for (const hook of season.hooks ?? []) assert(hasEnglish(hook.label), `${id} 조건 "${hook.label}"에 영어가 없습니다.`);
    assert(ingredientNames.get(season.ingredientId) === season.ingredientName, `${id} 재료 이름이 데이터와 다릅니다.`);
    const path = seasonIconPath(season);
    assert(typeof path === "string" && existsSync(new URL(path, ROOT)), `${id} 그림이 없습니다.`);
    pngSize(path);
    assert(!pictures.has(path), `${id}가 다른 철의 그림을 빌려 씁니다: ${path}`);
    assert(!borrowed.has(path), `${id}가 카드·사건의 그림을 빌려 씁니다: ${path}`);
    pictures.add(path);
  }
  const outcome = (seasonId, seed) => {
    const run = simulateCampaign({ content, skill: SKILL_PROFILES.steady, menuStrategy: "topTwo", cardPriority: "reputation", seed,
      overrides: { ...challengeSimOverrides(content.balance, 1), seasonId } });
    return `${run.finalCashG}|${run.finalDebtG}|${run.finalReputation}|${run.soldTotal}`;
  };
  const inert = SEASON_CATALOG.filter((season) => [1, 2].every((seed) => outcome(season.seasonId, seed) === outcome(null, seed)))
    .map((season) => season.seasonId);
  assert(inert.length === 0, `판 결과를 바꾸지 못한 철: ${inert.join(", ")}`);
  return `${SEASON_CATALOG.length} seasons, ${pictures.size} own pictures`;
});

await check("every-relic-changes-a-simulated-run", () => {
  // 유물을 들고 시작한 판이 그렇지 않은 판과 하나라도 다르게 끝나는지(시드·실력·메뉴 몇 가지).
  const outcome = (startRelicIds, seed, skill, menuStrategy) => {
    const run = simulateCampaign({ content, skill: SKILL_PROFILES[skill], menuStrategy, cardPriority: "greedyGuests", seed,
      overrides: { ...challengeSimOverrides(content.balance, 3), relics: false, startRelicIds } });
    return `${run.finalCashG}|${run.finalDebtG}|${run.finalReputation}|${run.soldTotal}`;
  };
  const cases = [[1, "steady", "topTwo"], [2, "expert", "rotate"], [3, "casual", "topTwo"], [4, "steady", Object.keys(MENU_STRATEGIES).at(-1)]];
  const baseline = cases.map((entry) => outcome([], ...entry));
  const inert = RELIC_IDS.filter((relicId) => cases.every((entry, index) => outcome([relicId], ...entry) === baseline[index]));
  assert(inert.length === 0, `판 결과를 바꾸지 못한 유물: ${inert.join(", ")}`);
  return `${RELIC_IDS.length} relics`;
});

await check("runs-are-deterministic-per-seed", () => {
  const run = () => JSON.stringify(simulateCampaign({ content, skill: SKILL_PROFILES.steady, menuStrategy: "topTwo", cardPriority: "reputation", seed: 7,
    overrides: { legacy: { renown: 999, selectedPerkId: "perk.nest_egg" } } }));
  assert(run() === run(), "같은 시드가 다른 판을 냈습니다.");
});

const passed = results.filter(Boolean).length;
console.log(`Content validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
