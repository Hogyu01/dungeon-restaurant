import { cloneValue, freezeDeep, validationFailure, validationSuccess } from "../core/result.js";
import { defineAtomicTransaction, isStableIdentifier } from "../core/transaction.js";
import {
  hash32,
  incidentEffectsForDay,
  routeEffectsForDayFromExtensions,
  routeRelicOfferDay,
  readRogueliteState,
  RUN_EFFECT_FIELDS,
  TREASURE_DAYS,
} from "./roguelite.js";

/**
 * 하루 결산이 끝나면 다음 날 준비 단계에서 카드 3장 중 1장을 고른다(노션 기획의 "라운드마다 3택1").
 * 고른 카드는 캠페인 끝까지 쌓이고, 손님 수·인내심·조리 판정 구간·평판 규칙에 바로 반영된다.
 *
 * 상태는 extensions.runUpgrades = { picks: [{ day, cardId }] } 하나뿐이다. 제시되는 3장은
 * campaignId와 날짜, 지금까지 고른 카드로 결정론적으로 다시 계산하므로 따로 저장하지 않는다.
 * 그래서 저장/불러오기를 해도 같은 3장이 나오고, 다시 뽑기로 좋은 카드를 노릴 수 없다.
 */

export const RUN_UPGRADE_COMMAND = Object.freeze({
  PICK: "run-upgrade.pick",
});

export const RUN_UPGRADE_NAMESPACE = "runUpgrades";
export const RUN_UPGRADE_PICK_READ_SET = Object.freeze(["campaign"]);
export const RUN_UPGRADE_PICK_WRITE_SET = Object.freeze(["extensions"]);
export const RUN_UPGRADE_OFFER_SIZE = 3;
export const RUN_UPGRADE_FIRST_PICK_DAY = 2;

export const RUN_UPGRADE_EFFECT = Object.freeze({
  GUEST_COUNT_BONUS: "GUEST_COUNT_BONUS",
  PATIENCE_BONUS_MS: "PATIENCE_BONUS_MS",
  TIMING_WINDOW_BONUS_MS: "TIMING_WINDOW_BONUS_MS",
  VARIETY_LIMIT_BONUS: "VARIETY_LIMIT_BONUS",
  PERFECT_COOK_REPUTATION_BONUS: "PERFECT_COOK_REPUTATION_BONUS",
  SALE_PRICE_BONUS_BP: "SALE_PRICE_BONUS_BP",
  DISH_QUALITY_BONUS: "DISH_QUALITY_BONUS",
  PERFECT_COOK_PRICE_BONUS_BP: "PERFECT_COOK_PRICE_BONUS_BP",
  REPEAT_SALE_PRICE_BONUS_BP: "REPEAT_SALE_PRICE_BONUS_BP",
  SALE_REPUTATION_BONUS: "SALE_REPUTATION_BONUS",
});

/** 카드 희귀도. 일반 카드는 매일, 유물(희귀·전설)은 보물 상자 날(4·8·12일)에만 나온다. */
export const RUN_UPGRADE_RARITY = Object.freeze({
  COMMON: "common",
  RARE: "rare",
  LEGENDARY: "legendary",
});

/** 카드 계열. 같은 계열을 모으면 세트 보너스가 붙는다(전설 카드는 2점). */
export const RUN_UPGRADE_TAG = Object.freeze({
  HALL: "hall",
  KITCHEN: "kitchen",
  LEDGER: "ledger",
});

const E = RUN_UPGRADE_EFFECT;

export const RUN_UPGRADE_CATALOG = freezeDeep([
  {
    cardId: "card.signboard",
    displayName: "소문난 간판",
    description: "매일 손님이 1명 더 와요.",
    rarity: "common",
    tags: ["hall"],
    effect: { type: E.GUEST_COUNT_BONUS, value: 1 },
    maxStacks: 3,
  },
  {
    cardId: "card.warm_tea",
    displayName: "따뜻한 보리차",
    description: "손님이 5초 더 기다려 줘요.",
    rarity: "common",
    tags: ["hall"],
    effect: { type: E.PATIENCE_BONUS_MS, value: 5_000 },
    maxStacks: 3,
  },
  {
    cardId: "card.seasoned_pan",
    displayName: "길든 무쇠 팬",
    description: "조리 타이밍 판정 구간이 0.12초 넓어져요.",
    rarity: "common",
    tags: ["kitchen"],
    effect: { type: E.TIMING_WINDOW_BONUS_MS, value: 120 },
    maxStacks: 2,
  },
  {
    cardId: "card.regular_menu",
    displayName: "단골 메뉴판",
    description: "같은 요리를 하루 1번 더 제값에 팔고 평판도 올라요.",
    rarity: "common",
    tags: ["ledger"],
    effect: { type: E.VARIETY_LIMIT_BONUS, value: 1 },
    maxStacks: 3,
  },
  {
    cardId: "card.chef_pride",
    displayName: "주방장의 자존심",
    description: "완벽하게 조리한 요리를 팔면 평판이 1 더 올라요.",
    rarity: "common",
    tags: ["kitchen"],
    effect: { type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 },
    maxStacks: 2,
  },
  // --- 유물: 한 판에 1장씩. 명성 해금 트랙(roguelite.js)이 이번 판 풀에 넣는다.
  {
    cardId: "relic.brass_bell",
    displayName: "황동 초인종",
    description: "손님 +2명. 대신 손님이 3초 덜 기다려요.",
    rarity: "rare",
    tags: ["hall"],
    effects: [{ type: E.GUEST_COUNT_BONUS, value: 2 }, { type: E.PATIENCE_BONUS_MS, value: -3_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.spice_rack",
    displayName: "향신료 선반",
    description: "모든 요리 품질 +8. 등급이 오르면 값도 올라요.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [{ type: E.DISH_QUALITY_BONUS, value: 8 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.price_board",
    displayName: "칠판 메뉴판",
    description: "모든 판매가 +3%.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 300 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.hourglass",
    displayName: "모래시계",
    description: "조리 타이밍 판정 구간이 0.15초 넓어져요.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [{ type: E.TIMING_WINDOW_BONUS_MS, value: 150 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.lucky_coin",
    displayName: "행운의 동전",
    description: "질린 요리도 값의 60% 대신 80%를 받아요.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [{ type: E.REPEAT_SALE_PRICE_BONUS_BP, value: 2_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.tavern_songbook",
    displayName: "선술집 노래책",
    description: "손님이 8초 더 기다려 줘요.",
    rarity: "rare",
    tags: ["hall"],
    effects: [{ type: E.PATIENCE_BONUS_MS, value: 8_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.golden_ladle",
    displayName: "황금 국자",
    description: "완벽하게 조리한 요리 값 +10%.",
    rarity: "legendary",
    tags: ["kitchen"],
    effects: [{ type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 1_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.kings_ledger",
    displayName: "왕의 장부",
    description: "같은 요리를 하루 1번 더 제값에 팔고, 모든 판매가 +2%.",
    rarity: "legendary",
    tags: ["ledger"],
    effects: [{ type: E.VARIETY_LIMIT_BONUS, value: 1 }, { type: E.SALE_PRICE_BONUS_BP, value: 200 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.adventurer_banner",
    displayName: "모험가 깃발",
    description: "손님 +3명. 대신 손님이 4초 덜 기다려요.",
    rarity: "legendary",
    tags: ["hall"],
    effects: [{ type: E.GUEST_COUNT_BONUS, value: 3 }, { type: E.PATIENCE_BONUS_MS, value: -4_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.dragon_ember",
    displayName: "용의 화로 불씨",
    description: "완벽 조리 평판 +1, 모든 요리 품질 +10.",
    rarity: "legendary",
    tags: ["kitchen"],
    effects: [{ type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 }, { type: E.DISH_QUALITY_BONUS, value: 10 }],
    maxStacks: 1,
  },
]);

/**
 * 계열 세트 보너스. 계열 점수 = 그 계열 카드 장수(전설은 2점). 단계는 누적된다(7점이면 둘 다).
 */
export const RUN_UPGRADE_SET_BONUSES = freezeDeep([
  { tag: "hall", points: 4, description: "홀 세트: 인내심 +2초", effects: [{ type: E.PATIENCE_BONUS_MS, value: 2_000 }] },
  { tag: "hall", points: 7, description: "홀 세트: 손님 +1명", effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }] },
  { tag: "kitchen", points: 4, description: "주방 세트: 타이밍 구간 +0.04초", effects: [{ type: E.TIMING_WINDOW_BONUS_MS, value: 40 }] },
  { tag: "kitchen", points: 7, description: "주방 세트: 완벽 조리 평판 +1", effects: [{ type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 }] },
  { tag: "ledger", points: 4, description: "장부 세트: 판매가 +4%", effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 400 }] },
  { tag: "ledger", points: 7, description: "장부 세트: 질린 요리 값 +10%p", effects: [{ type: E.REPEAT_SALE_PRICE_BONUS_BP, value: 1_000 }] },
]);

const CARD_BY_ID = new Map(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, card]));
export const RELIC_IDS = Object.freeze(RUN_UPGRADE_CATALOG.filter((card) => card.rarity !== "common").map((card) => card.cardId));
const RELIC_ID_SET = new Set(RELIC_IDS);

export function getRunUpgradeCard(cardId) {
  return CARD_BY_ID.get(cardId) ?? null;
}

/** 카드 효과 목록. 일반 카드는 effect 하나, 유물은 effects 여러 개. */
export function cardEffects(card) {
  return card.effects ?? [card.effect];
}

export const ZERO_RUN_UPGRADE_EFFECTS = freezeDeep(Object.fromEntries(RUN_EFFECT_FIELDS.map((field) => [field, 0])));

const EFFECT_FIELD = Object.freeze({
  [E.GUEST_COUNT_BONUS]: "guestCountBonus",
  [E.PATIENCE_BONUS_MS]: "patienceBonusMs",
  [E.TIMING_WINDOW_BONUS_MS]: "timingWindowBonusMs",
  [E.VARIETY_LIMIT_BONUS]: "varietyLimitBonus",
  [E.PERFECT_COOK_REPUTATION_BONUS]: "perfectCookReputationBonus",
  [E.SALE_PRICE_BONUS_BP]: "salePriceBonusBp",
  [E.DISH_QUALITY_BONUS]: "dishQualityBonus",
  [E.PERFECT_COOK_PRICE_BONUS_BP]: "perfectCookPriceBonusBp",
  [E.REPEAT_SALE_PRICE_BONUS_BP]: "repeatSalePriceBonusBp",
  [E.SALE_REPUTATION_BONUS]: "saleReputationBonus",
});

const MESSAGE_BY_CODE = Object.freeze({
  INVALID_RUN_UPGRADE_STATE: "업그레이드 카드 기록이 올바르지 않습니다.",
  INVALID_RUN_UPGRADE_PAYLOAD: "업그레이드 카드 선택 요청이 올바르지 않습니다.",
  RUN_UPGRADE_DAY_MISMATCH: "오늘 날짜의 카드만 고를 수 있습니다.",
  RUN_UPGRADE_NOT_AVAILABLE_TODAY: "오늘은 고를 카드가 없습니다.",
  RUN_UPGRADE_ALREADY_PICKED: "오늘 카드는 이미 골랐습니다.",
  RUN_UPGRADE_NOT_OFFERED: "제시된 카드 중에서만 고를 수 있습니다.",
  RUN_UPGRADE_POSTCONDITION_FAILED: "업그레이드 카드 선택 결과가 계획과 다릅니다.",
});

function failure(code, details = undefined) {
  return validationFailure(code, [], {
    message: MESSAGE_BY_CODE[code] ?? "업그레이드 카드 처리에 실패했습니다.",
    ...(details && typeof details === "object" ? details : {}),
  });
}

function success(plan) {
  return Object.freeze({ ok: true, plan: freezeDeep(plan) });
}

function isPlainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function equivalent(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => equivalent(value, right[index]));
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return leftKeys.length === rightKeys.length &&
      leftKeys.every((key, index) => key === rightKeys[index] && equivalent(left[key], right[key]));
  }
  return false;
}

/** extensions 슬라이스가 없거나 카드 기록이 없으면 빈 기록으로 본다(예전 저장 파일 호환). */
export function readRunUpgradeState(extensions) {
  const state = isPlainRecord(extensions) ? extensions[RUN_UPGRADE_NAMESPACE] : undefined;
  return state === undefined ? { picks: [] } : state;
}

export function validateRunUpgradeState(state) {
  if (!isPlainRecord(state) || !Array.isArray(state.picks)) return failure("INVALID_RUN_UPGRADE_STATE");
  const days = new Set();
  const stacks = new Map();
  for (let index = 0; index < state.picks.length; index += 1) {
    const pick = state.picks[index];
    if (!isPlainRecord(pick) || !Number.isSafeInteger(pick.day) ||
        pick.day < RUN_UPGRADE_FIRST_PICK_DAY || pick.day > 14 || !CARD_BY_ID.has(pick.cardId) ||
        days.has(pick.day) || (index > 0 && state.picks[index - 1].day >= pick.day)) {
      return failure("INVALID_RUN_UPGRADE_STATE", { index });
    }
    days.add(pick.day);
    const count = (stacks.get(pick.cardId) ?? 0) + 1;
    if (count > CARD_BY_ID.get(pick.cardId).maxStacks) {
      return failure("INVALID_RUN_UPGRADE_STATE", { index, cardId: pick.cardId });
    }
    stacks.set(pick.cardId, count);
  }
  return validationSuccess();
}

export function countRunUpgradeStacks(state) {
  const stacks = Object.fromEntries(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, 0]));
  for (const pick of state.picks) stacks[pick.cardId] += 1;
  return stacks;
}

/** 판 시작 특전으로 들고 시작한 유물(extensions.roguelite.startRelicIds). 모르는 ID는 무시한다. */
function startRelicIds(extensions) {
  const list = readRogueliteState(extensions).startRelicIds;
  return Array.isArray(list) ? list.filter((id) => RELIC_ID_SET.has(id)) : [];
}

/** 이번 판에 보물 상자 날 나올 수 있는 유물(extensions.roguelite.relicPool). 예전 저장은 빈 풀. */
export function readRelicPool(extensions) {
  const list = readRogueliteState(extensions).relicPool;
  return Array.isArray(list) ? list.filter((id) => RELIC_ID_SET.has(id)) : [];
}

/** 보유 카드(고른 카드 + 들고 시작한 유물)의 장수. */
function ownedStacks(extensions) {
  const state = readRunUpgradeState(extensions);
  const stacks = validateRunUpgradeState(state).ok ? countRunUpgradeStacks(state) : countRunUpgradeStacks({ picks: [] });
  for (const relicId of startRelicIds(extensions)) stacks[relicId] = Math.max(stacks[relicId], 1);
  return stacks;
}

/** 계열 점수: 카드 장수, 전설은 장당 2점. */
export function countTagPoints(stacks) {
  const points = Object.fromEntries(Object.values(RUN_UPGRADE_TAG).map((tag) => [tag, 0]));
  for (const card of RUN_UPGRADE_CATALOG) {
    const count = stacks[card.cardId] ?? 0;
    if (count === 0) continue;
    for (const tag of card.tags) points[tag] += count * (card.rarity === "legendary" ? 2 : 1);
  }
  return points;
}

export function activeSetBonuses(stacks) {
  const points = countTagPoints(stacks);
  return RUN_UPGRADE_SET_BONUSES.filter((bonus) => points[bonus.tag] >= bonus.points);
}

/**
 * 고른 카드·들고 시작한 유물·계열 세트, 그리고 day를 주면 그날 고른 갈림길 사건과 지도 칸까지 더한 효과 합계.
 * 다른 시스템은 이 함수만 거쳐서 카드 효과를 읽는다. day가 없으면 사건·지도 칸 효과는 빠진다.
 */
export function aggregateRunUpgradeEffects(extensions, { day = null } = {}) {
  const state = readRunUpgradeState(extensions);
  const total = { ...ZERO_RUN_UPGRADE_EFFECTS };
  const add = (effect) => {
    total[EFFECT_FIELD[effect.type]] += effect.value;
  };
  if (validateRunUpgradeState(state).ok) {
    for (const pick of state.picks) cardEffects(CARD_BY_ID.get(pick.cardId)).forEach(add);
  }
  const picked = new Set(validateRunUpgradeState(state).ok ? state.picks.map((pick) => pick.cardId) : []);
  for (const relicId of startRelicIds(extensions)) {
    if (!picked.has(relicId)) cardEffects(CARD_BY_ID.get(relicId)).forEach(add);
  }
  for (const bonus of activeSetBonuses(ownedStacks(extensions))) bonus.effects.forEach(add);
  if (Number.isSafeInteger(day)) {
    for (const [field, value] of Object.entries(incidentEffectsForDay(extensions, day))) {
      if (field in total && Number.isSafeInteger(value)) total[field] += value;
    }
    for (const [field, value] of Object.entries(routeEffectsForDayFromExtensions(extensions, day))) {
      if (field in total && Number.isSafeInteger(value)) total[field] += value;
    }
  }
  return freezeDeep(total);
}

export function isTreasureDay(day) {
  return TREASURE_DAYS.includes(day);
}

function shuffled(ids, seedText) {
  const eligible = [...ids];
  let seed = hash32(seedText);
  // Fisher-Yates를 결정론적 LCG로 돌린다.
  for (let index = eligible.length - 1; index > 0; index -= 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const swapIndex = seed % (index + 1);
    [eligible[index], eligible[swapIndex]] = [eligible[swapIndex], eligible[index]];
  }
  return eligible;
}

/**
 * 이 날 제시되는 카드. 최대 3장.
 * - 평소: 쌓을 수 있는 한도가 남은 일반 카드 중에서(예전과 같은 순서, 같은 결과).
 * - 보물 상자 날(4·8·12일)과 어제 엘리트 칸을 지난 날(relicDay): 이번 판 유물 풀에서 아직 없는 유물.
 *   전설은 8일부터. 모자라면 일반 카드로 채운다.
 * relicPool이 비어 있으면(예전 저장) 보물 상자 날도 평소와 똑같다.
 */
export function offerRunUpgrades({ campaignId, day, state, relicPool = [], ownedRelicIds = [], relicDay = false }) {
  if (!Number.isSafeInteger(day) || day < RUN_UPGRADE_FIRST_PICK_DAY || day > 14) return [];
  const stacks = countRunUpgradeStacks(state);
  const commons = shuffled(RUN_UPGRADE_CATALOG
    .filter((card) => card.rarity === "common" && stacks[card.cardId] < card.maxStacks)
    .map((card) => card.cardId), `${campaignId}:run-upgrade:${day}`);
  if (!(isTreasureDay(day) || relicDay) || relicPool.length === 0) return commons.slice(0, RUN_UPGRADE_OFFER_SIZE);
  const owned = new Set(ownedRelicIds);
  const relics = shuffled(relicPool.filter((id) => {
    const card = CARD_BY_ID.get(id);
    return card && card.rarity !== "common" && stacks[id] < card.maxStacks && !owned.has(id) &&
      (card.rarity !== "legendary" || day >= 8);
  }), `${campaignId}:relic:${day}`);
  // 전설이 있으면 한 장은 꼭 보이게 맨 앞에 둔다(뒤로 밀려 안 보이는 일이 없게).
  const legendaryIndex = relics.findIndex((id) => CARD_BY_ID.get(id).rarity === "legendary");
  if (legendaryIndex > 0) relics.unshift(...relics.splice(legendaryIndex, 1));
  return [...relics, ...commons].slice(0, RUN_UPGRADE_OFFER_SIZE);
}

function offerForExtensions({ campaignId, day, extensions, state }) {
  return offerRunUpgrades({
    campaignId,
    day,
    state,
    relicPool: readRelicPool(extensions),
    ownedRelicIds: startRelicIds(extensions),
    relicDay: routeRelicOfferDay(extensions, day),
  });
}

function presentCard(card) {
  return {
    ...cloneValue(card),
    effect: card.effect ? cloneValue(card.effect) : cloneValue(card.effects[0]),
  };
}

/** UI용: 오늘 골라야 할 카드가 있는지, 있다면 무엇인지, 지금까지 고른 카드와 세트는 무엇인지. */
export function projectRunUpgrades(snapshot) {
  const state = readRunUpgradeState(snapshot.extensions);
  const valid = validateRunUpgradeState(state).ok;
  const campaign = snapshot.campaign;
  const pickedToday = valid && state.picks.some((pick) => pick.day === campaign?.day);
  const offerIds = valid && snapshot.runtimePhase === "PLANNING" && !pickedToday && campaign?.terminalResult == null
    ? offerForExtensions({ campaignId: campaign.campaignId, day: campaign.day, extensions: snapshot.extensions, state })
    : [];
  const stacks = ownedStacks(snapshot.extensions);
  const tagPoints = countTagPoints(stacks);
  return freezeDeep({
    pendingPick: offerIds.length > 0,
    treasureDay: offerIds.some((cardId) => RELIC_ID_SET.has(cardId)),
    offers: offerIds.map((cardId) => ({ ...presentCard(CARD_BY_ID.get(cardId)), stacks: stacks[cardId] })),
    owned: RUN_UPGRADE_CATALOG
      .filter((card) => stacks[card.cardId] > 0)
      .map((card) => ({ cardId: card.cardId, displayName: card.displayName, rarity: card.rarity, stacks: stacks[card.cardId] })),
    tagPoints,
    setBonuses: activeSetBonuses(stacks).map((bonus) => ({ tag: bonus.tag, points: bonus.points, description: bonus.description })),
    effects: aggregateRunUpgradeEffects(snapshot.extensions, { day: campaign?.day ?? null }),
  });
}

function validatePickPayload(payload) {
  if (!isPlainRecord(payload) || !Number.isSafeInteger(payload.day) || !isStableIdentifier(payload.cardId)) {
    return failure("INVALID_RUN_UPGRADE_PAYLOAD");
  }
  return validationSuccess();
}

export function planRunUpgradePick({ campaign, extensions }, payload) {
  const payloadValidation = validatePickPayload(payload);
  if (!payloadValidation.ok) return payloadValidation;
  if (payload.day !== campaign.day) {
    return failure("RUN_UPGRADE_DAY_MISMATCH", { payloadDay: payload.day, campaignDay: campaign.day });
  }
  const state = readRunUpgradeState(extensions);
  const stateValidation = validateRunUpgradeState(state);
  if (!stateValidation.ok) return stateValidation;
  if (state.picks.some((pick) => pick.day === campaign.day)) return failure("RUN_UPGRADE_ALREADY_PICKED");
  const offers = offerForExtensions({ campaignId: campaign.campaignId, day: campaign.day, extensions, state });
  if (offers.length === 0) return failure("RUN_UPGRADE_NOT_AVAILABLE_TODAY");
  if (!offers.includes(payload.cardId)) return failure("RUN_UPGRADE_NOT_OFFERED", { cardId: payload.cardId });
  const nextExtensions = isPlainRecord(extensions) ? cloneValue(extensions) : {};
  nextExtensions[RUN_UPGRADE_NAMESPACE] = {
    picks: [...cloneValue(state.picks), { day: campaign.day, cardId: payload.cardId }],
  };
  return success({
    extensions: nextExtensions,
    day: campaign.day,
    cardId: payload.cardId,
    offers,
  });
}

export function createRunUpgradePickAtomicTransaction() {
  return defineAtomicTransaction({
    name: RUN_UPGRADE_COMMAND.PICK,
    readSet: RUN_UPGRADE_PICK_READ_SET,
    writeSet: RUN_UPGRADE_PICK_WRITE_SET,
    allowedPhases: ["PLANNING"],
    validatePayload(ctx) {
      return validatePickPayload(ctx.command.payload);
    },
    preflight(ctx) {
      return planRunUpgradePick({
        campaign: ctx.read("campaign"),
        extensions: ctx.read("extensions"),
      }, ctx.command.payload);
    },
    mutate(draft) {
      const planned = planRunUpgradePick({
        campaign: draft.read("campaign"),
        extensions: draft.read("extensions"),
      }, draft.command.payload);
      if (!planned.ok) return planned;
      draft.replace("extensions", planned.plan.extensions);
      return validationSuccess();
    },
    postconditions(before, after, ctx) {
      const planned = planRunUpgradePick({
        campaign: before.campaign,
        extensions: before.extensions,
      }, ctx.command.payload);
      if (!planned.ok) return planned;
      return equivalent(after.extensions, planned.plan.extensions)
        ? validationSuccess({ cardId: planned.plan.cardId })
        : failure("RUN_UPGRADE_POSTCONDITION_FAILED");
    },
    events(before, _after, ctx) {
      const planned = planRunUpgradePick({
        campaign: before.campaign,
        extensions: before.extensions,
      }, ctx.command.payload);
      if (!planned.ok) return [];
      return [{
        causeId: `run-upgrade:${planned.plan.day}`,
        type: "run-upgrade.picked",
        payload: { day: planned.plan.day, cardId: planned.plan.cardId },
      }];
    },
  });
}

function commandEnvelope(input) {
  return {
    commandId: input?.commandId,
    expectedRevision: input?.expectedRevision,
    generationId: input?.generationId,
    issuedAtSimulationMs: input?.issuedAtSimulationMs,
    causeId: `run-upgrade:${input?.payload?.day}`,
    type: RUN_UPGRADE_COMMAND.PICK,
    payload: input?.payload,
    readSet: [...RUN_UPGRADE_PICK_READ_SET],
    writeSet: [...RUN_UPGRADE_PICK_WRITE_SET],
  };
}

export class RunUpgradeSystem {
  constructor(commandBus, { register = true } = {}) {
    if (!commandBus || typeof commandBus.register !== "function" || typeof commandBus.dispatch !== "function") {
      throw new TypeError("RunUpgradeSystem에는 CommandBus가 필요합니다.");
    }
    this.commandBus = commandBus;
    this.registered = false;
    if (register) this.register();
  }

  register() {
    if (this.registered) return this;
    this.commandBus.register(RUN_UPGRADE_COMMAND.PICK, createRunUpgradePickAtomicTransaction());
    this.registered = true;
    return this;
  }

  pick(input) {
    return this.commandBus.dispatch(commandEnvelope(input));
  }

  project(snapshot) {
    return projectRunUpgrades(snapshot);
  }
}

export function registerRunUpgradeSystem(commandBus) {
  return new RunUpgradeSystem(commandBus, { register: true });
}
