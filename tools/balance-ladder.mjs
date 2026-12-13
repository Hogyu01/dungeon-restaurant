#!/usr/bin/env node
// 도전 단계별 최고 승률표(casual/steady/expert). 문서의 밸런스 표를 같은 방식으로 다시 만든다.
//
//   node tools/balance-ladder.mjs                 명성 0, 48시드(validate-balance와 같은 시드)
//   node tools/balance-ladder.mjs --veteran       해금 전부 + 비상금 특전
//   node tools/balance-ladder.mjs --seeds 96      시드 수
//   node tools/balance-ladder.mjs --offset 48     49번 시드부터(검사에 안 쓴 시드로 다시 확인)
//   node tools/balance-ladder.mjs --no-catch-up   동네 인심(어제 놓친 손님 도움) 없이 비교
//   node tools/balance-ladder.mjs --keep-reserve  마지막 준비에도 하루치 재료값을 남기던 예전 상환 방식으로 비교
//   node tools/balance-ladder.mjs --by-menu       메뉴 전략(single/rotate/topTwo/craving)마다 따로 최고 승률을 적는다
//   node tools/balance-ladder.mjs --no-craving    오늘의 입맛 없이 비교
//   node tools/balance-ladder.mjs --no-season     이번 철(r12) 없이 비교
//   node tools/balance-ladder.mjs --season season.lizard_run   모든 판을 그 철로
//   node tools/balance-ladder.mjs --variety       판마다 얼마나 다른지(r12, measureRunVariety)
// 목표 범위(LADDER_TARGETS) 밖인 칸은 아래에 따로 적는다.
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";
import { LADDER_SEED_COUNT, LADDER_TARGETS, loadContent, measureRunVariety, MENU_STRATEGIES, runMatrix } from "./balance-sim.mjs";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : NaN);
const seedCount = option("--seeds") || LADDER_SEED_COUNT;
const offset = option("--offset") || 0;
const veteran = args.includes("--veteran");
const catchUp = !args.includes("--no-catch-up");
const finalRepay = args.includes("--keep-reserve") ? "reserve" : "allIn";
const byMenu = args.includes("--by-menu");
const craving = !args.includes("--no-craving");
const seasonId = args.includes("--no-season") ? null : args.includes("--season") ? args[args.indexOf("--season") + 1] : undefined;
const seeds = Array.from({ length: seedCount }, (_unused, index) => index + 1 + offset);
const content = await loadContent();
const legacy = veteran ? { renown: 999, selectedPerkId: "perk.nest_egg" } : { renown: 0, selectedPerkId: null };

const cells = [];
const outside = [];
const menuCells = new Map(Object.keys(MENU_STRATEGIES).map((menu) => [menu, []]));
for (let level = 0; level <= MAX_CHALLENGE_LEVEL; level += 1) {
  const rows = runMatrix(content, { seeds, overrides: { ...challengeSimOverrides(content.balance, level), legacy, catchUp, finalRepay, craving, seasonId } });
  for (const [menu, list] of menuCells) {
    const top = (skill) => Math.round(Math.max(...rows.filter((row) => row.skill === skill && row.menuStrategy === menu).map((row) => row.winRate)) * 100);
    list.push(`${top("casual")}/${top("steady")}/${top("expert")}`);
  }
  const best = (skill) => Math.round(Math.max(...rows.filter((row) => row.skill === skill).map((row) => row.winRate)) * 100);
  cells.push(`${best("casual")}/${best("steady")}/${best("expert")}`);
  for (const skill of ["casual", "steady", "expert"]) {
    const [low, high] = LADDER_TARGETS[skill][level];
    if (best(skill) < low || best(skill) > high) outside.push(`L${level} ${skill} ${best(skill)} (target ${low}-${high})`);
  }
}
const notes = [veteran ? "all unlocks + nest egg" : "renown 0", catchUp ? null : "no catch-up",
  finalRepay === "reserve" ? "old reserve repay" : null, craving ? null : "no craving",
  seasonId === null ? "no season" : seasonId ? `season ${seasonId}` : null, offset ? `seeds ${offset + 1}-${offset + seedCount}` : null].filter(Boolean);
console.log(`${seedCount} seeds, ${notes.join(", ")} (best win % casual/steady/expert)`);
console.log(`| ${cells.map((_cell, level) => `L${level}`).join(" | ")} |`);
console.log(`| ${cells.join(" | ")} |`);
if (byMenu) for (const [menu, list] of menuCells) console.log(`| ${menu} | ${list.join(" | ")} |`);
if (!veteran) console.log(outside.length === 0 ? "All cells inside the target bands." : `Outside the target bands: ${outside.join(", ")}`);
if (args.includes("--variety")) {
  // r12: 판마다 얼마나 다른가(주력 메뉴 짝, 이번 철, 판 지문 거리). L0과 L3, 익숙한 사람.
  for (const level of [0, 3]) {
    for (const [menuStrategy, cardPriority] of [["topTwo", "reputation"], ["craving", "greedyGuests"]]) {
      const v = measureRunVariety(content, { seeds, menuStrategy, cardPriority,
        overrides: { ...challengeSimOverrides(content.balance, level), legacy, catchUp, finalRepay, craving, seasonId } });
      const menus = Object.entries(v.mainMenus).slice(0, 4).map(([key, count]) => `${key.replaceAll("recipe.", "")} ${count}`).join(", ");
      console.log(`L${level} steady ${menuStrategy}: wins ${v.wins}/${v.runs}, main menus ${v.distinctMainMenus} (top ${Math.round(v.topShare * 100)}%: ${menus}), seasons ${v.seasons}, run distance ${v.distance.toFixed(2)}`);
    }
  }
}
