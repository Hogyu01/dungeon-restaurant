#!/usr/bin/env node
// 도전 단계별 최고 승률표(casual/steady/expert). 문서의 밸런스 표를 같은 방식으로 다시 만든다.
//
//   node tools/balance-ladder.mjs                 명성 0, 8시드
//   node tools/balance-ladder.mjs --veteran       해금 전부 + 비상금 특전
//   node tools/balance-ladder.mjs --seeds 12      시드 수
//   node tools/balance-ladder.mjs --no-catch-up   동네 인심(어제 놓친 손님 도움) 없이 비교
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";
import { loadContent, runMatrix } from "./balance-sim.mjs";

const args = process.argv.slice(2);
const seedCount = Number(args[args.indexOf("--seeds") + 1]) || 8;
const veteran = args.includes("--veteran");
const catchUp = !args.includes("--no-catch-up");
const seeds = Array.from({ length: seedCount }, (_unused, index) => index + 1);
const content = await loadContent();
const legacy = veteran ? { renown: 999, selectedPerkId: "perk.nest_egg" } : { renown: 0, selectedPerkId: null };

const cells = [];
for (let level = 0; level <= MAX_CHALLENGE_LEVEL; level += 1) {
  const rows = runMatrix(content, { seeds, overrides: { ...challengeSimOverrides(content.balance, level), legacy, catchUp } });
  const best = (skill) => Math.round(Math.max(...rows.filter((row) => row.skill === skill).map((row) => row.winRate)) * 100);
  cells.push(`${best("casual")}/${best("steady")}/${best("expert")}`);
}
console.log(`${seedCount} seeds, ${veteran ? "all unlocks + nest egg" : "renown 0"}${catchUp ? "" : ", no catch-up"} (best win % casual/steady/expert)`);
console.log(`| ${cells.map((_cell, level) => `L${level}`).join(" | ")} |`);
console.log(`| ${cells.join(" | ")} |`);
