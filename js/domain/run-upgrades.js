import { cloneValue, freezeDeep, validationFailure, validationSuccess } from "../core/result.js";
import { defineAtomicTransaction, isStableIdentifier } from "../core/transaction.js";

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
});

export const RUN_UPGRADE_CATALOG = freezeDeep([
  {
    cardId: "card.signboard",
    displayName: "소문난 간판",
    description: "매일 손님이 1명 더 와요.",
    effect: { type: RUN_UPGRADE_EFFECT.GUEST_COUNT_BONUS, value: 1 },
    maxStacks: 3,
  },
  {
    cardId: "card.warm_tea",
    displayName: "따뜻한 보리차",
    description: "손님이 5초 더 기다려 줘요.",
    effect: { type: RUN_UPGRADE_EFFECT.PATIENCE_BONUS_MS, value: 5_000 },
    maxStacks: 3,
  },
  {
    cardId: "card.seasoned_pan",
    displayName: "길든 무쇠 팬",
    description: "조리 타이밍 판정 구간이 0.12초 넓어져요.",
    effect: { type: RUN_UPGRADE_EFFECT.TIMING_WINDOW_BONUS_MS, value: 120 },
    maxStacks: 2,
  },
  {
    cardId: "card.regular_menu",
    displayName: "단골 메뉴판",
    description: "같은 요리를 하루 1번 더 제값에 팔고 평판도 올라요.",
    effect: { type: RUN_UPGRADE_EFFECT.VARIETY_LIMIT_BONUS, value: 1 },
    maxStacks: 3,
  },
  {
    cardId: "card.chef_pride",
    displayName: "주방장의 자존심",
    description: "완벽하게 조리한 요리를 팔면 평판이 1 더 올라요.",
    effect: { type: RUN_UPGRADE_EFFECT.PERFECT_COOK_REPUTATION_BONUS, value: 1 },
    maxStacks: 2,
  },
]);

const CARD_BY_ID = new Map(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, card]));

export const ZERO_RUN_UPGRADE_EFFECTS = freezeDeep({
  guestCountBonus: 0,
  patienceBonusMs: 0,
  timingWindowBonusMs: 0,
  varietyLimitBonus: 0,
  perfectCookReputationBonus: 0,
});

const EFFECT_FIELD = Object.freeze({
  [RUN_UPGRADE_EFFECT.GUEST_COUNT_BONUS]: "guestCountBonus",
  [RUN_UPGRADE_EFFECT.PATIENCE_BONUS_MS]: "patienceBonusMs",
  [RUN_UPGRADE_EFFECT.TIMING_WINDOW_BONUS_MS]: "timingWindowBonusMs",
  [RUN_UPGRADE_EFFECT.VARIETY_LIMIT_BONUS]: "varietyLimitBonus",
  [RUN_UPGRADE_EFFECT.PERFECT_COOK_REPUTATION_BONUS]: "perfectCookReputationBonus",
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

/** 고른 카드들의 효과 합계. 다른 시스템은 이 함수만 거쳐서 카드 효과를 읽는다. */
export function aggregateRunUpgradeEffects(extensions) {
  const state = readRunUpgradeState(extensions);
  if (!validateRunUpgradeState(state).ok) return ZERO_RUN_UPGRADE_EFFECTS;
  const total = { ...ZERO_RUN_UPGRADE_EFFECTS };
  for (const pick of state.picks) {
    const card = CARD_BY_ID.get(pick.cardId);
    total[EFFECT_FIELD[card.effect.type]] += card.effect.value;
  }
  return freezeDeep(total);
}

// FNV-1a 32bit. 카드 제시는 게임 RNG stream을 건드리지 않아야(다른 결정론 검사에 영향 없게) 해서 따로 둔다.
function hash32(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 이 날 제시되는 카드. 최대 3장, 쌓을 수 있는 한도가 남은 카드 중에서 고른다. */
export function offerRunUpgrades({ campaignId, day, state }) {
  if (!Number.isSafeInteger(day) || day < RUN_UPGRADE_FIRST_PICK_DAY || day > 14) return [];
  const stacks = countRunUpgradeStacks(state);
  const eligible = RUN_UPGRADE_CATALOG
    .filter((card) => stacks[card.cardId] < card.maxStacks)
    .map((card) => card.cardId);
  let seed = hash32(`${campaignId}:run-upgrade:${day}`);
  // Fisher-Yates를 결정론적 LCG로 돌린다.
  for (let index = eligible.length - 1; index > 0; index -= 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const swapIndex = seed % (index + 1);
    [eligible[index], eligible[swapIndex]] = [eligible[swapIndex], eligible[index]];
  }
  return eligible.slice(0, RUN_UPGRADE_OFFER_SIZE);
}

/** UI용: 오늘 골라야 할 카드가 있는지, 있다면 무엇인지, 지금까지 고른 카드는 무엇인지. */
export function projectRunUpgrades(snapshot) {
  const state = readRunUpgradeState(snapshot.extensions);
  const valid = validateRunUpgradeState(state).ok;
  const campaign = snapshot.campaign;
  const pickedToday = valid && state.picks.some((pick) => pick.day === campaign?.day);
  const offerIds = valid && snapshot.runtimePhase === "PLANNING" && !pickedToday && campaign?.terminalResult == null
    ? offerRunUpgrades({ campaignId: campaign.campaignId, day: campaign.day, state })
    : [];
  const stacks = valid ? countRunUpgradeStacks(state) : countRunUpgradeStacks({ picks: [] });
  return freezeDeep({
    pendingPick: offerIds.length > 0,
    offers: offerIds.map((cardId) => ({ ...cloneValue(CARD_BY_ID.get(cardId)), stacks: stacks[cardId] })),
    owned: RUN_UPGRADE_CATALOG
      .filter((card) => stacks[card.cardId] > 0)
      .map((card) => ({ cardId: card.cardId, displayName: card.displayName, stacks: stacks[card.cardId] })),
    effects: valid ? aggregateRunUpgradeEffects(snapshot.extensions) : ZERO_RUN_UPGRADE_EFFECTS,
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
  const offers = offerRunUpgrades({ campaignId: campaign.campaignId, day: campaign.day, state });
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
