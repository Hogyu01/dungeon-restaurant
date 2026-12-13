#!/usr/bin/env node
// 도전 단계: 규칙 누적, 복사본 적용(원본 불변), 단계 기록(한 판에 한 번, 열린 단계까지만).
import {
  applyChallengeToBalance,
  applyChallengeToIngredients,
  beginChallengeRun,
  CHALLENGE_STORAGE_KEY,
  challengeModifiers,
  challengeRules,
  challengeSaleAdjustment,
  challengeSaleRules,
  emptyChallengeProgress,
  isValidChallengeSaleRules,
  MAX_CHALLENGE_LEVEL,
  readChallengeProgress,
  recordChallengeResult,
  unlockedChallengeLevel,
  writeChallengeProgress,
} from "../js/domain/challenge.js";
import {
  CATCH_UP_RULES,
  catchUpForCampaign,
  catchUpForWalkouts,
  catchUpSalePriceBonusBp,
  countWalkoutsOnDay,
} from "../js/domain/catch-up.js";
import { saleRuleBreakdown } from "../js/domain/direct-service.js";
import { COOK_JUDGMENT } from "../js/domain/timing-cook.js";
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
  assert(top.startDebtDeltaG === 100 && top.startCashDeltaG === 0 && top.guildLevyFromPlate === 9 && top.guildLevyToPlate === null &&
    top.guildLevyBp === 6_500 && top.nonPerfectPriceDeltaBp === -2_700, `누적값이 ${JSON.stringify(top)}입니다.`);
  assert(challengeModifiers(1).guildLevyFromPlate === 9 && challengeModifiers(0).guildLevyFromPlate === null, "길드 몫 시작 접시가 다릅니다.");
  assert(challengeModifiers(1).guildLevyToPlate === 12 && challengeModifiers(4).guildLevyToPlate === 12 &&
    challengeModifiers(0).guildLevyToPlate === null, "길드 몫 끝 접시가 다릅니다(5단계에서만 끝이 없어져야 합니다).");
  assert(challengeModifiers(1).nonPerfectPriceDeltaBp === -600 && challengeModifiers(3).nonPerfectPriceDeltaBp === -2_300,
    "까다로운 손님 값이 누적되지 않았습니다.");
  assert(challengeRules(3).length === 3 && challengeRules(0).length === 0, "규칙 문구 개수가 다릅니다.");
  assert(challengeModifiers(99).startDebtDeltaG === top.startDebtDeltaG, "범위 밖 단계를 막지 않았습니다.");
});

check("copies-leave-canonical-data-alone", () => {
  const before = JSON.stringify(content.balance);
  const applied = applyChallengeToBalance(content.balance, MAX_CHALLENGE_LEVEL);
  assert(JSON.stringify(content.balance) === before, "원본 balance가 바뀌었습니다.");
  assert(applied.campaign.startDebtG === content.balance.campaign.startDebtG + 100, "시작 빚이 안 바뀌었습니다.");
  assert(applied.campaign.startCashG === content.balance.campaign.startCashG, "시작 현금이 바뀌었습니다.");
  assert(applied.economy.fixedCostGrowthG === content.balance.economy.fixedCostGrowthG, "고정비 증가가 바뀌었습니다.");
  assert(applied.challengeSale.guildLevyBp === 6_500 && applied.challengeSale.guildLevyToPlate === null &&
    applied.challengeSale.nonPerfectPriceDeltaBp === -2_700,
    `판매 규칙이 ${JSON.stringify(applied.challengeSale)}입니다.`);
  assert(applyChallengeToBalance(content.balance, 0).challengeSale.guildLevyFromPlate === null, "0단계에 길드 몫이 붙었습니다.");
  assert(applyChallengeToIngredients(content.ingredients, MAX_CHALLENGE_LEVEL) === content.ingredients, "재료값이 바뀌었습니다.");
  return `빚 ${applied.campaign.startDebtG}G, 현금 ${applied.campaign.startCashG}G`;
});

check("challenge-sale-rules", () => {
  const none = challengeSaleRules(0);
  assert(challengeSaleAdjustment(none, { saleIndexToday: 20, perfect: false }).totalBp === 0, "0단계에 판매 규칙이 붙었습니다.");
  const l1 = challengeSaleRules(1);
  assert(challengeSaleAdjustment(l1, { saleIndexToday: 7, perfect: true }).totalBp === 0, "8번째 접시에 길드 몫이 붙었습니다.");
  assert(challengeSaleAdjustment(l1, { saleIndexToday: 8, perfect: true }).levyBp === -6_000, "9번째 접시에 길드 몫이 없습니다.");
  assert(challengeSaleAdjustment(l1, { saleIndexToday: 11, perfect: true }).levyBp === -6_000, "12번째 접시에 길드 몫이 없습니다.");
  assert(challengeSaleAdjustment(l1, { saleIndexToday: 12, perfect: true }).levyBp === 0, "13번째 접시에도 길드 몫이 붙었습니다.");
  assert(challengeSaleAdjustment(l1, { saleIndexToday: 0, perfect: false }).pickyBp === -600, "1단계 까다로운 손님 값이 다릅니다.");
  assert(isValidChallengeSaleRules(l1) && !isValidChallengeSaleRules({ ...l1, guildLevyToPlate: 8 }),
    "길드 몫 끝 접시 검사가 다릅니다.");
  const top = challengeSaleRules(MAX_CHALLENGE_LEVEL);
  assert(challengeSaleAdjustment(top, { saleIndexToday: 0, perfect: true }).totalBp === 0, "완벽한 첫 접시가 깎였습니다.");
  assert(challengeSaleAdjustment(top, { saleIndexToday: 0, perfect: false }).pickyBp === -2_700, "까다로운 손님 값이 다릅니다.");
  // 5단계(욕심 많은 길드)는 끝 접시가 없어 그날 끝까지 뗀다.
  assert(challengeSaleAdjustment(top, { saleIndexToday: 20, perfect: true }).levyBp === -6_500, "5단계 길드 몫이 끝까지 붙지 않습니다.");
  return `L1 levy ${l1.guildLevyBp / 100}% on plates ${l1.guildLevyFromPlate}-${l1.guildLevyToPlate}, L5 from plate ${top.guildLevyFromPlate} on, picky ${top.nonPerfectPriceDeltaBp / 100}%`;
});

check("catch-up-helps-after-walkouts-on-calm-days", () => {
  const timeout = (day, index) => ({ causeId: `timeout:order.${day}.${index}`, day, requestedDelta: -1, appliedDelta: -1,
    previousReputation: 40, reputation: 39 });
  const sale = (day, index) => ({ causeId: `sale.cause.${day}.${index}`, day, requestedDelta: 1, appliedDelta: 1,
    previousReputation: 39, reputation: 40 });
  const campaign = (day, history) => ({ day, reputationHistory: history });
  const history = [timeout(3, 0), timeout(3, 1), timeout(3, 2), sale(3, 0), timeout(2, 0)];
  assert(countWalkoutsOnDay(campaign(4, history), 3) === 3, "어제 떠난 손님 수를 잘못 셌습니다.");
  const pick = (day, type) => ({ roguelite: { routePicks: [{ day, nodeId: `d${day}s0`, type }] } });
  const calm = catchUpForCampaign(campaign(4, history), pick(4, "service"));
  assert(calm.patienceBonusMs === 3 * CATCH_UP_RULES.patiencePerWalkoutMs && calm.priceBonusBp === CATCH_UP_RULES.priceHelpBp,
    `조용한 날 도움이 ${JSON.stringify(calm)}입니다.`);
  assert(catchUpSalePriceBonusBp(calm, 7) === CATCH_UP_RULES.priceHelpBp && catchUpSalePriceBonusBp(calm, 8) === 0,
    "값 도움이 첫 8접시에만 붙지 않습니다.");
  const busy = catchUpForCampaign(campaign(4, history), pick(4, "festival"));
  assert(!busy.active && busy.waiting && busy.patienceBonusMs === 0 && busy.priceBonusBp === 0, "북새통인 날에도 도움이 붙었습니다.");
  const one = catchUpForCampaign(campaign(3, history), pick(3, "rest"));
  assert(one.patienceBonusMs === CATCH_UP_RULES.patiencePerWalkoutMs && one.priceBonusBp === 0, "한 명만 떠났는데 값 도움이 붙었습니다.");
  assert(!catchUpForCampaign(campaign(1, history)).active, "1일차에 도움이 붙었습니다.");
  assert(catchUpForWalkouts(99).patienceBonusMs === CATCH_UP_RULES.maxPatienceBonusMs, "인내심 도움 상한이 없습니다.");
  assert(catchUpForCampaign(campaign(4, history), {}).active, "지도 기록이 없는 예전 저장을 조용한 날로 보지 않았습니다.");
  // 직판 시스템이 쓰는 합계: 동네 인심 +30%와 도전 규칙(2단계 까다로운 손님 -18%)이 함께 더해진다.
  const breakdown = saleRuleBreakdown({ campaign: campaign(4, history), extensions: pick(4, "market"), saleIndexToday: 0,
    cookJudgment: COOK_JUDGMENT.NORMAL, challengeSale: challengeSaleRules(2) });
  assert(breakdown.catchUpBp === 3_000 && breakdown.pickyBp === -1_800 && breakdown.totalBp === 1_200,
    `판매 합계가 ${JSON.stringify(breakdown)}입니다.`);
  return `walkouts 3 → +${calm.patienceBonusMs / 1000}s, first ${calm.plateLimit} plates +${calm.priceBonusBp / 100}%`;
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
  const note = challengeResultNote(victory, { level: 0, nextLevel: 1, nextRule: "시작 빚 +400G", newlyUnlocked: 1 });
  assert(note?.includes("새 단계가 열렸어요") && note.includes("시작 빚 +400G"), `안내가 "${note}"입니다.`);
  assert(challengeResultNote(loss, { level: 0, nextLevel: null }) === null, "지고도 안내가 나옵니다.");
  assert(challengeResultNote(victory, { level: MAX_CHALLENGE_LEVEL, nextLevel: null })?.includes("마지막"), "마지막 단계 안내가 없습니다.");
  return note;
});

const passed = results.filter(Boolean).length;
console.log(`Challenge validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
