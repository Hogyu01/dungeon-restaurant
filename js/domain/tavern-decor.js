import { IdService } from "../core/ids.js";
import { cloneValue, freezeDeep, validationFailure, validationSuccess } from "../core/result.js";
import { defineAtomicTransaction, isStableIdentifier } from "../core/transaction.js";
import {
  applyCashTransactionToDraft,
  CASH_TRANSACTION_POLICIES,
  LEDGER_CATEGORY,
  LEDGER_DIRECTION,
  LEDGER_TYPE,
} from "./cash-transaction-api.js";
import { calculateAvailableCashG, validateEconomyState } from "./economy.js";

/**
 * 식당 꾸밈과 아늑함.
 *
 * 길드 게시판에서 시설 옆에 파는 장식이다. 산 장식은 식당에 그대로 나타나고(렌더러가 읽는다),
 * 장식마다 붙은 아늑함 점수를 더한 값이 손님 인내심을 조금 늘린다(아늑함 1점마다 +0.5초).
 *
 * 판 안 기록은 extensions.tavern 하나에만 둔다. 저장 slice와 formatVersion은 바꾸지 않는다.
 *   { version: 1, decor: [{ decorId, day, costG, transactionId, causeId }] }
 * 돈은 CashTransactionAPI의 DECOR_PURCHASE 장부로만 나간다(준비 단계에서만). 기록이 없는 예전
 * 저장은 장식 없는 식당이다.
 */

export const TAVERN_NAMESPACE = "tavern";
export const TAVERN_STATE_VERSION = 1;

export const TAVERN_COMMAND = Object.freeze({
  PURCHASE_DECOR: "tavern.decor.purchase",
});

export const DECOR_PURCHASE_READ_SET = Object.freeze(["campaign"]);
export const DECOR_PURCHASE_WRITE_SET = Object.freeze(["economy", "extensions", "idCounters"]);

/** 아늑함 1점이 늘리는 손님 인내심(ms). */
export const COMFORT_PATIENCE_MS_PER_POINT = 500;

/**
 * 장식 목록. 값과 효과는 일부러 작다(시설 "푹신한 긴의자"가 110G에 인내심 +5초).
 * 아늑함을 다 채워도(6점) 인내심 +3초이고, 다 사면 280G가 빚 갚을 돈에서 빠진다.
 */
export const DECOR_CATALOG = freezeDeep([
  {
    decorId: "decor.window_flowers",
    displayName: "창가 꽃화분",
    description: "창 아래 꽃이 피어요",
    costG: 40,
    comfort: 1,
    unlockReputation: 0,
  },
  {
    decorId: "decor.gold_rug",
    displayName: "금빛 양탄자",
    description: "가운데 탁자 밑에 까는 새 양탄자",
    costG: 60,
    comfort: 1,
    unlockReputation: 0,
  },
  {
    decorId: "decor.standing_lanterns",
    displayName: "등불 기둥",
    description: "홀 구석을 밝히는 등불 한 쌍",
    costG: 80,
    comfort: 2,
    unlockReputation: 34,
  },
  {
    decorId: "decor.hearth_armchairs",
    displayName: "벽난로 안락의자",
    description: "벽난로 앞 걸상을 안락의자로 바꿔요",
    costG: 100,
    comfort: 2,
    unlockReputation: 40,
  },
]);

const DECOR_BY_ID = new Map(DECOR_CATALOG.map((entry) => [entry.decorId, entry]));
export const MAX_COMFORT = DECOR_CATALOG.reduce((sum, entry) => sum + entry.comfort, 0);

export function getDecor(decorId) {
  return DECOR_BY_ID.get(decorId) ?? null;
}

const MESSAGE_BY_CODE = Object.freeze({
  INVALID_DECOR_PAYLOAD: "장식 구매 요청이 올바르지 않습니다.",
  DECOR_DAY_MISMATCH: "오늘 날짜로만 장식을 살 수 있습니다.",
  DECOR_NOT_FOUND: "없는 장식입니다.",
  DECOR_ALREADY_OWNED: "이미 들여놓은 장식입니다.",
  DECOR_REPUTATION_LOCKED: "평판이 더 필요합니다.",
  DECOR_CAMPAIGN_ENDED: "판이 끝나 장식을 살 수 없습니다.",
  INVALID_TAVERN_STATE: "식당 꾸밈 기록이 올바르지 않습니다.",
  DECOR_LEDGER_LINK_MISMATCH: "장식 구매 기록과 장부가 맞지 않습니다.",
  DECOR_ID_ALLOCATION_FAILED: "장식 구매 ID를 만들 수 없습니다.",
  DECOR_POSTCONDITION_FAILED: "장식 구매 결과가 계획과 다릅니다.",
});

function failure(code, details = undefined) {
  return validationFailure(code, [], {
    message: MESSAGE_BY_CODE[code] ?? "장식 처리에 실패했습니다.",
    ...(details && typeof details === "object" ? details : {}),
  });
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

export function emptyTavernState() {
  return { version: TAVERN_STATE_VERSION, decor: [] };
}

/** 기록이 없거나 모양이 틀리면 빈 식당으로 읽는다(검증은 validateTavernState가 따로 한다). */
export function readTavernState(extensions) {
  const state = isPlainRecord(extensions) ? extensions[TAVERN_NAMESPACE] : undefined;
  if (!isPlainRecord(state)) return emptyTavernState();
  return { version: state.version, decor: Array.isArray(state.decor) ? state.decor : [] };
}

export function validateTavernState(state) {
  if (!isPlainRecord(state) || state.version !== TAVERN_STATE_VERSION || !Array.isArray(state.decor)) {
    return failure("INVALID_TAVERN_STATE");
  }
  const seen = new Set();
  for (const [index, record] of state.decor.entries()) {
    if (!isPlainRecord(record) || !DECOR_BY_ID.has(record.decorId) || seen.has(record.decorId) ||
        !Number.isSafeInteger(record.day) || record.day < 1 || record.day > 14 ||
        record.costG !== DECOR_BY_ID.get(record.decorId).costG ||
        !isStableIdentifier(record.transactionId) || !isStableIdentifier(record.causeId)) {
      return failure("INVALID_TAVERN_STATE", { index });
    }
    if (index > 0 && record.day < state.decor[index - 1].day) return failure("INVALID_TAVERN_STATE", { index });
    seen.add(record.decorId);
  }
  return validationSuccess({ decorCount: state.decor.length });
}

/** 장식 기록 하나하나에 같은 transaction의 DECOR_PURCHASE 장부 줄이 있고, 그 반대도 맞는지. */
export function validateDecorLedgerLinks(state, economy) {
  const stateValidation = validateTavernState(state);
  if (!stateValidation.ok) return stateValidation;
  const economyValidation = validateEconomyState(economy);
  if (!economyValidation.ok) return failure("DECOR_LEDGER_LINK_MISMATCH", { cause: economyValidation.code });
  const entries = economy.ledger.filter((entry) => entry.category === LEDGER_CATEGORY.DECOR_PURCHASE);
  if (entries.length !== state.decor.length) {
    return failure("DECOR_LEDGER_LINK_MISMATCH", { ledgerCount: entries.length, decorCount: state.decor.length });
  }
  const byTransaction = new Map(entries.map((entry) => [entry.transactionId, entry]));
  for (const record of state.decor) {
    const entry = byTransaction.get(record.transactionId);
    if (!entry || entry.day !== record.day || entry.causeId !== record.causeId || entry.amountG !== record.costG ||
        entry.type !== LEDGER_TYPE.DECOR_PURCHASE || entry.direction !== LEDGER_DIRECTION.OUTFLOW) {
      return failure("DECOR_LEDGER_LINK_MISMATCH", { decorId: record.decorId });
    }
  }
  return validationSuccess();
}

/** 들여놓은 장식 ID(산 순서). 모양이 틀린 기록은 무시한다. */
export function ownedDecorIds(extensions) {
  const state = readTavernState(extensions);
  return state.decor.map((record) => record?.decorId).filter((decorId) => DECOR_BY_ID.has(decorId));
}

/** 아늑함 점수(0~MAX_COMFORT). */
export function comfortOf(extensions) {
  return [...new Set(ownedDecorIds(extensions))].reduce((sum, decorId) => sum + DECOR_BY_ID.get(decorId).comfort, 0);
}

export function comfortPatienceBonusMs(comfort) {
  return Math.max(0, Math.min(MAX_COMFORT, comfort)) * COMFORT_PATIENCE_MS_PER_POINT;
}

/** 주문 인내심 계산이 더하는 값. 장식이 없으면 0. */
export function comfortPatienceBonusMsFromExtensions(extensions) {
  return comfortPatienceBonusMs(comfortOf(extensions));
}

function validatePayload(payload) {
  return isPlainRecord(payload) && Number.isSafeInteger(payload.day) && typeof payload.decorId === "string" &&
    isStableIdentifier(payload.decorId)
    ? validationSuccess()
    : failure("INVALID_DECOR_PAYLOAD");
}

function allocateIds(idCounters, campaign, day, generationId) {
  try {
    const idService = IdService.fromState(idCounters);
    if (idService.campaignId !== campaign.campaignId || idService.day !== day || idService.generationId !== generationId) {
      return failure("DECOR_ID_ALLOCATION_FAILED");
    }
    const transactionId = idService.next("tx");
    const causeId = idService.next("cause");
    if (![transactionId, causeId].every(isStableIdentifier)) return failure("DECOR_ID_ALLOCATION_FAILED");
    return Object.freeze({ ok: true, plan: { transactionId, causeId, idCounters: idService.snapshot() } });
  } catch {
    return failure("DECOR_ID_ALLOCATION_FAILED");
  }
}

/** 장식 구매 전체를 떼어 낸 사본 위에서 계획한다. 돈은 CashTransactionAPI의 draft helper로만 뺀다. */
export function planDecorPurchase({ campaign, economy, extensions, idCounters, runtimePhase, generationId }, payload) {
  const payloadValidation = validatePayload(payload);
  if (!payloadValidation.ok) return payloadValidation;
  if (!isPlainRecord(campaign) || payload.day !== campaign.day) {
    return failure("DECOR_DAY_MISMATCH", { payloadDay: payload.day, campaignDay: campaign?.day });
  }
  if (campaign.terminalResult != null) return failure("DECOR_CAMPAIGN_ENDED");
  const definition = DECOR_BY_ID.get(payload.decorId);
  if (!definition) return failure("DECOR_NOT_FOUND", { decorId: payload.decorId });
  const state = readTavernState(extensions);
  const links = validateDecorLedgerLinks(state, economy);
  if (!links.ok) return links;
  if (state.decor.some((record) => record.decorId === definition.decorId)) {
    return failure("DECOR_ALREADY_OWNED", { decorId: definition.decorId });
  }
  if (!Number.isInteger(campaign.reputation) || campaign.reputation < definition.unlockReputation) {
    return failure("DECOR_REPUTATION_LOCKED", { unlockReputation: definition.unlockReputation, reputation: campaign.reputation });
  }
  const ids = allocateIds(idCounters, campaign, payload.day, generationId);
  if (!ids.ok) return ids;
  const policy = CASH_TRANSACTION_POLICIES[LEDGER_CATEGORY.DECOR_PURCHASE];
  const economyCandidate = cloneValue(economy);
  const cash = applyCashTransactionToDraft(economyCandidate, {
    transactionId: ids.plan.transactionId,
    day: payload.day,
    category: LEDGER_CATEGORY.DECOR_PURCHASE,
    type: policy.type,
    direction: policy.direction,
    amountG: definition.costG,
    causeId: ids.plan.causeId,
  }, runtimePhase);
  if (!cash.ok) return cash;
  const record = {
    decorId: definition.decorId,
    day: payload.day,
    costG: definition.costG,
    transactionId: ids.plan.transactionId,
    causeId: ids.plan.causeId,
  };
  const nextExtensions = isPlainRecord(extensions) ? cloneValue(extensions) : {};
  nextExtensions[TAVERN_NAMESPACE] = { version: TAVERN_STATE_VERSION, decor: [...cloneValue(state.decor), record] };
  const after = validateDecorLedgerLinks(nextExtensions[TAVERN_NAMESPACE], economyCandidate);
  if (!after.ok) return after;
  return Object.freeze({
    ok: true,
    plan: freezeDeep({
      economy: economyCandidate,
      extensions: nextExtensions,
      idCounters: ids.plan.idCounters,
      record,
      definition: cloneValue(definition),
      comfortAfter: comfortOf(nextExtensions),
    }),
  });
}

export function createDecorPurchaseAtomicTransaction() {
  const plan = (source, payload, runtimePhase, generationId) => planDecorPurchase({
    campaign: source.campaign,
    economy: source.economy,
    extensions: source.extensions,
    idCounters: source.idCounters,
    runtimePhase,
    generationId,
  }, payload);
  return defineAtomicTransaction({
    name: TAVERN_COMMAND.PURCHASE_DECOR,
    readSet: DECOR_PURCHASE_READ_SET,
    writeSet: DECOR_PURCHASE_WRITE_SET,
    allowedPhases: ["PLANNING"],
    validatePayload(ctx) {
      return validatePayload(ctx.command.payload);
    },
    preflight(ctx) {
      return plan({
        campaign: ctx.read("campaign"),
        economy: ctx.read("economy"),
        extensions: ctx.read("extensions"),
        idCounters: ctx.read("idCounters"),
      }, ctx.command.payload, ctx.phase, ctx.generationId);
    },
    mutate(draft) {
      const planned = plan({
        campaign: draft.read("campaign"),
        economy: draft.read("economy"),
        extensions: draft.read("extensions"),
        idCounters: draft.read("idCounters"),
      }, draft.command.payload, "PLANNING", draft.command.generationId);
      if (!planned.ok) return planned;
      for (const slice of DECOR_PURCHASE_WRITE_SET) draft.replace(slice, planned.plan[slice]);
      return validationSuccess();
    },
    postconditions(before, after, ctx) {
      const planned = plan(before, ctx.command.payload, before.runtimePhase, before.generationId);
      if (!planned.ok) return planned;
      for (const slice of DECOR_PURCHASE_WRITE_SET) {
        if (!equivalent(after[slice], planned.plan[slice])) return failure("DECOR_POSTCONDITION_FAILED", { slice });
      }
      return validationSuccess({ decorId: planned.plan.record.decorId, costG: planned.plan.record.costG });
    },
    events(before, _after, ctx) {
      const planned = plan(before, ctx.command.payload, before.runtimePhase, before.generationId);
      if (!planned.ok) return [];
      return [{
        eventId: `${planned.plan.record.transactionId}.decor-purchased`,
        causeId: planned.plan.record.causeId,
        type: "tavern.decor-purchased",
        payload: {
          day: planned.plan.record.day,
          decorId: planned.plan.record.decorId,
          costG: planned.plan.record.costG,
          comfort: planned.plan.comfortAfter,
          transactionId: planned.plan.record.transactionId,
        },
      }];
    },
  });
}

/**
 * 게시판용 투영: 장식마다 값, 아늑함, 평판 조건, 살 수 있는지와 못 사는 이유, 그리고 지금 아늑함.
 */
export function projectTavernDecor(snapshot) {
  const campaign = snapshot?.campaign ?? null;
  const owned = new Set(ownedDecorIds(snapshot?.extensions));
  const reputation = Number.isInteger(campaign?.reputation) ? campaign.reputation : 0;
  let availableCashG = 0;
  try {
    availableCashG = calculateAvailableCashG(snapshot.economy);
  } catch {
    availableCashG = 0;
  }
  const planning = snapshot?.runtimePhase === "PLANNING" && campaign?.terminalResult == null;
  const comfort = comfortOf(snapshot?.extensions);
  const items = DECOR_CATALOG.map((definition) => {
    const isOwned = owned.has(definition.decorId);
    const met = reputation >= definition.unlockReputation;
    const disabledReason = !planning
      ? "DECOR_REQUIRES_PLANNING"
      : isOwned
        ? "DECOR_ALREADY_OWNED"
        : !met
          ? "DECOR_REPUTATION_LOCKED"
          : availableCashG < definition.costG
            ? "INSUFFICIENT_AVAILABLE_CASH"
            : null;
    return {
      ...cloneValue(definition),
      owned: isOwned,
      condition: { type: "REPUTATION", threshold: definition.unlockReputation, current: reputation, met },
      purchaseEnabled: disabledReason === null,
      disabledReason,
    };
  });
  return freezeDeep({
    comfort,
    maxComfort: MAX_COMFORT,
    patienceBonusMs: comfortPatienceBonusMs(comfort),
    patienceMsPerPoint: COMFORT_PATIENCE_MS_PER_POINT,
    items,
  });
}

function commandEnvelope(input) {
  return {
    commandId: input?.commandId,
    expectedRevision: input?.expectedRevision,
    generationId: input?.generationId,
    issuedAtSimulationMs: input?.issuedAtSimulationMs,
    type: TAVERN_COMMAND.PURCHASE_DECOR,
    payload: input?.payload,
    readSet: [...DECOR_PURCHASE_READ_SET],
    writeSet: [...DECOR_PURCHASE_WRITE_SET],
  };
}

export class TavernDecorSystem {
  constructor(commandBus, { register = true } = {}) {
    if (!commandBus || typeof commandBus.register !== "function" || typeof commandBus.dispatch !== "function") {
      throw new TypeError("TavernDecorSystem에는 CommandBus가 필요합니다.");
    }
    this.commandBus = commandBus;
    this.registered = false;
    if (register) this.register();
  }

  register() {
    if (this.registered) return this;
    this.commandBus.register(TAVERN_COMMAND.PURCHASE_DECOR, createDecorPurchaseAtomicTransaction());
    this.registered = true;
    return this;
  }

  purchase(input) {
    return this.commandBus.dispatch(commandEnvelope(input));
  }

  project(snapshot) {
    return projectTavernDecor(snapshot);
  }
}

export function registerTavernDecorSystem(commandBus) {
  return new TavernDecorSystem(commandBus, { register: true });
}

/**
 * r12-growth: 평판 단계. 판 안에서 가장 높았던 평판이 기준을 넘으면 식당이 스스로 바뀐다(거미줄이 걷히고
 * 꽃병, 깃발 줄, 전구 줄). 돈이 들지 않고 게임 수치도 바꾸지 않는 표시 전용 단계다. 한 번 오른 단계는
 * 평판이 잠시 떨어져도 그 판 안에서는 내려가지 않는다(가장 높았던 평판 기준).
 */
export const RENOWN_TIERS = freezeDeep([
  { tierId: "renown.1", reputation: 45, displayName: "단골이 생긴 집" },
  { tierId: "renown.2", reputation: 65, displayName: "이름난 주점" },
  { tierId: "renown.3", reputation: 85, displayName: "명성 높은 주점" },
]);

/** 이 판에서 가장 높았던 평판(현재 평판과 평판 기록 중 큰 값). 기록이 없으면 현재 평판. */
export function peakReputationOf(campaign) {
  const current = Number.isFinite(campaign?.reputation) ? campaign.reputation : 0;
  const history = Array.isArray(campaign?.reputationHistory) ? campaign.reputationHistory : [];
  return history.reduce((peak, entry) => (Number.isFinite(entry?.reputation) ? Math.max(peak, entry.reputation) : peak), current);
}

/** 가장 높았던 평판으로 다다른 평판 단계 ID들(낮은 단계부터). */
export function renownTierIds(campaign) {
  const peak = peakReputationOf(campaign);
  return RENOWN_TIERS.filter((tier) => peak >= tier.reputation).map((tier) => tier.tierId);
}

/** 성장 ID(시설·장식·평판 단계)의 한국어 이름. 화면은 t()로 바꿔 쓴다. 모르면 null. */
export function growthDisplayName(growthId, facilities = null) {
  const decor = getDecor(growthId);
  if (decor) return decor.displayName;
  const tier = RENOWN_TIERS.find((entry) => entry.tierId === growthId);
  if (tier) return tier.displayName;
  const definitions = Array.isArray(facilities?.definitions) ? facilities.definitions : [];
  return definitions.find((definition) => definition.facilityId === growthId)?.displayName ?? null;
}

/**
 * 렌더러가 읽는 "식당에 놓인 것" 목록: 산 시설 ID, 들여놓은 장식 ID, 다다른 평판 단계(r12), 정렬된 사본.
 * 같은 목록이면 같은 문자열이 되어 렌더러가 다시 그릴지 바로 알 수 있다.
 */
export function tavernGrowthIds(snapshot) {
  const facilities = Array.isArray(snapshot?.facilities?.purchasedFacilityIds) ? snapshot.facilities.purchasedFacilityIds : [];
  const renown = snapshot?.campaign ? renownTierIds(snapshot.campaign) : [];
  return [...new Set([...facilities, ...ownedDecorIds(snapshot?.extensions), ...renown])].sort();
}
