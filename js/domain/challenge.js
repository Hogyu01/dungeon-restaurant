/**
 * 도전 단계 — 14일을 이긴 뒤 다시 할 이유를 만든다. 단계를 깰 때마다 다음 단계가 열리고,
 * 단계마다 규칙이 하나씩 더 붙는다(앞 단계 규칙은 그대로 유지). 숫자는 tools/balance-ladder로
 * 맞췄다(시드 24개로 확인). 익숙한 사람(steady)의 여유가 처음 하는 사람(casual)보다 1500G쯤 커서, 한 단계로
 * 둘을 같이 맞출 규칙은 없다(빚·재료값·고정비·손님 수·인내심·영업 시간·매출 수수료·반복 판매값을 시험했다.
 * 판 크기에 비례하는 규칙도 steady를 casual보다 1.5~3배만 더 깎는데, 필요한 건 4배쯤이다).
 * 그래서 1단계는 작게(시작 빚 +400G) 두어 casual이 30%쯤 깨게 하고(0단계 70% → 0%로 떨어지던 절벽을 없앤다),
 * steady는 2단계(빚 1300G 더)에서 크게 한 번 조인다. 1단계는 steady가 아직 거의 다 이긴다.
 * 그 뒤는 작게 쌓는다: steady는 2단계 70% 안팎에서 5단계 25% 안팎으로, 잘하는 사람은 5단계도 75% 안팎 깬다.
 * 재료값은 재료마다 반올림해서 오른다(8%면 싼 재료는 그대로인 것도 있다).
 * 뒤 단계는 고정 금액 규칙(빚·현금·고정비)으로 둔다. 재료값처럼 판 크기에 비례하는 규칙은 많이 파는
 * 잘하는 사람을 더 깎아서 5단계를 잘하는 사람도 못 깨게 만든다.
 * 인내심을 줄이는 규칙은 시뮬레이션에서 승률이 거의 안 바뀌어서(손이 익으면 대기열이 짧다) 뺐다.
 *
 * data/balance.json은 스키마가 값을 고정하므로 건드리지 않고, 새 게임을 만들 때 복사본에만 적용한다.
 */
export const CHALLENGE_LEVELS = Object.freeze([
  Object.freeze({ level: 0, rule: null, changes: Object.freeze({}) }),
  Object.freeze({ level: 1, rule: "시작 빚 +400G", changes: Object.freeze({ startDebtDeltaG: 400 }) }),
  Object.freeze({ level: 2, rule: "시작 빚 1300G 더", changes: Object.freeze({ startDebtDeltaG: 1_300 }) }),
  Object.freeze({ level: 3, rule: "재료값 8% 비싸짐", changes: Object.freeze({ ingredientPriceDeltaBp: 800 }) }),
  Object.freeze({ level: 4, rule: "고정비가 하루에 2G 더 오름", changes: Object.freeze({ fixedCostGrowthDeltaG: 2 }) }),
  Object.freeze({ level: 5, rule: "시작 현금 -200G", changes: Object.freeze({ startCashDeltaG: -200 }) }),
]);

export const MAX_CHALLENGE_LEVEL = CHALLENGE_LEVELS.length - 1;

export function normalizeChallengeLevel(value) {
  const level = Number.parseInt(value, 10);
  if (!Number.isFinite(level) || level < 0) return 0;
  return Math.min(level, MAX_CHALLENGE_LEVEL);
}

/** 0단계부터 level까지 붙은 규칙을 모두 더한다. */
export function challengeModifiers(level) {
  const total = { startDebtDeltaG: 0, startCashDeltaG: 0, patienceDeltaMs: 0, fixedCostGrowthDeltaG: 0, ingredientPriceDeltaBp: 0 };
  for (const entry of CHALLENGE_LEVELS.slice(0, normalizeChallengeLevel(level) + 1)) {
    for (const [key, delta] of Object.entries(entry.changes)) total[key] += delta;
  }
  return Object.freeze(total);
}

/** 지금 단계에서 적용 중인 규칙 문구 목록(0단계는 빈 배열). */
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
