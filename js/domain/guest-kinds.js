import { cloneValue, freezeDeep, validationFailure, validationSuccess } from "../core/result.js";
import { defineAtomicTransaction, isStableIdentifier } from "../core/transaction.js";
import { COOK_JUDGMENT } from "./timing-cook.js";

/**
 * 손님 종류와 일행 — 홀이 살아 있어 보이게 하는 층(docs/quality-rubric.md 6번 기둥).
 *
 * - 손님 종류(kind): 보통 / 바쁜 모험가 / 단골 / 깐깐한 평론가 / 일행. 종류마다 인내심과
 *   값·평판 규칙이 조금씩 다르다. 효과는 이 파일의 표 하나에서만 나온다.
 * - 일행(party): 2~3명이 거의 같이 들어와 한 테이블에 앉는다. 도착 시각은 일행 단위로 정한다.
 * - 단골(regular): 판마다 정해지는 세 사람이 날을 바꿔 다시 온다. 지금까지 가장 잘 낸 요리
 *   (손님 장부 extensions.guestBook)를 기억해 그 요리를 먼저 찾고, 내 주면 평판이 조금 더 붙는다.
 *
 * 모두 결정적이다. 손님 계획은 demand RNG stream(planScheduledGuestGeneration)에서, 단골 얼굴은
 * campaignId 해시에서 나온다. Math.random·시계는 쓰지 않는다.
 * 손님 계획의 새 필드(guestKind, partyId, regularId, favoriteRecipeId)는 모두 선택이다. 없으면
 * 예전 손님(보통, 혼자)으로 본다. Service 상태는 저장되지 않으므로 저장 형식에는 영향이 없다.
 */

export const GUEST_KIND = Object.freeze({
  NORMAL: "normal",
  HURRIED: "hurried",
  REGULAR: "regular",
  CRITIC: "critic",
  PARTY: "party",
});

export const GUEST_KINDS = Object.freeze(Object.values(GUEST_KIND));

/**
 * 종류별 효과.
 * - patienceDeltaMs: 주문 인내심 변화(최소·최대는 orders.js가 자른다).
 * - salePriceBonusBp: 판매가 보너스(만분율). 바쁜 모험가의 팁.
 * - perfectPriceBonusBp / perfectReputationBonus: 완벽 조리 요리를 받았을 때 더 붙는 값·평판.
 * - normalCookReputationDelta: 보통 조리 요리를 받았을 때 판매 평판 변화에 더하는 값(평론가는 -1 → 0).
 * - favoriteReputationBonus: 단골이 좋아하는 요리를 받았을 때 더 붙는 평판.
 * - firstDay / weight: 처음 오는 날과 혼자 오는 손님 중 뽑힐 가중치(보통은 나머지).
 */
export const GUEST_KIND_RULES = Object.freeze({
  [GUEST_KIND.NORMAL]: Object.freeze({
    patienceDeltaMs: 3_000, salePriceBonusBp: 0, perfectPriceBonusBp: 0, perfectReputationBonus: 0,
    normalCookReputationDelta: 0, favoriteReputationBonus: 0, firstDay: 1, weight: 0,
  }),
  [GUEST_KIND.HURRIED]: Object.freeze({
    patienceDeltaMs: -9_000, salePriceBonusBp: 1_000, perfectPriceBonusBp: 0, perfectReputationBonus: 0,
    normalCookReputationDelta: 0, favoriteReputationBonus: 0, firstDay: 2, weight: 26,
  }),
  [GUEST_KIND.REGULAR]: Object.freeze({
    patienceDeltaMs: 4_000, salePriceBonusBp: 0, perfectPriceBonusBp: 0, perfectReputationBonus: 0,
    normalCookReputationDelta: 0, favoriteReputationBonus: 1, firstDay: 2, weight: 0,
  }),
  [GUEST_KIND.CRITIC]: Object.freeze({
    patienceDeltaMs: -3_000, salePriceBonusBp: 0, perfectPriceBonusBp: 0, perfectReputationBonus: 1,
    normalCookReputationDelta: -1, favoriteReputationBonus: 0, firstDay: 3, weight: 14,
  }),
  [GUEST_KIND.PARTY]: Object.freeze({
    patienceDeltaMs: 12_000, salePriceBonusBp: 0, perfectPriceBonusBp: 0, perfectReputationBonus: 0,
    normalCookReputationDelta: 0, favoriteReputationBonus: 0, firstDay: 1, weight: 0,
  }),
});

/**
 * 일행 규칙. 1일차는 일행 한 쌍만(가르치는 날), 2일차부터 자리마다 일정 확률로 둘이 같이 온다.
 * 세 명 일행 규칙도 있지만 테이블이 2인용이라 지금은 꺼 두었다(trioChancePercent 0). 4인 테이블이
 * 생기면 올려 볼 것 — 밸런스 시뮬레이션(tools/balance-sim.mjs)을 다시 돌려야 한다.
 */
export const GUEST_PARTY_RULES = Object.freeze({
  partyChancePercent: 20,
  earlyPartyChancePercent: 20,
  earlyDays: 3,
  trioChancePercent: 0,
  memberArrivalGapMs: 700,
  firstDayPairAt: 2,
  maximumCriticsPerDay: 2,
});

/** 단골 세 사람. 얼굴(archetype)은 판마다 campaignId 해시로 정해지고 이름은 고정이다. */
export const REGULAR_CAST = Object.freeze([
  Object.freeze({ regularId: "regular.bram", name: "브람" }),
  Object.freeze({ regularId: "regular.mira", name: "미라" }),
  Object.freeze({ regularId: "regular.tot", name: "토트" }),
]);

/** 앉아서 요리를 받은 뒤 먹고 일어나기까지(표시 전용 체류 시간, 경제 판정과 무관). */
export const GUEST_MEAL_DWELL_MS = Object.freeze({
  minimumMs: 7_000,
  spreadMs: 4_000,
});

export function guestKindRules(kind) {
  return GUEST_KIND_RULES[kind] ?? GUEST_KIND_RULES[GUEST_KIND.NORMAL];
}

/** 계획에 종류가 없으면(예전 계획) 보통 손님이다. */
export function guestKindOfPlan(plan) {
  return GUEST_KINDS.includes(plan?.guestKind) ? plan.guestKind : GUEST_KIND.NORMAL;
}

function hash32(text) {
  let h = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 판의 단골 세 사람 각각의 얼굴. 같은 판이면 언제나 같다. */
export function regularArchetypeId(campaignId, regularId, archetypeIds) {
  const sorted = [...archetypeIds].sort();
  if (sorted.length === 0) return null;
  return sorted[hash32(`${campaignId}:${regularId}`) % sorted.length];
}

export function regularCastMember(regularId) {
  return REGULAR_CAST.find((member) => member.regularId === regularId) ?? null;
}

/** 먹고 일어나기까지 걸리는 시간. guestId 해시로 정해 손님마다 조금씩 다르다. */
export function guestMealDwellMs(guestId) {
  return GUEST_MEAL_DWELL_MS.minimumMs + (hash32(String(guestId)) % (GUEST_MEAL_DWELL_MS.spreadMs + 1));
}

// ── 오늘의 입맛 (r11) ──────────────────────────────────────────────
// 날마다 동네 손님들이 찾는 요리가 하나 있다. 그 요리는 오늘 값이 더 붙고(priceBonusBp), 질리는 한도도
// 늘어난다(varietyLimitBonus). 준비 단계 메뉴판에 한 줄로 보여 주므로, 메뉴를 날마다 바꿔 입맛을 따라가는
// 길(rotate)과 마진 좋은 두 요리를 고정하는 길(topTwo)이 둘 다 산다. 따로 저장하지 않고
// 판 id·날짜·지금 열린 요리로 다시 계산한다(열린 요리는 하루 안에서는 바뀌지 않는다, unlocks.js).
export const CRAVING_RULES = Object.freeze({
  firstDay: 2,
  priceBonusBp: 1_750,
  varietyLimitBonus: 2,
});

/** 오늘 손님들이 찾는 요리 id. 열린 요리 목록(순서 무관)에서 판 id·날짜 해시로 고른다. 없으면 null. */
export function todayCravingRecipeId({ campaignId, day, recipeIds }) {
  if (!Number.isSafeInteger(day) || day < CRAVING_RULES.firstDay) return null;
  const pool = [...new Set(Array.isArray(recipeIds) ? recipeIds.filter((id) => typeof id === "string") : [])].sort();
  if (pool.length === 0) return null;
  return pool[hash32(`${campaignId}:craving:${day}`) % pool.length];
}

/** 이번 접시가 오늘의 입맛이면 붙는 판매 효과(값 만분율 + 질리는 한도). 아니면 0. */
export function cravingSaleEffects(cravingRecipeId, recipeId) {
  const match = Boolean(cravingRecipeId) && cravingRecipeId === recipeId;
  return Object.freeze({
    craving: match,
    salePriceBonusBp: match ? CRAVING_RULES.priceBonusBp : 0,
    varietyLimitBonus: match ? CRAVING_RULES.varietyLimitBonus : 0,
  });
}

/** 하루에 올 수 있는 단골 수: 2~7일차 1명, 8일차부터 2명. */
export function regularsPerDay(day) {
  if (day < guestKindRules(GUEST_KIND.REGULAR).firstDay) return 0;
  return day >= 8 ? 2 : 1;
}

/**
 * 오늘 손님을 일행으로 묶고 종류를 정한다.
 * nextInt(n)는 [0, n) 정수를 돌려주는 결정적 함수(게임은 demand stream, 시뮬레이터는 자체 RNG).
 * 반환: [{ size, kinds: [kind...], regularSlot: index|null }] — 도착 순서대로.
 * 손님 수의 합은 guestCount와 같다.
 */
export function planGuestParties({ day, guestCount, nextInt }) {
  if (!Number.isSafeInteger(day) || day < 1 || !Number.isSafeInteger(guestCount) || guestCount < 0 ||
      typeof nextInt !== "function") {
    throw new TypeError("planGuestParties 입력이 올바르지 않습니다.");
  }
  const parties = [];
  let remaining = guestCount;
  let index = 0;
  let critics = 0;
  let regulars = 0;
  const regularLimit = regularsPerDay(day);
  while (remaining > 0) {
    let size = 1;
    if (day === 1) {
      if (index === GUEST_PARTY_RULES.firstDayPairAt && remaining >= 2) size = 2;
    } else if (remaining >= 2 && nextInt(100) < (day <= GUEST_PARTY_RULES.earlyDays
      ? GUEST_PARTY_RULES.earlyPartyChancePercent
      : GUEST_PARTY_RULES.partyChancePercent)) {
      size = remaining >= 3 && nextInt(100) < GUEST_PARTY_RULES.trioChancePercent ? 3 : 2;
    }
    let kinds;
    if (size > 1) {
      kinds = Array.from({ length: size }, () => GUEST_KIND.PARTY);
    } else {
      // 단골은 하루의 앞쪽 손님 중에서 한 명씩(두 번째 손님부터) 섞여 온다.
      let kind = GUEST_KIND.NORMAL;
      if (regulars < regularLimit && index >= 1 && nextInt(100) < 45) {
        kind = GUEST_KIND.REGULAR;
      } else {
        const candidates = [GUEST_KIND.HURRIED, GUEST_KIND.CRITIC].filter((candidate) =>
          day >= guestKindRules(candidate).firstDay &&
          (candidate !== GUEST_KIND.CRITIC || critics < GUEST_PARTY_RULES.maximumCriticsPerDay));
        const roll = candidates.length > 0 ? nextInt(100) : 100;
        let cursor = 0;
        for (const candidate of candidates) {
          cursor += guestKindRules(candidate).weight;
          if (roll < cursor) { kind = candidate; break; }
        }
      }
      if (kind === GUEST_KIND.REGULAR) regulars += 1;
      if (kind === GUEST_KIND.CRITIC) critics += 1;
      kinds = [kind];
    }
    parties.push({ size, kinds });
    remaining -= size;
    index += 1;
  }
  // 남은 단골 자리가 있고 혼자 온 손님이 있으면 하루 끝 전에 한 명을 단골로 바꾼다(결정적으로 맨 뒤 보통 손님).
  for (let pos = parties.length - 1; regulars < regularLimit && pos >= 1; pos -= 1) {
    if (parties[pos].size === 1 && parties[pos].kinds[0] === GUEST_KIND.NORMAL) {
      parties[pos].kinds = [GUEST_KIND.REGULAR];
      regulars += 1;
    }
  }
  return parties;
}

/** 오늘 오는 단골의 순서: 날짜에 따라 돌아가며 온다(같은 판이면 같은 순서). */
export function regularIdForDay(day, slot) {
  return REGULAR_CAST[(day + slot * 2) % REGULAR_CAST.length].regularId;
}

// ---------------------------------------------------------------- 손님 장부 (판 안에서 기억하는 것)

export const GUEST_BOOK_NAMESPACE = "guestBook";
export const GUEST_BOOK_VERSION = 1;
export const GUEST_BOOK_COMMAND = Object.freeze({ RECORD_DAY: "guest-book.day.record" });
export const GUEST_BOOK_READ_SET = Object.freeze(["campaign", "sales", "extensions"]);
export const GUEST_BOOK_WRITE_SET = Object.freeze(["extensions"]);

const MESSAGE_BY_CODE = Object.freeze({
  GUEST_BOOK_STATE_INVALID: "손님 장부 기록이 올바르지 않습니다.",
  GUEST_BOOK_DAY_ALREADY_RECORDED: "오늘 손님 장부는 이미 적었습니다.",
  GUEST_BOOK_CONTEXT_INVALID: "손님 장부를 적을 수 없는 상태입니다.",
  GUEST_BOOK_POSTCONDITION_FAILED: "손님 장부 기록 사후조건이 맞지 않습니다.",
});

function failure(code, details = undefined) {
  return validationFailure(code, [], {
    message: MESSAGE_BY_CODE[code] ?? "손님 장부 검증에 실패했습니다.",
    ...(details && typeof details === "object" ? details : {}),
  });
}

function isPlainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function emptyGuestBook() {
  return { version: GUEST_BOOK_VERSION, recordedDays: [], perfectByRecipe: {}, soldByRecipe: {} };
}

function validCountMap(value) {
  return isPlainRecord(value) && Object.entries(value).every(([recipeId, count]) =>
    isStableIdentifier(recipeId) && Number.isSafeInteger(count) && count >= 0);
}

export function validateGuestBook(book) {
  if (!isPlainRecord(book) || book.version !== GUEST_BOOK_VERSION || !Array.isArray(book.recordedDays) ||
      !book.recordedDays.every((day, index) => Number.isSafeInteger(day) && day >= 1 && day <= 14 &&
        (index === 0 || day > book.recordedDays[index - 1])) ||
      !validCountMap(book.perfectByRecipe) || !validCountMap(book.soldByRecipe)) {
    return failure("GUEST_BOOK_STATE_INVALID");
  }
  return validationSuccess();
}

/** extensions에 장부가 없거나 깨졌으면(예전 저장) 빈 장부로 본다. */
export function readGuestBook(extensions) {
  const book = isPlainRecord(extensions) ? extensions[GUEST_BOOK_NAMESPACE] : undefined;
  return book && validateGuestBook(book).ok ? book : emptyGuestBook();
}

/**
 * 지금까지 가장 잘 낸 요리: 완벽 조리 판매 2점 + 판매 1점이 가장 높은 요리(동점이면 ID 순).
 * candidates를 주면 그 안에서만 고른다. 없으면 null.
 */
export function bestDishFromGuestBook(book, candidates = null) {
  const allowed = candidates ? new Set(candidates) : null;
  const ids = [...new Set([...Object.keys(book.soldByRecipe), ...Object.keys(book.perfectByRecipe)])]
    .filter((recipeId) => !allowed || allowed.has(recipeId))
    .sort();
  let best = null;
  let bestScore = 0;
  for (const recipeId of ids) {
    const score = (book.perfectByRecipe[recipeId] ?? 0) * 2 + (book.soldByRecipe[recipeId] ?? 0);
    if (score > bestScore) { best = recipeId; bestScore = score; }
  }
  return best;
}

export function planGuestBookRecord({ campaign, sales, extensions }) {
  if (!isPlainRecord(campaign) || !Number.isSafeInteger(campaign.day) ||
      !isPlainRecord(sales) || sales.day !== campaign.day || !Array.isArray(sales.sales)) {
    return failure("GUEST_BOOK_CONTEXT_INVALID");
  }
  const book = cloneValue(readGuestBook(extensions));
  if (book.recordedDays.includes(campaign.day)) {
    return failure("GUEST_BOOK_DAY_ALREADY_RECORDED", { day: campaign.day });
  }
  for (const sale of sales.sales) {
    book.soldByRecipe[sale.recipeId] = (book.soldByRecipe[sale.recipeId] ?? 0) + 1;
    if (sale.cookJudgment === COOK_JUDGMENT.SUCCESS) {
      book.perfectByRecipe[sale.recipeId] = (book.perfectByRecipe[sale.recipeId] ?? 0) + 1;
    }
  }
  book.recordedDays = [...book.recordedDays, campaign.day];
  const nextExtensions = isPlainRecord(extensions) ? cloneValue(extensions) : {};
  nextExtensions[GUEST_BOOK_NAMESPACE] = book;
  return Object.freeze({ ok: true, plan: freezeDeep({ extensions: nextExtensions, day: campaign.day, book }) });
}

function equivalent(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function createGuestBookRecordAtomicTransaction() {
  const plan = (read) => planGuestBookRecord({
    campaign: read("campaign"),
    sales: read("sales"),
    extensions: read("extensions"),
  });
  return defineAtomicTransaction({
    name: GUEST_BOOK_COMMAND.RECORD_DAY,
    readSet: GUEST_BOOK_READ_SET,
    writeSet: GUEST_BOOK_WRITE_SET,
    allowedPhases: ["SETTLEMENT"],
    validatePayload(ctx) {
      return isPlainRecord(ctx.command.payload) ? validationSuccess() : failure("GUEST_BOOK_CONTEXT_INVALID");
    },
    preflight(ctx) {
      return plan((slice) => ctx.read(slice));
    },
    mutate(draft) {
      const planned = plan((slice) => draft.read(slice));
      if (!planned.ok) return planned;
      draft.replace("extensions", planned.plan.extensions);
      return validationSuccess();
    },
    postconditions(before, after) {
      const planned = plan((slice) => before[slice]);
      if (!planned.ok) return planned;
      return equivalent(after.extensions, planned.plan.extensions)
        ? validationSuccess()
        : failure("GUEST_BOOK_POSTCONDITION_FAILED");
    },
    events(before) {
      const planned = plan((slice) => before[slice]);
      if (!planned.ok) return [];
      return [{
        causeId: `guest-book:${planned.plan.day}`,
        type: "guest-book.day-recorded",
        payload: { day: planned.plan.day, bestDishRecipeId: bestDishFromGuestBook(planned.plan.book) },
      }];
    },
  });
}

export class GuestBookSystem {
  constructor(commandBus) {
    if (!commandBus || typeof commandBus.register !== "function") {
      throw new TypeError("GuestBookSystem에는 CommandBus가 필요합니다.");
    }
    this.commandBus = commandBus;
    this.commandBus.register(GUEST_BOOK_COMMAND.RECORD_DAY, createGuestBookRecordAtomicTransaction());
  }

  recordDay(input) {
    return this.commandBus.dispatch({
      commandId: input?.commandId,
      expectedRevision: input?.expectedRevision,
      generationId: input?.generationId,
      issuedAtSimulationMs: input?.issuedAtSimulationMs,
      type: GUEST_BOOK_COMMAND.RECORD_DAY,
      payload: input?.payload ?? {},
      readSet: [...GUEST_BOOK_READ_SET],
      writeSet: [...GUEST_BOOK_WRITE_SET],
    });
  }
}

export function registerGuestBookSystem(commandBus) {
  return new GuestBookSystem(commandBus);
}

/**
 * 손님 한 명에게 붙는 판매 효과. direct-service.js의 판매와 시뮬레이터가 같은 계산을 쓴다.
 * 반환: { salePriceBonusBp, reputationDelta } — 기본 판매 평판에 더할 값.
 */
export function guestKindSaleAdjustment({ plan, recipeId, cookJudgment }) {
  const kind = guestKindOfPlan(plan);
  const rules = guestKindRules(kind);
  const perfect = cookJudgment === COOK_JUDGMENT.SUCCESS;
  const favorite = kind === GUEST_KIND.REGULAR && plan?.favoriteRecipeId && plan.favoriteRecipeId === recipeId;
  return Object.freeze({
    kind,
    favorite: Boolean(favorite),
    salePriceBonusBp: rules.salePriceBonusBp + (perfect ? rules.perfectPriceBonusBp : 0),
    reputationDelta: (perfect ? rules.perfectReputationBonus : rules.normalCookReputationDelta) +
      (favorite ? rules.favoriteReputationBonus : 0),
  });
}
