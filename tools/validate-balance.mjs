#!/usr/bin/env node
// 밸런스 규칙 검증. 순수 규칙 함수를 확인하고, 시뮬레이터로 지배 전략과 승리 시점을 본다.
// 숫자를 바꿨다가 "한 요리만 팔면 이긴다"로 돌아가면 여기서 걸린다.
import { calculateSalePriceG, DIRECT_SERVICE_DEFAULTS } from "../js/domain/direct-service.js";
import { calculateDailyFixedCostG } from "../js/domain/day-initialization.js";
import { SERVICE_RUSH } from "../js/domain/demand.js";
import { LADDER_SEED_COUNT, LADDER_TARGETS, loadContent, measureRunVariety, runMatrix } from "./balance-sim.mjs";
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";
import { CRAVING_RULES, cravingSaleEffects, todayCravingRecipeId } from "../js/domain/guest-kinds.js";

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
  return `${limit + 1}번째부터 70G → ${reduced}G`;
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

check("today-craving-is-stable-and-visible-rule", () => {
  const recipeIds = content.recipes.map((recipe) => recipe.recipeId);
  assert(todayCravingRecipeId({ campaignId: "c", day: 1, recipeIds }) === null, "1일차에는 입맛이 없어야 합니다.");
  assert(todayCravingRecipeId({ campaignId: "c", day: 5, recipeIds: [] }) === null, "열린 요리가 없으면 입맛도 없어야 합니다.");
  const picked = todayCravingRecipeId({ campaignId: "c", day: 5, recipeIds });
  assert(picked === todayCravingRecipeId({ campaignId: "c", day: 5, recipeIds: [...recipeIds].reverse() }),
    "열린 요리 순서에 따라 입맛이 달라집니다.");
  const days = new Set(Array.from({ length: 13 }, (_unused, index) =>
    todayCravingRecipeId({ campaignId: "c", day: index + 2, recipeIds })));
  assert(days.size >= 3, `13일 동안 입맛이 ${days.size}가지뿐입니다.`);
  const hit = cravingSaleEffects(picked, picked);
  const miss = cravingSaleEffects(picked, recipeIds.find((id) => id !== picked));
  assert(hit.salePriceBonusBp === CRAVING_RULES.priceBonusBp && hit.varietyLimitBonus === CRAVING_RULES.varietyLimitBonus &&
    miss.salePriceBonusBp === 0 && miss.varietyLimitBonus === 0, "입맛 판매 효과가 다릅니다.");
  return `+${CRAVING_RULES.priceBonusBp / 100}% · 제값 +${CRAVING_RULES.varietyLimitBonus}, 13일 ${days.size}가지`;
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
  // 마지막 날 아침에 빚을 다 갚는 판은 그날 재료를 덜 사서 끝 현금이 달라진다(14절). 현금으로 러시만 재려고 예전처럼
  // 하루치 재료값을 남기는 상환(finalRepay: "reserve")으로 잰다.
  const bare = { incidents: false, catchUp: false, finalRepay: "reserve" };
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

const ladderRowsByLevel = [];
check("challenge-ladder-gets-harder-and-top-is-expert-only", () => {
  // 단계마다 가장 좋은 전략의 승률. 오를수록 내려가야 하고, 칸마다 목표 범위(LADDER_TARGETS) 안이어야 한다.
  // 24시드는 시드 하나가 4%p라 같은 규칙에서도 시드 묶음만 바꾸면 칸이 8%p씩 흔들렸다(1~24와 49~96 비교,
  // docs/roguelite-plan.md 14절). 그래서 48시드로 재고, 범위는 목표에서 한 시드(1/48)만 넓게 본다.
  const seeds = Array.from({ length: LADDER_SEED_COUNT }, (_unused, index) => index + 1);
  const best = [];
  for (let level = 0; level <= MAX_CHALLENGE_LEVEL; level += 1) {
    const ladderRows = runMatrix(content, { seeds, overrides: challengeSimOverrides(content.balance, level) });
    ladderRowsByLevel.push(ladderRows);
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
  const slack = 1 / LADDER_SEED_COUNT;
  const label = { casual: "처음 하는 사람", steady: "익숙한 사람", expert: "잘하는 사람" };
  for (const skill of ["casual", "steady", "expert"]) {
    LADDER_TARGETS[skill].forEach(([low, high], level) => {
      const value = best[level][skill];
      assert(value >= low / 100 - slack - 1e-9 && value <= high / 100 + slack + 1e-9,
        `${level}단계 ${label[skill]}이 ${pct(value)}입니다(목표 ${low}~${high}%).`);
    });
  }
  // 마지막 단계는 처음 하는 사람이 한 판도 못 깬다(여유 없이).
  assert(best[MAX_CHALLENGE_LEVEL].casual === 0, `마지막 단계를 처음 하는 사람이 ${pct(best[MAX_CHALLENGE_LEVEL].casual)} 깹니다.`);
  return best.map((entry, level) => `${level}단계 ${Math.round(entry.casual * 100)}/${Math.round(entry.steady * 100)}/${Math.round(entry.expert * 100)}%`).join(", ");
});

check("two-menu-styles-stay-competitive", () => {
  // 슬레이 더 스파이어처럼 이기는 길이 하나가 아니어야 한다(r11). 단계·실력마다 가장 좋은 메뉴와 둘째로 좋은 메뉴의
  // 승률 차이가 MENU_STYLE_GAP 이하여야 한다. 둘 다 거의 못 이기는 칸(최고 10% 미만)은 보지 않는다.
  // 주력은 "마진 좋은 둘 고정"(topTwo)과 "제일 좋은 요리 + 오늘의 입맛"(craving)이다.
  const MENU_STYLE_GAP = 0.2;
  assert(ladderRowsByLevel.length === MAX_CHALLENGE_LEVEL + 1, "사다리 결과가 없습니다.");
  let widest = 0;
  const styles = new Set();
  ladderRowsByLevel.forEach((ladderRows, level) => {
    for (const skill of ["casual", "steady", "expert"]) {
      const byMenu = new Map();
      for (const row of ladderRows.filter((entry) => entry.skill === skill)) {
        byMenu.set(row.menuStrategy, Math.max(byMenu.get(row.menuStrategy) ?? 0, row.winRate));
      }
      const ranked = [...byMenu.entries()].sort((a, b) => b[1] - a[1]);
      if (ranked[0][1] < 0.1) continue;
      styles.add(ranked[0][0]);
      const gap = ranked[0][1] - ranked[1][1];
      widest = Math.max(widest, gap);
      assert(gap <= MENU_STYLE_GAP + 1e-9,
        `${level}단계 ${skill}: ${ranked[0][0]} ${Math.round(ranked[0][1] * 100)}%, 둘째 ${ranked[1][0]} ${Math.round(ranked[1][1] * 100)}%`);
    }
  });
  assert(styles.size >= 2, `가장 좋은 메뉴가 늘 ${[...styles].join(", ")}입니다.`);
  return `가장 큰 차이 ${Math.round(widest * 100)}%p, 1위 메뉴 ${[...styles].join("/")}`;
});

// ── r12-content: 판마다 달라야 한다 ──
// 같은 실력·같은 방식(steady, topTwo)으로 48판을 돌려도 '이번 철'·장날 특가·사건 뒤끝 때문에 주력 메뉴와
// 고른 카드·사건·길이 판마다 달라야 한다. r12 전에는 48판 모두 주력 메뉴가 같았다(1가지, 100%).
check("runs-differ-across-seeds", () => {
  const seeds = Array.from({ length: LADDER_SEED_COUNT }, (_unused, index) => index + 1);
  const variety = measureRunVariety(content, { seeds, skill: "steady", menuStrategy: "topTwo", cardPriority: "reputation",
    overrides: challengeSimOverrides(content.balance, 0) });
  assert(variety.seasons >= 8, `이번 철이 ${variety.seasons}가지만 나왔습니다.`);
  assert(variety.distinctMainMenus >= 4, `주력 메뉴가 ${variety.distinctMainMenus}가지뿐입니다.`);
  assert(variety.topShare <= 0.6, `가장 흔한 주력 메뉴가 ${Math.round(variety.topShare * 100)}%입니다.`);
  assert(variety.distance >= 0.55, `판끼리 거리(카드·사건·길)가 ${variety.distance.toFixed(2)}뿐입니다.`);
  return `주력 메뉴 ${variety.distinctMainMenus}가지, 최다 ${Math.round(variety.topShare * 100)}%, 철 ${variety.seasons}가지, 판 거리 ${variety.distance.toFixed(2)}`;
});
// ── r12-content end ──

const passed = results.filter((result) => result.ok).length;
console.log(`Balance validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
