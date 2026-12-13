#!/usr/bin/env node
// 식당 꾸밈(장식·아늑함): 목록 규칙, 실제 command 경로(돈·장부·ID), 거절 시 무변경, 아늑함 → 인내심,
// 예전 저장 호환, 렌더러가 읽는 목록, 그리고 화면 배치가 모든 시설·장식을 그리는지 확인한다.
import { readFileSync } from "node:fs";

import { CommandBus } from "../js/core/command-bus.js";
import { createIdServiceState } from "../js/core/ids.js";
import { GameStore } from "../js/core/store.js";
import { registerCashTransactionAPI } from "../js/domain/cash-transaction-api.js";
import { createEconomyState, validateEconomyState } from "../js/domain/economy.js";
import { createEventState } from "../js/domain/events.js";
import { createFacilityState } from "../js/domain/facility.js";
import { calculateOrderPatienceMs } from "../js/domain/orders.js";
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";
import { loadContent, runMatrix } from "./balance-sim.mjs";
import { createReputationCampaignFields } from "../js/domain/reputation.js";
import {
  COMFORT_PATIENCE_MS_PER_POINT,
  comfortOf,
  comfortPatienceBonusMsFromExtensions,
  DECOR_CATALOG,
  MAX_COMFORT,
  projectTavernDecor,
  registerTavernDecorSystem,
  RENOWN_TIERS,
  renownTierIds,
  TAVERN_NAMESPACE,
  tavernGrowthIds,
  validateDecorLedgerLinks,
} from "../js/domain/tavern-decor.js";
import { GROWTH_DECOR, SHABBY } from "../js/render/world-decor.js";

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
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
const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

const campaignId = "qa-tavern-decor";
const GENERATION = 7;
function harness({ cashG = 300, reputation = 30, day = 2, runtimePhase = "PLANNING", extensions = {} } = {}) {
  const store = new GameStore({
    revision: 0,
    generationId: GENERATION,
    runtimePhase,
    campaign: { campaignId, day, terminalResult: null, consecutiveArrearsCount: 0, ...createReputationCampaignFields(reputation) },
    economy: createEconomyState({ cashG }),
    idCounters: createIdServiceState({ campaignId, day, generationId: GENERATION }),
    extensions,
  });
  const bus = new CommandBus({ store });
  registerCashTransactionAPI(bus);
  const system = registerTavernDecorSystem(bus);
  let sequence = 0;
  const buy = (decorId, payloadDay = store.getSnapshot().campaign.day) => system.purchase({
    commandId: `qa:tavern:${sequence += 1}`,
    expectedRevision: store.revision,
    generationId: store.generationId,
    issuedAtSimulationMs: 0,
    payload: { day: payloadDay, decorId },
  });
  return { store, system, buy };
}

await check("catalog-is-small-and-modest", () => {
  const ids = new Set(DECOR_CATALOG.map((entry) => entry.decorId));
  assert(ids.size === DECOR_CATALOG.length, "장식 ID가 겹칩니다.");
  assert(DECOR_CATALOG.length >= 3 && DECOR_CATALOG.length <= 6, `장식이 ${DECOR_CATALOG.length}개입니다.`);
  for (const entry of DECOR_CATALOG) {
    assert(Number.isSafeInteger(entry.costG) && entry.costG > 0, `${entry.decorId} 값이 이상합니다.`);
    assert(entry.comfort >= 1 && entry.comfort <= 2, `${entry.decorId} 아늑함이 ${entry.comfort}입니다.`);
    assert(Number.isInteger(entry.unlockReputation) && entry.unlockReputation >= 0 && entry.unlockReputation <= 100, `${entry.decorId} 평판 조건이 이상합니다.`);
  }
  const totalCost = DECOR_CATALOG.reduce((sum, entry) => sum + entry.costG, 0);
  const fullBonus = MAX_COMFORT * COMFORT_PATIENCE_MS_PER_POINT;
  // 시설 "푹신한 긴의자"는 110G에 인내심 +5초다. 장식을 다 사도 그보다 많이 늘지 않게 한다.
  assert(fullBonus <= 5_000, `아늑함을 다 채우면 인내심 +${fullBonus / 1000}초로 시설보다 큽니다.`);
  return `${DECOR_CATALOG.length}종, 다 사면 ${totalCost}G, 아늑함 ${MAX_COMFORT} = 인내심 +${fullBonus / 1000}초`;
});

await check("purchase-command-path-moves-cash-through-ledger", async () => {
  const { store, buy } = harness({ cashG: 300, reputation: 30 });
  const flowers = DECOR_CATALOG.find((entry) => entry.unlockReputation === 0);
  const result = await buy(flowers.decorId);
  assert(result.ok, `구매 실패: ${result.code}`);
  const after = store.getSnapshot();
  assert(after.economy.cashG === 300 - flowers.costG, `현금이 ${after.economy.cashG}G입니다.`);
  const entry = after.economy.ledger.at(-1);
  assert(entry.category === "DECOR_PURCHASE" && entry.amountG === flowers.costG && entry.direction === "OUTFLOW", "장부 줄이 맞지 않습니다.");
  assert(validateEconomyState(after.economy).ok, "구매 뒤 경제 상태가 깨졌습니다.");
  const state = after.extensions[TAVERN_NAMESPACE];
  assert(state.version === 1 && state.decor.length === 1 && state.decor[0].transactionId === entry.transactionId, "꾸밈 기록이 장부와 이어지지 않습니다.");
  assert(validateDecorLedgerLinks(state, after.economy).ok, "장부 대사가 실패합니다.");
  assert(after.idCounters.counters.tx === 1 && after.idCounters.counters.cause === 1, "ID 카운터가 하나씩 늘지 않았습니다.");
  assert(comfortOf(after.extensions) === flowers.comfort, "아늑함이 오르지 않았습니다.");
  return `${flowers.displayName} ${flowers.costG}G, 아늑함 ${flowers.comfort}`;
});

await check("rejections-change-nothing", async () => {
  const locked = DECOR_CATALOG.find((entry) => entry.unlockReputation > 0);
  const cases = [
    { label: "평판 부족", setup: { reputation: locked.unlockReputation - 1 }, decorId: locked.decorId, code: "DECOR_REPUTATION_LOCKED" },
    { label: "현금 부족", setup: { cashG: 5 }, decorId: DECOR_CATALOG[0].decorId, code: "INSUFFICIENT_AVAILABLE_CASH" },
    { label: "없는 장식", setup: {}, decorId: "decor.nope", code: "DECOR_NOT_FOUND" },
    { label: "영업 중", setup: { runtimePhase: "SERVICE" }, decorId: DECOR_CATALOG[0].decorId, code: null },
  ];
  for (const testCase of cases) {
    const { store, buy } = harness(testCase.setup);
    const before = store.getSnapshot();
    const result = await buy(testCase.decorId);
    assert(!result.ok, `${testCase.label}인데 샀습니다.`);
    if (testCase.code) assert(result.code === testCase.code, `${testCase.label}: ${result.code}`);
    const after = store.getSnapshot();
    assert(after.economy === before.economy && after.extensions === before.extensions && after.idCounters === before.idCounters,
      `${testCase.label}: 거절됐는데 상태가 바뀌었습니다.`);
  }
  const { buy } = harness();
  assert((await buy(DECOR_CATALOG[0].decorId)).ok, "첫 구매가 실패했습니다.");
  const again = await buy(DECOR_CATALOG[0].decorId);
  assert(!again.ok && again.code === "DECOR_ALREADY_OWNED", `같은 장식을 두 번 샀습니다: ${again.code}`);
  const wrongDay = await harness().buy(DECOR_CATALOG[0].decorId, 3);
  assert(!wrongDay.ok && wrongDay.code === "DECOR_DAY_MISMATCH", `다른 날짜로 샀습니다: ${wrongDay.code}`);
  return `${cases.length + 2}가지 거절`;
});

await check("comfort-adds-patience-to-orders", async () => {
  const { store, buy } = harness({ cashG: 1000, reputation: 60 });
  for (const entry of DECOR_CATALOG) assert((await buy(entry.decorId)).ok, `${entry.decorId} 구매 실패`);
  const extensions = store.getSnapshot().extensions;
  assert(comfortOf(extensions) === MAX_COMFORT, "다 샀는데 아늑함이 가득 차지 않았습니다.");
  const facilities = createFacilityState({ facilities: json("data/upgrades.json").facilities });
  const balance = json("data/balance.json").service;
  const base = {
    basePatienceMs: balance.basePatienceMs,
    minimumPatienceMs: balance.minimumPatienceMs,
    maximumPatienceMs: balance.maximumPatienceMs,
    campaignDay: 2,
    events: createEventState(),
    facilities,
  };
  const plain = calculateOrderPatienceMs({ ...base, upgradePatienceBonusMs: 0 });
  const cozy = calculateOrderPatienceMs({ ...base, upgradePatienceBonusMs: comfortPatienceBonusMsFromExtensions(extensions) });
  assert(cozy - plain === MAX_COMFORT * COMFORT_PATIENCE_MS_PER_POINT, `인내심 차이가 ${cozy - plain}ms입니다.`);
  const source = readFileSync(new URL("../js/domain/orders.js", import.meta.url), "utf8");
  assert(source.includes("comfortPatienceBonusMsFromExtensions(extensions)"), "주문 인내심 계산이 아늑함을 읽지 않습니다.");
  return `인내심 ${plain / 1000}초 → ${cozy / 1000}초`;
});

await check("old-saves-read-as-bare-tavern", () => {
  for (const extensions of [undefined, {}, { roguelite: { version: 1 } }, { [TAVERN_NAMESPACE]: "broken" }]) {
    assert(comfortOf(extensions) === 0, "기록 없는 저장의 아늑함이 0이 아닙니다.");
    assert(comfortPatienceBonusMsFromExtensions(extensions) === 0, "기록 없는 저장에 인내심 보너스가 붙었습니다.");
  }
  const view = projectTavernDecor({ campaign: { day: 1, reputation: 30, terminalResult: null }, economy: createEconomyState({ cashG: 300 }), runtimePhase: "PLANNING" });
  assert(view.comfort === 0 && view.items.every((item) => !item.owned), "빈 식당 투영이 이상합니다.");
  assert(view.items.some((item) => item.purchaseEnabled) && view.items.some((item) => item.disabledReason === "DECOR_REPUTATION_LOCKED"),
    "처음부터 살 수 있는 것과 평판이 필요한 것이 섞여 있어야 합니다.");
  return "extensions.tavern 없음 = 장식 없음";
});

await check("growth-ids-cover-facilities-and-decor", () => {
  const ids = tavernGrowthIds({
    facilities: { purchasedFacilityIds: ["facility.kitchen_stage_1"] },
    extensions: { [TAVERN_NAMESPACE]: { version: 1, decor: [{ decorId: "decor.gold_rug" }] } },
  });
  assert(ids.join(",") === "decor.gold_rug,facility.kitchen_stage_1", `렌더 목록이 ${ids.join(",")}입니다.`);
  const facilityIds = json("data/upgrades.json").facilities.map((entry) => entry.facilityId);
  for (const id of [...facilityIds, ...DECOR_CATALOG.map((entry) => entry.decorId)]) {
    const spec = GROWTH_DECOR[id];
    assert(spec, `${id}를 식당에 그리는 배치가 없습니다.`);
    const pieces = (spec.wall?.length ?? 0) + (spec.floor?.length ?? 0) + (spec.solid?.length ?? 0) +
      (spec.rugs?.length ?? 0) + (spec.seatArt ? 1 : 0) + (spec.overlays?.length ?? 0);
    assert(pieces > 0, `${id} 배치에 그릴 것이 없습니다.`);
    const foci = Array.isArray(spec.focus) ? spec.focus : [spec.focus];
    assert(foci.length > 0 && foci.every((focus) => focus && Number.isFinite(focus.x) && Number.isFinite(focus.y)), `${id}에 반짝임 위치가 없습니다.`);
  }
  return `${facilityIds.length}개 시설 + ${DECOR_CATALOG.length}개 장식이 모두 방에 보입니다`;
});

await check("renown-tiers-follow-peak-reputation", () => {
  // r12-growth: 평판 단계는 판 안에서 가장 높았던 평판으로 정해지고(잠시 떨어져도 내려가지 않음),
  // 단계마다 방에 그릴 것이 있으며 1단계가 처음 며칠의 허름함(거미줄·먼지)을 걷어 낸다.
  const thresholds = RENOWN_TIERS.map((tier) => tier.reputation);
  assert(thresholds.every((value, index) => index === 0 || value > thresholds[index - 1]), "평판 단계 기준이 오름차순이 아닙니다.");
  assert(thresholds[0] > 30, "시작 평판(30)에서 이미 첫 단계입니다.");
  assert(renownTierIds({ reputation: 30, reputationHistory: [] }).length === 0, "시작 평판에 평판 단계가 붙었습니다.");
  const dipped = { reputation: 50, reputationHistory: [{ reputation: 70 }, { reputation: 50 }] };
  assert(renownTierIds(dipped).join(",") === "renown.1,renown.2", `평판이 떨어진 뒤 단계가 ${renownTierIds(dipped).join(",")}입니다.`);
  const ids = tavernGrowthIds({ campaign: { reputation: 90, reputationHistory: [] } });
  assert(ids.join(",") === "renown.1,renown.2,renown.3", `평판 90의 렌더 목록이 ${ids.join(",")}입니다.`);
  for (const tier of RENOWN_TIERS) {
    const spec = GROWTH_DECOR[tier.tierId];
    assert(spec, `${tier.tierId}를 식당에 그리는 배치가 없습니다.`);
    const pieces = (spec.wall?.length ?? 0) + (spec.floor?.length ?? 0) + (spec.solid?.length ?? 0) + (spec.items?.length ?? 0) +
      (spec.garlands?.length ?? 0) + (spec.plaques?.length ?? 0) + (spec.overlays?.length ?? 0);
    assert(pieces >= 2, `${tier.tierId} 배치에 그릴 것이 ${pieces}개뿐입니다.`);
    const foci = Array.isArray(spec.focus) ? spec.focus : [spec.focus];
    assert(foci.every((focus) => focus && Number.isFinite(focus.x) && Number.isFinite(focus.y)), `${tier.tierId}에 반짝임 위치가 없습니다.`);
  }
  assert(GROWTH_DECOR["renown.1"].hides?.includes("shabby"), "평판 1단계가 허름함을 걷어 내지 않습니다.");
  assert(SHABBY.cobwebs.length >= 2 && SHABBY.dust.length >= 4, "처음 며칠의 허름함(거미줄·먼지)이 너무 적습니다.");
  return `기준 ${thresholds.join("/")}, 가장 높았던 평판 기준`;
});

await check("growth-props-stay-off-paths", () => {
  // 새로 놓는 소품은 길을 막지 않는다(표시 전용). 대신 손님·주인장이 다니는 칸에 겹치지 않게
  // 맵의 자리·접근·서빙 칸과 그 바로 옆을 피한다.
  const map = json("data/maps/base-restaurant.json");
  const busy = new Set();
  const mark = (x, y) => busy.add(`${x},${y}`);
  for (const point of [...map.navigation.seatPoints, ...map.navigation.approachPoints, ...map.navigation.tableServiceTargets]) {
    mark(point.tileX, point.tileY);
  }
  mark(map.navigation.spawnPoint.tileX, map.navigation.spawnPoint.tileY);
  mark(map.navigation.exitPoint.tileX, map.navigation.exitPoint.tileY);
  const problems = [];
  for (const [id, spec] of Object.entries(GROWTH_DECOR)) {
    for (const item of [...(spec.floor ?? []), ...(spec.solid ?? [])]) {
      const tileX = Math.floor(item.x);
      const tileY = item.footY !== undefined ? Math.ceil(item.footY) - 1 : Math.floor(item.y);
      if (busy.has(`${tileX},${tileY}`)) problems.push(`${id} ${item.art}@${tileX},${tileY}`);
    }
  }
  for (const spot of SHABBY.dust) {
    if (busy.has(`${Math.floor(spot.x)},${Math.floor(spot.y)}`)) problems.push(`shabby dust@${Math.floor(spot.x)},${Math.floor(spot.y)}`);
  }
  assert(problems.length === 0, `길 위에 놓인 소품: ${problems.join(", ")}`);
});

await check("decor-keeps-the-challenge-ladder", async () => {
  // 장식을 사는 전략까지 넣고 단계마다 가장 좋은 승률을 다시 잰다. 장식은 조금 돕지만
  // 사다리 모양(오를수록 어려움, 마지막 단계는 잘하는 사람만)은 그대로여야 하고, 기본 단계에서
  // 익숙한 사람이 더 쉬워지면 안 된다(빚 청산이 더 빨라지지 않는다).
  const content = await loadContent();
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const ladder = [];
  let steadyBase = null;
  for (let level = 0; level <= MAX_CHALLENGE_LEVEL; level += 1) {
    const base = challengeSimOverrides(content.balance, level);
    const without = runMatrix(content, { seeds, overrides: base });
    const withDecor = runMatrix(content, { seeds, overrides: { ...base, decorPolicy: "buy" } });
    const rows = [...without, ...withDecor];
    const top = (skill) => Math.max(...rows.filter((row) => row.skill === skill).map((row) => row.winRate));
    ladder.push({ casual: top("casual"), steady: top("steady"), expert: top("expert") });
    if (level === 0) {
      // 익숙한 사람의 모든 전략 평균(승률, 빚 청산일).
      const steady = (list) => {
        const picked = list.filter((row) => row.skill === "steady");
        const mean = (key) => picked.reduce((sum, row) => sum + (row[key] ?? 15), 0) / picked.length;
        return { winRate: mean("winRate"), debtClearedDay: mean("debtClearedDay") };
      };
      steadyBase = { without: steady(without), withDecor: steady(withDecor) };
    }
  }
  for (let level = 1; level <= MAX_CHALLENGE_LEVEL; level += 1) {
    for (const skill of ["casual", "steady", "expert"]) {
      assert(ladder[level][skill] <= ladder[level - 1][skill] + 1e-9, `${level}단계 ${skill} 승률이 앞 단계보다 높습니다.`);
    }
  }
  const top = ladder[MAX_CHALLENGE_LEVEL];
  assert(top.casual === 0 && top.steady <= 0.25 && top.expert >= 0.5, `장식을 사면 마지막 단계가 ${Math.round(top.steady * 100)}/${Math.round(top.expert * 100)}%가 됩니다.`);
  assert(steadyBase.withDecor.winRate <= steadyBase.without.winRate + 1e-9, "장식을 사면 기본 단계 익숙한 사람 승률이 오릅니다.");
  assert((steadyBase.withDecor.debtClearedDay ?? 99) >= (steadyBase.without.debtClearedDay ?? 99) - 1e-9, "장식을 사면 기본 단계 빚 청산이 빨라집니다.");
  const pct = (value) => Math.round(value * 100);
  const day = (value) => value.toFixed(1);
  return `${ladder.map((entry, level) => `L${level} ${pct(entry.casual)}/${pct(entry.steady)}/${pct(entry.expert)}`).join(", ")}; L0 steady 빚 청산 ${day(steadyBase.without.debtClearedDay)}→${day(steadyBase.withDecor.debtClearedDay)}일차`;
});

const passed = results.filter((result) => result.ok).length;
console.log(`Tavern decor validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
