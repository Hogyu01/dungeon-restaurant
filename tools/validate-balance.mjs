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
  // 러시 규칙만 재려고 동네 인심(놓친 손님을 다음 날 일부 돌려줌)과 갈림길 사건은 끄고, 시드를 24개로 잰다.
  // 둘을 켠 채 10시드로 재면 사건이 하나만 늘어도 판마다 사건 순서가 바뀌어 부호가 뒤집혔다(docs/roguelite-plan.md 13절).
  const seeds = Array.from({ length: 24 }, (_unused, index) => index + 1);
  const bare = { incidents: false, catchUp: false };
  const rushed = runMatrix(content, { seeds, overrides: bare });
  const flat = runMatrix(content, { seeds, overrides: { ...bare, rush: { ...SERVICE_RUSH, guestShareBp: 3_000 } } });
  const cashOf = (list, skill) => {
    const picked = list.filter((row) => row.skill === skill && row.menuStrategy === "topTwo");
    return picked.reduce((sum, row) => sum + row.finalCashG, 0) / picked.length;
  };
  const lossCasual = cashOf(flat, "casual") - cashOf(rushed, "casual");
  const lossExpert = cashOf(flat, "expert") - cashOf(rushed, "expert");
  assert(lossCasual > 0, "러시가 처음 하는 사람에게 아무 부담이 없습니다.");
  assert(lossCasual > lossExpert, `러시 손해가 잘하는 사람(${Math.round(lossExpert)}G)이 더 큽니다.`);
  const signed = (loss) => `${loss > 0 ? "-" : "+"}${Math.abs(Math.round(loss))}G`;
  return `러시 때문에 처음 하는 사람 ${signed(lossCasual)}, 잘하는 사람 ${signed(lossExpert)}`;
});

check("challenge-ladder-gets-harder-and-top-is-expert-only", () => {
  // 단계마다 가장 좋은 전략의 승률. 오를수록 내려가야 하고, 마지막 단계는 잘하는 사람만 깨야 한다.
  // 8시드는 한 시드가 12.5%라 목표 범위(10~15%p 폭)를 잴 수 없어서 24시드로 잰다(docs/roguelite-plan.md 12절).
  const seeds = Array.from({ length: 24 }, (_unused, index) => index + 1);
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
  const pct = (value) => `${Math.round(value * 100)}%`;
  const within = (value, low, high, label) => assert(value >= low - 1e-9 && value <= high + 1e-9,
    `${label}이 ${pct(value)}입니다(목표 ${Math.round(low * 100)}~${Math.round(high * 100)}%).`);
  // 처음 하는 사람: 0단계는 대부분, 1단계는 가끔, 2단계는 드물게 깬다(0→1단계 절벽이 돌아오지 않게).
  within(best[0].casual, 0.6, 0.85, "0단계 처음 하는 사람");
  within(best[1].casual, 0.2, 0.45, "1단계 처음 하는 사람");
  assert(best[2].casual > 0, "2단계를 처음 하는 사람이 한 판도 못 깹니다.");
  // 익숙한 사람: 1단계부터 조금씩 진다(예전엔 1단계까지 100%). 목표 1단계 70~85, 2단계 55~70, 3단계 40~55, 5단계 10~30.
  within(best[1].steady, 0.7, 0.85, "1단계 익숙한 사람");
  within(best[2].steady, 0.55, 0.71, "2단계 익숙한 사람");
  within(best[3].steady, 0.4, 0.55, "3단계 익숙한 사람");
  // 잘하는 사람: 앞 단계는 거의 다 깨고(한 시드 여유), 마지막 단계는 50~80%.
  assert(best[1].expert >= 0.9 && best[2].expert >= 0.875, `잘하는 사람이 1~2단계를 ${pct(best[1].expert)}/${pct(best[2].expert)}만 깹니다.`);
  const top = best[MAX_CHALLENGE_LEVEL];
  assert(top.casual === 0, `마지막 단계를 처음 하는 사람이 ${pct(top.casual)} 깹니다.`);
  within(top.steady, 0.1, 0.3, "마지막 단계 익숙한 사람");
  within(top.expert, 0.5, 0.8, "마지막 단계 잘하는 사람");
  return best.map((entry, level) => `${level}단계 ${Math.round(entry.casual * 100)}/${Math.round(entry.steady * 100)}/${Math.round(entry.expert * 100)}%`).join(", ");
});

const passed = results.filter((result) => result.ok).length;
console.log(`Balance validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
