#!/usr/bin/env node
// 도전 단계: 규칙 누적, 복사본 적용(원본 불변), 단계 기록(한 판에 한 번, 열린 단계까지만).
import {
  applyChallengeToBalance,
  applyChallengeToIngredients,
  beginChallengeRun,
  CHALLENGE_STORAGE_KEY,
  challengeModifiers,
  challengeRules,
  emptyChallengeProgress,
  MAX_CHALLENGE_LEVEL,
  readChallengeProgress,
  recordChallengeResult,
  unlockedChallengeLevel,
  writeChallengeProgress,
} from "../js/domain/challenge.js";
import { InMemoryStorage } from "../js/infrastructure/storage-adapter.js";
import { loadContent } from "./balance-sim.mjs";
import { challengeResultNote } from "../js/ui/management-ui.js";

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push(true);
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const content = await loadContent();
const victory = { type: "VICTORY", cashG: 420, debtG: 0 };
const loss = { type: "GOAL_NOT_MET", cashG: 80, debtG: 600 };

check("modifiers-accumulate", () => {
  assert(challengeModifiers(0).startDebtDeltaG === 0, "0단계에 규칙이 붙었습니다.");
  const top = challengeModifiers(MAX_CHALLENGE_LEVEL);
  assert(top.startDebtDeltaG === 1_100 && top.ingredientPriceDeltaBp === 1_500 &&
    top.fixedCostGrowthDeltaG === 4 && top.startCashDeltaG === -150, `누적값이 ${JSON.stringify(top)}입니다.`);
  assert(challengeRules(3).length === 3 && challengeRules(0).length === 0, "규칙 문구 개수가 다릅니다.");
  assert(challengeModifiers(99).startDebtDeltaG === top.startDebtDeltaG, "범위 밖 단계를 막지 않았습니다.");
});

check("copies-leave-canonical-data-alone", () => {
  const before = JSON.stringify(content.balance);
  const applied = applyChallengeToBalance(content.balance, MAX_CHALLENGE_LEVEL);
  assert(JSON.stringify(content.balance) === before, "원본 balance가 바뀌었습니다.");
  assert(applied.campaign.startDebtG === content.balance.campaign.startDebtG + 1_100, "시작 빚이 안 바뀌었습니다.");
  assert(applied.campaign.startCashG === content.balance.campaign.startCashG - 150, "시작 현금이 안 바뀌었습니다.");
  assert(applied.economy.fixedCostGrowthG === content.balance.economy.fixedCostGrowthG + 4, "고정비 증가가 안 바뀌었습니다.");
  assert(applyChallengeToIngredients(content.ingredients, 1) === content.ingredients, "1단계에서 재료값이 바뀌었습니다.");
  const pricey = applyChallengeToIngredients(content.ingredients, 2);
  for (const [index, ingredient] of content.ingredients.entries()) {
    assert(pricey[index].basePriceG === Math.max(1, Math.round(ingredient.basePriceG * 1.15)),
      `${ingredient.ingredientId} 가격이 ${pricey[index].basePriceG}G입니다.`);
  }
  return `빚 ${applied.campaign.startDebtG}G, 현금 ${applied.campaign.startCashG}G`;
});

check("only-next-level-unlocks", () => {
  let progress = emptyChallengeProgress();
  assert(unlockedChallengeLevel(progress) === 0, "처음부터 단계가 열려 있습니다.");
  progress = beginChallengeRun(progress, 3);
  assert(progress.activeLevel === 0, "안 열린 3단계로 시작했습니다.");
  const lost = recordChallengeResult(progress, loss);
  assert(lost.recorded && lost.unlockedLevel === null && lost.progress.highestCleared === -1, "지고도 단계가 열렸습니다.");
  progress = beginChallengeRun(lost.progress, 0);
  const won = recordChallengeResult(progress, victory);
  assert(won.unlockedLevel === 1 && won.progress.highestCleared === 0, "이겼는데 1단계가 안 열렸습니다.");
  assert(won.progress.best[0].attempts === 2 && won.progress.best[0].clears === 1, "시도/클리어 수가 다릅니다.");
  const again = recordChallengeResult(won.progress, victory);
  assert(!again.recorded, "같은 판을 두 번 기록했습니다.");
  progress = beginChallengeRun(won.progress, 5);
  assert(progress.activeLevel === 1, `열린 단계보다 높은 ${progress.activeLevel}단계로 시작했습니다.`);
});

check("replaying-cleared-level-unlocks-nothing-new", () => {
  let progress = { ...emptyChallengeProgress(), highestCleared: 2 };
  progress = beginChallengeRun(progress, 1);
  const won = recordChallengeResult(progress, victory);
  assert(won.unlockedLevel === null && won.progress.highestCleared === 2, "이미 깬 단계로 새 단계가 열렸습니다.");
  let top = beginChallengeRun({ ...emptyChallengeProgress(), highestCleared: MAX_CHALLENGE_LEVEL - 1 }, MAX_CHALLENGE_LEVEL);
  const topWin = recordChallengeResult(top, victory);
  assert(topWin.unlockedLevel === null && topWin.progress.highestCleared === MAX_CHALLENGE_LEVEL, "마지막 단계 처리 오류");
});

check("progress-survives-storage-and-bad-data", () => {
  const storage = new InMemoryStorage();
  assert(readChallengeProgress(storage).highestCleared === -1, "빈 저장소 기본값이 다릅니다.");
  const progress = beginChallengeRun({ ...emptyChallengeProgress(), highestCleared: 1 }, 2);
  assert(writeChallengeProgress(storage, progress), "저장 실패");
  const read = readChallengeProgress(storage);
  assert(read.activeLevel === 2 && read.highestCleared === 1 && read.activeRunId === progress.activeRunId, "읽은 값이 다릅니다.");
  storage.setItem(CHALLENGE_STORAGE_KEY, "{broken");
  assert(readChallengeProgress(storage).highestCleared === -1, "깨진 기록을 그대로 썼습니다.");
  storage.setItem(CHALLENGE_STORAGE_KEY, JSON.stringify({ activeLevel: 5, highestCleared: 0 }));
  assert(readChallengeProgress(storage).activeLevel === 1, "손댄 기록으로 안 열린 단계를 열었습니다.");
  assert(readChallengeProgress(null).highestCleared === -1, "저장소가 없을 때 기본값이 아닙니다.");
});

check("result-note-names-next-rule", () => {
  const note = challengeResultNote(victory, { level: 0, nextLevel: 1, nextRule: "시작 빚 +500G", newlyUnlocked: 1 });
  assert(note?.includes("새 단계가 열렸어요") && note.includes("시작 빚 +500G"), `안내가 "${note}"입니다.`);
  assert(challengeResultNote(loss, { level: 0, nextLevel: null }) === null, "지고도 안내가 나옵니다.");
  assert(challengeResultNote(victory, { level: MAX_CHALLENGE_LEVEL, nextLevel: null })?.includes("마지막"), "마지막 단계 안내가 없습니다.");
  return note;
});

const passed = results.filter(Boolean).length;
console.log(`Challenge validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
