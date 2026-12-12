#!/usr/bin/env node
// 밸런스 규칙 검증. 순수 규칙 함수를 확인하고, 시뮬레이터로 지배 전략과 승리 시점을 본다.
// 숫자를 바꿨다가 "한 요리만 팔면 이긴다"로 돌아가면 여기서 걸린다.
import { calculateSalePriceG, DIRECT_SERVICE_DEFAULTS } from "../js/domain/direct-service.js";
import { calculateDailyFixedCostG } from "../js/domain/day-initialization.js";
import { SERVICE_RUSH } from "../js/domain/demand.js";
import { loadContent, runMatrix } from "./balance-sim.mjs";
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const content = await loadContent();

check("repeat-sale-price-drops-after-variety-limit", () => {
  const limit = DIRECT_SERVICE_DEFAULTS.varietyReputationSalesPerRecipe;
  for (let prior = 0; prior < limit; prior += 1) {
    assert(calculateSalePriceG({ menuPriceG: 70, priorSameRecipeSalesToday: prior }) === 70,
      `${prior + 1}번째 판매는 제값이어야 합니다.`);
  }
  const reduced = calculateSalePriceG({ menuPriceG: 70, priorSameRecipeSalesToday: limit });
  assert(reduced === Math.floor((70 * DIRECT_SERVICE_DEFAULTS.repeatSalePriceBp) / 10_000),
    `한도 뒤 판매 값이 ${reduced}G입니다.`);
  assert(reduced < 70, "한도 뒤 판매가 깎이지 않았습니다.");
  return `4번째부터 70G → ${reduced}G`;
});

check("variety-card-extends-full-price", () => {
  const limit = DIRECT_SERVICE_DEFAULTS.varietyReputationSalesPerRecipe;
  const price = calculateSalePriceG({
    menuPriceG: 70,
    priorSameRecipeSalesToday: limit,
    upgradeEffects: { varietyLimitBonus: 1 },
  });
  assert(price === 70, "단골 메뉴 카드가 제값 한도를 늘리지 않았습니다.");
});

check("daily-fixed-cost-grows", () => {
  const economy = content.balance.economy;
  const day1 = calculateDailyFixedCostG(economy, 1);
  const day14 = calculateDailyFixedCostG(economy, 14);
  assert(day1 === economy.fixedCostG, "1일차 고정비가 기본값이 아닙니다.");
  assert(day14 === economy.fixedCostG + economy.fixedCostGrowthG * 13, "14일차 고정비 계산이 다릅니다.");
  assert(day14 > day1, "고정비가 오르지 않습니다.");
  return `1일차 ${day1}G, 14일차 ${day14}G`;
});

check("quality-grade-adds-price", () => {
  const common = calculateSalePriceG({ menuPriceG: 50, priorSameRecipeSalesToday: 0, dishQuality: 40 });
  const fine = calculateSalePriceG({ menuPriceG: 50, priorSameRecipeSalesToday: 0, dishQuality: 60 });
  const rare = calculateSalePriceG({ menuPriceG: 50, priorSameRecipeSalesToday: 0, dishQuality: 85 });
  assert(common === 50 && fine === 55 && rare === 60, `등급별 값이 ${common}/${fine}/${rare}G입니다.`);
  const rareRepeat = calculateSalePriceG({ menuPriceG: 50, priorSameRecipeSalesToday: 3, dishQuality: 85 });
  assert(rareRepeat === 36, `희귀 요리 반복 판매 값이 ${rareRepeat}G입니다.`);
  return `일반 50G, 고급 55G, 희귀 60G`;
});

const rows = runMatrix(content, { seeds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] });
const byKey = new Map();
for (const row of rows) {
  const key = `${row.skill}:${row.menuStrategy}`;
  const list = byKey.get(key) ?? [];
  list.push(row);
  byKey.set(key, list);
}
function summary(skill, menu) {
  const list = byKey.get(`${skill}:${menu}`);
  const avg = (values) => {
    const present = values.filter((value) => value !== null);
    return present.length === 0 ? null : present.reduce((a, b) => a + b, 0) / present.length;
  };
  return {
    winRate: avg(list.map((row) => row.winRate)),
    debtClearedDay: avg(list.map((row) => row.debtClearedDay)),
    finalCashG: avg(list.map((row) => row.finalCashG)),
  };
}

check("no-single-dish-dominance", () => {
  for (const skill of ["casual", "steady", "expert"]) {
    const single = summary(skill, "single");
    const topTwo = summary(skill, "topTwo");
    assert(single.finalCashG < topTwo.finalCashG,
      `${skill}: 한 요리만 파는 쪽(${Math.round(single.finalCashG)}G)이 두 요리(${Math.round(topTwo.finalCashG)}G)보다 돈을 더 법니다.`);
    assert(single.winRate <= topTwo.winRate, `${skill}: 한 요리만 파는 쪽 승률이 더 높습니다.`);
  }
});

check("steady-player-wins-late", () => {
  const steady = summary("steady", "topTwo");
  assert(steady.winRate >= 0.8, `익숙한 플레이어 승률이 ${steady.winRate}입니다.`);
  assert(steady.debtClearedDay >= 9, `빚을 ${steady.debtClearedDay.toFixed(1)}일차에 다 갚아 뒤쪽 날이 비어 있습니다.`);
  return `승률 ${Math.round(steady.winRate * 100)}%, 빚 청산 ${steady.debtClearedDay.toFixed(1)}일차`;
});

check("casual-player-can-win-but-not-always", () => {
  const strategies = ["single", "rotate", "topTwo"].map((menu) => summary("casual", menu));
  const best = Math.max(...strategies.map((entry) => entry.winRate));
  const worst = Math.min(...strategies.map((entry) => entry.winRate));
  assert(best >= 0.5, `처음 하는 사람이 가장 좋은 전략으로도 ${Math.round(best * 100)}%만 이깁니다.`);
  assert(worst < 1, "처음 하는 사람이 어떤 전략으로도 다 이깁니다.");
  return `최고 ${Math.round(best * 100)}%, 최저 ${Math.round(worst * 100)}%`;
});

check("rush-pressures-slow-hands-more", () => {
  // 러시를 꺼서(40~70% 구간에 손님 30% = 고르게) 비교한다. 러시는 손이 느릴수록 손해가 커야 한다.
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const flat = runMatrix(content, { seeds, overrides: { rush: { ...SERVICE_RUSH, guestShareBp: 3_000 } } });
  const cashOf = (list, skill) => {
    const picked = list.filter((row) => row.skill === skill && row.menuStrategy === "topTwo");
    return picked.reduce((sum, row) => sum + row.finalCashG, 0) / picked.length;
  };
  const lossCasual = cashOf(flat, "casual") - cashOf(rows, "casual");
  const lossExpert = cashOf(flat, "expert") - cashOf(rows, "expert");
  assert(lossCasual > 0, "러시가 처음 하는 사람에게 아무 부담이 없습니다.");
  assert(lossCasual > lossExpert, `러시 손해가 잘하는 사람(${Math.round(lossExpert)}G)이 더 큽니다.`);
  const signed = (loss) => `${loss > 0 ? "-" : "+"}${Math.abs(Math.round(loss))}G`;
  return `러시 때문에 처음 하는 사람 ${signed(lossCasual)}, 잘하는 사람 ${signed(lossExpert)}`;
});

check("challenge-ladder-gets-harder-and-top-is-expert-only", () => {
  // 단계마다 가장 좋은 전략의 승률. 오를수록 내려가야 하고, 마지막 단계는 잘하는 사람만 깨야 한다.
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const best = [];
  for (let level = 0; level <= MAX_CHALLENGE_LEVEL; level += 1) {
    const ladderRows = runMatrix(content, { seeds, overrides: challengeSimOverrides(content.balance, level) });
    const top = (skill) => Math.max(...ladderRows.filter((row) => row.skill === skill).map((row) => row.winRate));
    best.push({ casual: top("casual"), steady: top("steady"), expert: top("expert") });
  }
  for (let level = 1; level <= MAX_CHALLENGE_LEVEL; level += 1) {
    for (const skill of ["casual", "steady", "expert"]) {
      assert(best[level][skill] <= best[level - 1][skill] + 1e-9,
        `${level}단계 ${skill} 승률(${best[level][skill]})이 앞 단계보다 높습니다.`);
    }
  }
  const top = best[MAX_CHALLENGE_LEVEL];
  assert(top.casual === 0 && top.steady <= 0.25, `마지막 단계를 익숙한 사람이 ${Math.round(top.steady * 100)}% 깹니다.`);
  assert(top.expert >= 0.5, `마지막 단계를 잘하는 사람도 ${Math.round(top.expert * 100)}%만 깹니다.`);
  // 1단계 하한 0.6은 그대로 둔다. 1단계를 작게 바꿔(빚 +400G) 지금은 steady가 1단계를 다 이기고 2단계에서 처음 크게 진다.
  assert(best[1].steady >= 0.6, "1단계부터 익숙한 사람이 막힙니다.");
  // 0단계 70% → 1단계 0%로 떨어지던 처음 하는 사람의 절벽이 돌아오지 않게 한다(8시드 25%, 24시드 29%).
  assert(best[1].casual >= 0.125, `1단계를 처음 하는 사람이 ${Math.round(best[1].casual * 100)}%만 깹니다.`);
  // steady가 크게 지는 단계는 2단계다. 2단계까지 다 이기는 곡선이 되지 않게 한다(8시드 63%, 24시드 71%).
  assert(best[2].steady <= 0.75, `2단계를 익숙한 사람이 ${Math.round(best[2].steady * 100)}% 깹니다.`);
  // 익숙한 사람이 3단계까지 다 이기던 곡선(L0~L3 100%)으로 돌아가지 않게 한다.
  assert(best[3].steady <= 0.625, `3단계를 익숙한 사람이 ${Math.round(best[3].steady * 100)}% 깹니다.`);
  return best.map((entry, level) => `${level}단계 ${Math.round(entry.casual * 100)}/${Math.round(entry.steady * 100)}/${Math.round(entry.expert * 100)}%`).join(", ");
});

const passed = results.filter((result) => result.ok).length;
console.log(`Balance validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
