/**
 * 도전 단계 — 14일을 이긴 뒤 다시 할 이유를 만든다. 단계를 깰 때마다 다음 단계가 열리고,
 * 단계마다 규칙이 하나씩 더 붙는다(앞 단계 규칙은 그대로 유지). 숫자는 tools/balance-ladder로
 * 맞췄다(시드 48개와 96개, docs/roguelite-plan.md 14절).
 *
 * 처음 하는 사람(casual)·익숙한 사람(steady)·잘하는 사람(expert)을 같은 단계에서 다르게 조이려고
 * 규칙마다 누구를 더 깎는지가 다르다.
 *   - 길드 몫(하루 9~12번째 접시 값 -60%, 2단계부터 -65%): 많이 파는 steady·expert를 깎고, 하루 8접시 안팎인 casual은 거의 안 깎는다.
 *     12번째 접시까지만 떼어 가서 손이 빠른 expert가 steady보다 많이 물지 않는다(끝이 없을 땐 13번째 접시부터도
 *     떼어 가서 expert가 steady보다 더 잃었고, 1~3단계 expert 승률이 80%대로 내려갔다). 5단계에서 그 끝을 없애
 *     (욕심 많은 길드) 마지막 단계만 expert를 steady보다 세게 누른다.
 *   - 까다로운 손님(완벽하지 않은 요리 값 -N%): 완벽 조리가 드문 casual·steady를 깎고 expert는 덜 깎는다.
 *   - 빚: 모두 같은 금액.
 * 여기에 모든 단계에 붙는 동네 인심(catch-up.js, 어제 손님을 놓쳤으면 오늘 도움)이 casual을 받친다.
 * 재료값처럼 판 크기에 비례하는 규칙은 잘하는 사람을 가장 크게 깎아서 뺐다(예전 3단계 재료값 8%).
 * 인내심을 줄이는 규칙은 승률이 거의 안 바뀌어서(손이 익으면 대기열이 짧다) 쓰지 않는다.
 *
 * data/balance.json은 스키마가 값을 고정하므로 건드리지 않고, 새 게임을 만들 때 복사본에만 적용한다.
 * 판매 규칙(길드 몫, 까다로운 손님)은 balance 복사본의 challengeSale로 직판 시스템 설정에 들어간다.
 */
export const CHALLENGE_LEVELS = Object.freeze([
  Object.freeze({ level: 0, rule: null, changes: Object.freeze({}) }),
  Object.freeze({
    level: 1,
    rule: "9~12번째 접시는 길드 몫 60% · 완벽하지 않은 요리 값 -6%",
    changes: Object.freeze({ guildLevyFromPlate: 9, guildLevyToPlate: 12, guildLevyBp: 6_000, nonPerfectPriceDeltaBp: -600 }),
  }),
  Object.freeze({
    level: 2,
    rule: "까다로운 손님: 완벽하지 않은 요리 값 -18% · 길드 몫 65%",
    changes: Object.freeze({ nonPerfectPriceDeltaBp: -1_200, guildLevyBp: 500 }),
  }),
  Object.freeze({ level: 3, rule: "더 까다로운 손님: 완벽하지 않은 요리 값 -23%", changes: Object.freeze({ nonPerfectPriceDeltaBp: -500 }) }),
  Object.freeze({ level: 4, rule: "깐깐한 손님: 완벽하지 않은 요리 값 -27%", changes: Object.freeze({ nonPerfectPriceDeltaBp: -400 }) }),
  Object.freeze({
    level: 5,
    rule: "욕심 많은 길드: 13번째 접시부터도 길드 몫 · 시작 빚 +100G",
    changes: Object.freeze({ guildLevyToPlate: null, startDebtDeltaG: 100 }),
  }),
]);

export const MAX_CHALLENGE_LEVEL = CHALLENGE_LEVELS.length - 1;

export function normalizeChallengeLevel(value) {
  const level = Number.parseInt(value, 10);
  if (!Number.isFinite(level) || level < 0) return 0;
  return Math.min(level, MAX_CHALLENGE_LEVEL);
}

// 더하지 않고 마지막 값을 쓰는 항목(몇 번째 접시부터·까지인가).
const REPLACED_MODIFIERS = new Set(["guildLevyFromPlate", "guildLevyToPlate"]);

/** 0단계부터 level까지 붙은 규칙을 모두 더한다. */
export function challengeModifiers(level) {
  const total = {
    startDebtDeltaG: 0, startCashDeltaG: 0, patienceDeltaMs: 0, fixedCostGrowthDeltaG: 0, ingredientPriceDeltaBp: 0,
    guildLevyFromPlate: null, guildLevyToPlate: null, guildLevyBp: 0, nonPerfectPriceDeltaBp: 0,
  };
  for (const entry of CHALLENGE_LEVELS.slice(0, normalizeChallengeLevel(level) + 1)) {
    for (const [key, delta] of Object.entries(entry.changes)) {
      total[key] = REPLACED_MODIFIERS.has(key) ? delta : total[key] + delta;
    }
  }
  return Object.freeze(total);
}

/** 판매 규칙만 뽑은 모양. 직판 시스템 설정(challengeSale)과 시뮬레이션이 같이 쓴다. */
export function challengeSaleRules(level) {
  const modifiers = challengeModifiers(level);
  return Object.freeze({
    guildLevyFromPlate: modifiers.guildLevyFromPlate,
    guildLevyToPlate: modifiers.guildLevyToPlate,
    guildLevyBp: modifiers.guildLevyBp,
    nonPerfectPriceDeltaBp: modifiers.nonPerfectPriceDeltaBp,
  });
}

export const NO_CHALLENGE_SALE_RULES = challengeSaleRules(0);

/**
 * 이번 접시에 붙는 도전 판매 규칙(만분율, 0 이하).
 * saleIndexToday는 오늘 이미 판 접시 수(0부터), perfect는 완벽 조리(SUCCESS)인지.
 * 길드 몫은 guildLevyFromPlate번째부터 guildLevyToPlate번째 접시까지(끝이 null이면 그날 끝까지) 붙는다.
 */
export function challengeSaleAdjustment(rules, { saleIndexToday, perfect }) {
  const plate = Number.isSafeInteger(saleIndexToday) ? saleIndexToday + 1 : null;
  const levyBp = rules?.guildLevyFromPlate && plate !== null && plate >= rules.guildLevyFromPlate &&
    (rules.guildLevyToPlate == null || plate <= rules.guildLevyToPlate) ? -(rules.guildLevyBp ?? 0) : 0;
  const pickyBp = perfect ? 0 : (rules?.nonPerfectPriceDeltaBp ?? 0);
  return Object.freeze({ levyBp, pickyBp, totalBp: levyBp + pickyBp });
}

export function isValidChallengeSaleRules(rules) {
  return rules !== null && typeof rules === "object" &&
    (rules.guildLevyFromPlate === null || (Number.isSafeInteger(rules.guildLevyFromPlate) && rules.guildLevyFromPlate >= 1)) &&
    (rules.guildLevyToPlate == null || (Number.isSafeInteger(rules.guildLevyToPlate) &&
      rules.guildLevyFromPlate !== null && rules.guildLevyToPlate >= rules.guildLevyFromPlate)) &&
    Number.isSafeInteger(rules.guildLevyBp) && rules.guildLevyBp >= 0 && rules.guildLevyBp <= 9_000 &&
    Number.isSafeInteger(rules.nonPerfectPriceDeltaBp) && rules.nonPerfectPriceDeltaBp <= 0 && rules.nonPerfectPriceDeltaBp >= -9_000;
}

export function challengeRules(level) {
  return CHALLENGE_LEVELS.slice(1, normalizeChallengeLevel(level) + 1).map((entry) => entry.rule);
}

/** balance 문서의 복사본에 단계를 적용한다. 원본은 바꾸지 않는다. */
export function applyChallengeToBalance(balance, level) {
  const modifiers = challengeModifiers(level);
  const service = balance.service;
  return Object.freeze({
    ...balance,
    campaign: Object.freeze({
      ...balance.campaign,
      startDebtG: balance.campaign.startDebtG + modifiers.startDebtDeltaG,
      startCashG: Math.max(0, balance.campaign.startCashG + modifiers.startCashDeltaG),
    }),
    economy: Object.freeze({
      ...balance.economy,
      fixedCostGrowthG: balance.economy.fixedCostGrowthG + modifiers.fixedCostGrowthDeltaG,
    }),
    service: Object.freeze({
      ...service,
      basePatienceMs: Math.max(service.minimumPatienceMs, service.basePatienceMs + modifiers.patienceDeltaMs),
    }),
    challengeSale: challengeSaleRules(level),
  });
}

/** 재료 하나의 기본값에 단계 가격(만분율)을 붙인다. 재료마다 반올림하므로 싼 재료는 안 오를 수도 있다. */
export function adjustIngredientPriceG(basePriceG, ingredientPriceDeltaBp) {
  if (ingredientPriceDeltaBp === 0) return basePriceG;
  return Math.max(1, Math.round((basePriceG * (10_000 + ingredientPriceDeltaBp)) / 10_000));
}

/** 재료 카탈로그 복사본의 기본값에 단계 가격을 적용한다. 시장·의뢰·원가 표시가 모두 이 값을 쓴다. */
export function applyChallengeToIngredients(ingredients, level) {
  const { ingredientPriceDeltaBp } = challengeModifiers(level);
  if (ingredientPriceDeltaBp === 0) return ingredients;
  return Object.freeze(ingredients.map((ingredient) => Object.freeze({
    ...ingredient,
    basePriceG: adjustIngredientPriceG(ingredient.basePriceG, ingredientPriceDeltaBp),
  })));
}

/** 밸런스 시뮬레이션이 받는 overrides 모양으로 바꾼다. */
export function challengeSimOverrides(balance, level) {
  const applied = applyChallengeToBalance(balance, level);
  return Object.freeze({
    startDebtG: applied.campaign.startDebtG,
    startCashG: applied.campaign.startCashG,
    fixedCostGrowthG: applied.economy.fixedCostGrowthG,
    basePatienceMs: applied.service.basePatienceMs,
    ingredientPriceDeltaBp: challengeModifiers(level).ingredientPriceDeltaBp,
    challengeSale: applied.challengeSale,
  });
}

// --- 단계 기록 ---------------------------------------------------------------
// 세이브는 한 판을 담고 새 게임 때 지워진다. 단계 기록은 판을 넘어 남아야 해서 따로 둔다.
export const CHALLENGE_STORAGE_KEY = "dungeon-restaurant.challenge.v1";

/** 저장 슬롯마다 따로 기록한다. 1번 슬롯은 슬롯이 생기기 전 키를 그대로 쓴다. */
export function challengeStorageKey(slot = 1) {
  return slot === 1 ? CHALLENGE_STORAGE_KEY : `dungeon-restaurant.slot${slot}.challenge.v1`;
}

export function emptyChallengeProgress() {
  return { activeLevel: 0, highestCleared: -1, runCounter: 0, activeRunId: 0, recordedRunId: null, best: {} };
}

export function readChallengeProgress(storage, key = CHALLENGE_STORAGE_KEY) {
  const fallback = emptyChallengeProgress();
  if (!storage) return fallback;
  try {
    const raw = JSON.parse(storage.getItem(key) ?? "null");
    if (!raw || typeof raw !== "object") return fallback;
    const highestCleared = Number.isInteger(raw.highestCleared)
      ? Math.max(-1, Math.min(raw.highestCleared, MAX_CHALLENGE_LEVEL)) : -1;
    return {
      activeLevel: Math.min(normalizeChallengeLevel(raw.activeLevel), unlockedChallengeLevel({ highestCleared })),
      highestCleared,
      runCounter: Number.isInteger(raw.runCounter) && raw.runCounter >= 0 ? raw.runCounter : 0,
      activeRunId: Number.isInteger(raw.activeRunId) ? raw.activeRunId : 0,
      recordedRunId: Number.isInteger(raw.recordedRunId) ? raw.recordedRunId : null,
      best: raw.best && typeof raw.best === "object" ? raw.best : {},
    };
  } catch {
    return fallback;
  }
}

export function writeChallengeProgress(storage, progress, key = CHALLENGE_STORAGE_KEY) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}

/** 고를 수 있는 가장 높은 단계: 깬 단계의 다음 단계까지. */
export function unlockedChallengeLevel(progress) {
  return Math.min(MAX_CHALLENGE_LEVEL, progress.highestCleared + 1);
}

/** 새 판을 시작한다. 고를 수 없는 단계를 달라고 하면 열린 단계까지만 준다. */
export function beginChallengeRun(progress, requestedLevel) {
  const level = Math.min(normalizeChallengeLevel(requestedLevel), unlockedChallengeLevel(progress));
  const runCounter = progress.runCounter + 1;
  return { ...progress, activeLevel: level, runCounter, activeRunId: runCounter };
}

/**
 * 판이 끝났을 때 한 번만 기록한다. 같은 판을 다시 열어도(결과 보기) 두 번 세지 않는다.
 * 돌려주는 unlockedLevel은 이번 승리로 새로 열린 단계(없으면 null).
 */
export function recordChallengeResult(progress, terminalResult) {
  if (!terminalResult || progress.recordedRunId === progress.activeRunId) {
    return { progress, recorded: false, unlockedLevel: null };
  }
  const level = progress.activeLevel;
  const won = terminalResult.type === "VICTORY";
  const previous = progress.best[level] ?? { clears: 0, attempts: 0, bestCashG: null };
  const best = {
    ...progress.best,
    [level]: {
      clears: previous.clears + (won ? 1 : 0),
      attempts: previous.attempts + 1,
      bestCashG: won ? Math.max(previous.bestCashG ?? terminalResult.cashG, terminalResult.cashG) : previous.bestCashG,
    },
  };
  const highestCleared = won ? Math.max(progress.highestCleared, level) : progress.highestCleared;
  const unlockedLevel = won && level === progress.highestCleared + 1 && level < MAX_CHALLENGE_LEVEL ? level + 1 : null;
  return {
    progress: { ...progress, best, highestCleared, recordedRunId: progress.activeRunId },
    recorded: true,
    unlockedLevel,
  };
}
