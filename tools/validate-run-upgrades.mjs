#!/usr/bin/env node
// 하루 시작 3택1 업그레이드 카드: 제시 결정론, 선택 규칙, 효과 합계, 실제 command 경로를 확인한다.
import { readFileSync } from "node:fs";

import { CommandBus } from "../js/core/command-bus.js";
import { GameStore } from "../js/core/store.js";
import { calculateSaleReputationDelta } from "../js/domain/direct-service.js";
import { calculateOrderPatienceMs, ORDER_PATIENCE_LIMITS } from "../js/domain/orders.js";
import { createEventState } from "../js/domain/events.js";
import { createFacilityState } from "../js/domain/facility.js";
import {
  aggregateRunUpgradeEffects,
  offerRunUpgrades,
  projectRunUpgrades,
  registerRunUpgradeSystem,
  RUN_UPGRADE_CATALOG,
  RUN_UPGRADE_NAMESPACE,
  CORE_COMMON_IDS,
  runCommonPool,
  validateRunUpgradeState,
} from "../js/domain/run-upgrades.js";
import { COOK_JUDGMENT } from "../js/domain/timing-cook.js";

const results = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(id, description, execute) {
  try {
    const details = await execute();
    results.push({ id, description, status: "PASS", details });
  } catch (error) {
    results.push({ id, description, status: "FAIL", error: error instanceof Error ? error.message : String(error) });
  }
}

const campaignId = "campaign.qa-run-upgrades";

await check("offer-determinism", "같은 캠페인·날짜·기록이면 같은 3장, 날짜가 바뀌면 다른 조합도 나온다", () => {
  const state = { picks: [] };
  const offers = [];
  for (let day = 2; day <= 14; day += 1) {
    const first = offerRunUpgrades({ campaignId, day, state });
    const second = offerRunUpgrades({ campaignId, day, state });
    assert(first.length === 3 && new Set(first).size === 3, `day ${day} 제시 카드가 서로 다른 3장이 아닙니다.`);
    assert(first.join() === second.join(), `day ${day} 제시가 결정론적이지 않습니다.`);
    offers.push(first.join());
  }
  assert(new Set(offers).size > 1, "13일 동안 매번 같은 조합만 나옵니다.");
  assert(offerRunUpgrades({ campaignId, day: 1, state }).length === 0, "1일차에는 카드가 없어야 합니다.");
  return { distinctOfferSets: new Set(offers).size };
});

await check("full-run-picks", "2~14일차 13번 모두 고를 수 있고, 최대 장수를 넘는 카드는 제시되지 않는다", () => {
  const state = { picks: [] };
  for (let day = 2; day <= 14; day += 1) {
    const offers = offerRunUpgrades({ campaignId, day, state });
    assert(offers.length > 0, `day ${day}에 고를 카드가 없습니다.`);
    state.picks.push({ day, cardId: offers[0] });
    assert(validateRunUpgradeState(state).ok, `day ${day} 선택 뒤 기록이 유효하지 않습니다.`);
  }
  const totalStacks = RUN_UPGRADE_CATALOG.reduce((sum, card) => sum + card.maxStacks, 0);
  assert(totalStacks >= 13, "카드 최대 장수 합이 13일치보다 적습니다.");
  const overStack = { picks: [{ day: 2, cardId: "card.chef_pride" }, { day: 3, cardId: "card.chef_pride" }, { day: 4, cardId: "card.chef_pride" }] };
  assert(!validateRunUpgradeState(overStack).ok, "최대 장수를 넘는 기록을 받아들였습니다.");
  return { picks: state.picks.map((pick) => pick.cardId) };
});

await check("effects-apply", "카드 효과가 손님 인내심과 판매 평판 규칙에 반영된다", () => {
  const extensions = {
    [RUN_UPGRADE_NAMESPACE]: {
      picks: [
        { day: 2, cardId: "card.warm_tea" },
        { day: 3, cardId: "card.regular_menu" },
        { day: 4, cardId: "card.chef_pride" },
        { day: 5, cardId: "card.signboard" },
        { day: 6, cardId: "card.seasoned_pan" },
      ],
    },
  };
  const effects = aggregateRunUpgradeEffects(extensions);
  assert(effects.patienceBonusMs === 5_000 && effects.varietyLimitBonus === 1 &&
    effects.perfectCookReputationBonus === 1 && effects.guestCountBonus === 1 &&
    effects.timingWindowBonusMs === 120, `효과 합계가 예상과 다릅니다: ${JSON.stringify(effects)}`);
  const facilityDocument = JSON.parse(readFileSync(new URL("../data/upgrades.json", import.meta.url), "utf8"));
  const facilities = createFacilityState({ facilities: facilityDocument.facilities });
  const patience = calculateOrderPatienceMs({
    campaignDay: 6,
    events: createEventState(),
    facilities,
    upgradePatienceBonusMs: effects.patienceBonusMs,
  });
  assert(patience === ORDER_PATIENCE_LIMITS.baseMs + 5_000, `인내심이 ${patience}ms입니다.`);
  // 기본 한도 2 + 카드 1 = 3번째 접시까지 평판이 오른다.
  const fourth = calculateSaleReputationDelta({
    priorSameRecipeSalesToday: 2,
    cookJudgment: COOK_JUDGMENT.SUCCESS,
    upgradeEffects: effects,
  });
  const fifth = calculateSaleReputationDelta({
    priorSameRecipeSalesToday: 3,
    cookJudgment: COOK_JUDGMENT.SUCCESS,
    upgradeEffects: effects,
  });
  assert(fourth === 3 && fifth === 0, `카드 적용 판매 평판이 예상과 다릅니다: ${fourth}, ${fifth}`);
  assert(aggregateRunUpgradeEffects(undefined).guestCountBonus === 0, "extensions가 없을 때 0이어야 합니다.");
  return { effects, patience, fourth, fifth };
});

await check("command-path", "준비 단계에서 제시된 카드만 하루 한 번 고를 수 있다", async () => {
  const store = new GameStore({
    revision: 0,
    generationId: 1,
    runtimePhase: "PLANNING",
    campaign: { campaignId, day: 3, terminalResult: null },
    extensions: {},
  });
  const bus = new CommandBus({ store });
  const system = registerRunUpgradeSystem(bus);
  const projection = projectRunUpgrades(store.getSnapshot());
  assert(projection.pendingPick && projection.offers.length === 3, "준비 단계인데 고를 카드가 없습니다.");
  const notOffered = RUN_UPGRADE_CATALOG.map((card) => card.cardId)
    .find((cardId) => !projection.offers.some((offer) => offer.cardId === cardId));
  const envelope = (cardId, suffix) => ({
    commandId: `qa:run-upgrade:${suffix}`,
    expectedRevision: store.revision,
    generationId: store.generationId,
    issuedAtSimulationMs: 0,
    payload: { day: 3, cardId },
  });
  const rejected = await system.pick(envelope(notOffered, "not-offered"));
  assert(!rejected.ok && rejected.code === "RUN_UPGRADE_NOT_OFFERED", `제시 안 된 카드를 받아들였습니다: ${rejected.code}`);
  const accepted = await system.pick(envelope(projection.offers[1].cardId, "pick"));
  assert(accepted.ok, `카드 선택이 실패했습니다: ${accepted.code}`);
  const picks = store.getSnapshot().extensions[RUN_UPGRADE_NAMESPACE].picks;
  assert(picks.length === 1 && picks[0].cardId === projection.offers[1].cardId, "선택이 기록되지 않았습니다.");
  const again = await system.pick(envelope(projection.offers[0].cardId, "again"));
  assert(!again.ok && again.code === "RUN_UPGRADE_ALREADY_PICKED", `같은 날 두 번 골랐습니다: ${again.code}`);
  assert(!projectRunUpgrades(store.getSnapshot()).pendingPick, "고른 뒤에도 카드 창이 남아 있습니다.");
  return { picked: picks[0].cardId };
});

await check("run-common-pool", "판마다 일반 카드 12장 묶음: 핵심 5장은 늘, 곁들이는 판마다 달라지고 모든 일반 카드가 어느 판엔 나온다", () => {
  const commons = RUN_UPGRADE_CATALOG.filter((card) => card.rarity === "common").map((card) => card.cardId);
  const seen = new Set();
  const pools = new Set();
  for (let seed = 0; seed < 60; seed += 1) {
    const id = `campaign.qa-pool-${seed}`;
    const pool = runCommonPool(id);
    assert(JSON.stringify(pool) === JSON.stringify(runCommonPool(id)), `${id} 묶음이 매번 다릅니다.`);
    assert(pool.length === 12 && new Set(pool).size === 12, `${id} 묶음이 12장이 아닙니다: ${pool.length}`);
    assert(CORE_COMMON_IDS.every((core) => pool.includes(core)), `${id} 묶음에 핵심 카드가 빠졌습니다.`);
    for (let day = 2; day <= 14; day += 1) {
      for (const offered of offerRunUpgrades({ campaignId: id, day, state: { picks: [] } })) {
        assert(pool.includes(offered), `${id} ${day}일차에 묶음 밖 카드 ${offered}가 나왔습니다.`);
      }
    }
    pool.forEach((cardId) => seen.add(cardId));
    pools.add(pool.slice(CORE_COMMON_IDS.length).sort().join(","));
  }
  const unseen = commons.filter((cardId) => !seen.has(cardId));
  assert(unseen.length === 0, `60판 동안 한 번도 안 나온 일반 카드: ${unseen.join(", ")}`);
  assert(pools.size >= 30, `곁들이 묶음 종류가 너무 적습니다: ${pools.size}/60`);
  return { commons: commons.length, distinctPools: pools.size };
});

for (const result of results) {
  console.log(`${result.status}  ${result.id}${result.status === "FAIL" ? ` — ${result.error}` : ""}`);
}
const passed = results.filter((result) => result.status === "PASS").length;
console.log(`Run upgrade cards: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
