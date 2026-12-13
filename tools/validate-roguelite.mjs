#!/usr/bin/env node
// 로그라이트 요소: 판 시드, 유물·세트, 갈림길 사건, 명성 해금, 판 점수, 예전 세이브 호환, 밸런스 범위를 확인한다.
import { readFileSync } from "node:fs";

import { CommandBus } from "../js/core/command-bus.js";
import { GameStore } from "../js/core/store.js";
import { calculateSalePriceG } from "../js/domain/direct-service.js";
import { createReputationCampaignFields } from "../js/domain/reputation.js";
import {
  aggregateRunUpgradeEffects,
  marketPriceBonusBpForIngredient,
  offerRunUpgrades,
  RELIC_IDS,
  RUN_UPGRADE_CATALOG,
  RUN_UPGRADE_NAMESPACE,
} from "../js/domain/run-upgrades.js";
import {
  applyPerkToBalance,
  BASE_RELIC_IDS,
  computeRunScore,
  deriveRunSeed,
  emptyLegacyProgress,
  formatSeed,
  INCIDENT_CATALOG,
  INCIDENT_DAYS,
  LEGACY_FIXED_SEED,
  LEGACY_TRACK,
  legacyStorageKey,
  newlyReachedSteps,
  offerIncident,
  parseSeedParam,
  PERK_CATALOG,
  projectIncident,
  projectRoute,
  readLegacyProgress,
  readRoutePicks,
  recordLegacyRun,
  registerRogueliteSystem,
  rememberSeedOverride,
  ROGUELITE_NAMESPACE,
  rogueliteRecordForNewRun,
  MARKET_DEAL_RULES,
  marketDealIngredientId,
  readRunSeason,
  SEASON_CATALOG,
  seasonIdForSeed,
  seedOverrideFor,
  selectLegacyPerk,
  TREASURE_DAYS,
  unlockedPerkIds,
  unlockedRelicIds,
  validateRogueliteState,
  writeLegacyProgress,
} from "../js/domain/roguelite.js";
import { createProgressionState, createUnlockCatalog } from "../js/domain/unlocks.js";
import { effectiveMarketUnitPriceG, marketPriceBonusBpFor, projectMarket } from "../js/domain/market.js";
import { projectRunUpgrades } from "../js/domain/run-upgrades.js";
import {
  findRouteNode,
  generateRoute,
  getRouteNodeType,
  reachableRouteNodes,
  ROUTE_DAYS,
  ROUTE_ELITE_DAYS,
  ROUTE_LEGEND_ORDER,
  ROUTE_NODE_CATALOG,
  ROUTE_TREASURE_DAYS,
  routeFor,
} from "../js/domain/route-map.js";
import { InMemoryStorage } from "../js/infrastructure/storage-adapter.js";
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";
import { loadContent, MENU_STRATEGIES, runMatrix, simulateCampaign, SKILL_PROFILES } from "./balance-sim.mjs";

const results = [];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function check(id, execute) {
  try {
    const detail = await execute();
    results.push(true);
    console.log(`PASS  ${id}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${id} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

const campaignId = "campaign.qa-roguelite";
const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

await check("catalog-integrity", () => {
  const cardIds = new Set(RUN_UPGRADE_CATALOG.map((card) => card.cardId));
  for (const relicId of [...BASE_RELIC_IDS, ...LEGACY_TRACK.flatMap((step) => step.relicIds)]) {
    assert(RELIC_IDS.includes(relicId), `해금 트랙의 ${relicId}가 유물 목록에 없습니다.`);
  }
  const reachable = new Set([...BASE_RELIC_IDS, ...LEGACY_TRACK.flatMap((step) => step.relicIds)]);
  for (const relicId of RELIC_IDS) assert(reachable.has(relicId), `${relicId}는 어떤 해금으로도 열리지 않습니다.`);
  for (const perk of PERK_CATALOG) {
    for (const relicId of perk.startRelicIds) assert(cardIds.has(relicId), `${perk.perkId}의 시작 유물 ${relicId}가 없습니다.`);
    assert(LEGACY_TRACK.some((step) => step.perkId === perk.perkId), `${perk.perkId}가 해금 트랙에 없습니다.`);
  }
  for (let index = 1; index < LEGACY_TRACK.length; index += 1) {
    assert(LEGACY_TRACK[index].renown > LEGACY_TRACK[index - 1].renown, "해금 트랙 명성이 오름차순이 아닙니다.");
  }
  for (const incident of INCIDENT_CATALOG) {
    assert(incident.options.length >= 2 && incident.options.length <= 3, `${incident.incidentId} 선택지가 2~3개가 아닙니다.`);
  }
  assert(INCIDENT_DAYS.every((day) => !TREASURE_DAYS.includes(day)), "보물 상자 날에 사건이 겹칩니다.");
  return `relics ${RELIC_IDS.length}, incidents ${INCIDENT_CATALOG.length}, track ${LEGACY_TRACK.length}`;
});

await check("run-seed-derivation", () => {
  assert(deriveRunSeed({ slot: 1, runCounter: 0 }) === LEGACY_FIXED_SEED, "슬롯 첫 판은 예전 고정 시드여야 합니다.");
  assert(deriveRunSeed({ slot: 2, runCounter: 5, qa: true }) === LEGACY_FIXED_SEED, "QA 경로는 고정 시드여야 합니다.");
  const seeds = new Set();
  for (let run = 1; run <= 20; run += 1) {
    const seed = deriveRunSeed({ slot: 1, runCounter: run });
    assert(seed === deriveRunSeed({ slot: 1, runCounter: run }), "같은 판 번호가 다른 시드를 냅니다.");
    seeds.add(seed);
  }
  assert(seeds.size === 20, "판마다 시드가 달라야 합니다.");
  assert(deriveRunSeed({ slot: 1, runCounter: 3, override: 0xabc }) === 0xabc, "?seed= 지정이 무시됐습니다.");
  assert(parseSeedParam("00000abc") === 0xabc && parseSeedParam("zz") === null && parseSeedParam("123456789") === null,
    "시드 파라미터 해석이 다릅니다.");
  assert(formatSeed(0xabc) === "00000ABC" || formatSeed(0xabc).toLowerCase() === "00000abc", `시드 표시: ${formatSeed(0xabc)}`);
  let legacy = rememberSeedOverride(emptyLegacyProgress(), { runId: 4, seed: 0x1234 });
  assert(seedOverrideFor(legacy, 4) === 0x1234 && seedOverrideFor(legacy, 5) === null, "지정 시드는 그 판에만 써야 합니다.");
  legacy = rememberSeedOverride(legacy, { runId: 6, seed: null });
  assert(seedOverrideFor(legacy, 4) === 0x1234, "잘못된 시드가 기록을 지웠습니다.");
});

await check("relic-offers", () => {
  const state = { picks: [] };
  const pool = unlockedRelicIds(99);
  for (let day = 2; day <= 14; day += 1) {
    const plain = offerRunUpgrades({ campaignId, day, state });
    const empty = offerRunUpgrades({ campaignId, day, state, relicPool: [] });
    assert(plain.join() === empty.join(), `day ${day}: 빈 유물 풀이 예전 제시를 바꿉니다.`);
    const withPool = offerRunUpgrades({ campaignId, day, state, relicPool: pool });
    assert(withPool.join() === offerRunUpgrades({ campaignId, day, state, relicPool: pool }).join(), `day ${day} 제시가 결정론적이지 않습니다.`);
    const relics = withPool.filter((id) => RELIC_IDS.includes(id));
    if (TREASURE_DAYS.includes(day)) {
      assert(relics.length > 0, `보물 상자 날 ${day}에 유물이 없습니다.`);
      if (day < 8) {
        const legendary = relics.filter((id) => RUN_UPGRADE_CATALOG.find((card) => card.cardId === id).rarity === "legendary");
        assert(legendary.length === 0, `day ${day}에 전설 유물이 나왔습니다.`);
      }
    } else {
      assert(relics.length === 0 && withPool.join() === plain.join(), `평일 ${day}에 유물이 나왔습니다.`);
    }
  }
  const owned = offerRunUpgrades({ campaignId, day: 4, state: { picks: [] }, relicPool: pool, ownedRelicIds: pool });
  assert(owned.every((id) => !RELIC_IDS.includes(id)), "이미 가진 유물이 다시 나왔습니다.");
});

await check("effect-aggregation", () => {
  const extensions = {
    [RUN_UPGRADE_NAMESPACE]: { picks: [
      { day: 2, cardId: "card.signboard" },
      { day: 3, cardId: "card.warm_tea" },
      { day: 4, cardId: "relic.brass_bell" },
      { day: 5, cardId: "card.signboard" },
    ] },
    [ROGUELITE_NAMESPACE]: {
      ...rogueliteRecordForNewRun({ seed: 1, legacy: emptyLegacyProgress() }),
      incidents: [{ day: 6, incidentId: "incident.alley_festival", optionId: "stall" }],
    },
  };
  const noDay = aggregateRunUpgradeEffects(extensions);
  const day6 = aggregateRunUpgradeEffects(extensions, { day: 6 });
  const day7 = aggregateRunUpgradeEffects(extensions, { day: 7 });
  assert(day6.guestCountBonus === noDay.guestCountBonus + 3, "그날 고른 사건 효과가 더해지지 않았습니다.");
  assert(day7.guestCountBonus === noDay.guestCountBonus, "사건 효과가 다음 날까지 남았습니다.");
  const allZero = aggregateRunUpgradeEffects({});
  assert(Object.values(allZero).every((value) => value === 0), "빈 기록인데 효과가 있습니다.");
  const spice = aggregateRunUpgradeEffects({
    [ROGUELITE_NAMESPACE]: rogueliteRecordForNewRun({ seed: 1, legacy: { ...emptyLegacyProgress(), renown: 99, selectedPerkId: "perk.heirloom_spices" } }),
  });
  assert(spice.dishQualityBonus > 0, "시작 유물 특전이 효과에 반영되지 않았습니다.");
  return `hall picks → guests +${noDay.guestCountBonus}`;
});

await check("price-formula-unchanged-without-bonus", () => {
  const zero = aggregateRunUpgradeEffects({});
  for (const menuPriceG of [20, 45, 70, 133]) {
    for (let prior = 0; prior < 6; prior += 1) {
      const before = calculateSalePriceG({ menuPriceG, priorSameRecipeSalesToday: prior });
      const after = calculateSalePriceG({ menuPriceG, priorSameRecipeSalesToday: prior, upgradeEffects: zero });
      assert(before === after, `${menuPriceG}G ${prior}번째 판매 값이 바뀌었습니다: ${before} → ${after}`);
    }
  }
});

function incidentStore({ extensions = {}, day = null, reputation = 50, campaign: campaignIdOverride = campaignId } = {}) {
  const recipes = json("data/recipes.json").recipes;
  const facilities = json("data/upgrades.json").facilities;
  const progression = createProgressionState({ unlockCatalog: createUnlockCatalog({ recipes, facilities }) });
  // 사건은 지도의 소문 칸에서만 일어나므로, 그 날 소문 칸이 있는 날을 고른다.
  const route = routeFor(campaignIdOverride);
  const incidentDay = day ?? INCIDENT_DAYS.find((candidate) => {
    const incident = INCIDENT_CATALOG.find((entry) => entry.incidentId === offerIncident({ campaignId: campaignIdOverride, day: candidate }));
    return incident.options.some((option) => option.reputationDelta !== 0) &&
      route.days[candidate - 1].nodes.some((node) => node.type === "event");
  });
  return new GameStore({
    revision: 0,
    generationId: 1,
    runtimePhase: "PLANNING",
    campaign: { campaignId: campaignIdOverride, day: incidentDay, terminalResult: null, ...createReputationCampaignFields(reputation) },
    progression,
    extensions,
  });
}

await check("incident-command-path", async () => {
  // 예전 세이브처럼 extensions.roguelite가 없는 상태에서도 고를 수 있어야 한다.
  const store = incidentStore({ extensions: { [RUN_UPGRADE_NAMESPACE]: { picks: [] } } });
  const bus = new CommandBus({ store });
  const system = registerRogueliteSystem(bus);
  const day = store.getSnapshot().campaign.day;
  assert(!projectIncident(store.getSnapshot()).pendingPick, "지도에서 소문 칸을 고르기 전에 사건이 떴습니다.");
  const eventNode = routeFor(campaignId).days[day - 1].nodes.find((node) => node.type === "event");
  const routed = await system.pickRoute({
    commandId: "qa:roguelite:route-event",
    expectedRevision: store.revision,
    generationId: store.generationId,
    issuedAtSimulationMs: 0,
    payload: { day, nodeId: eventNode.nodeId },
  });
  assert(routed.ok, `소문 칸을 고르지 못했습니다: ${routed.code}`);
  const view = projectIncident(store.getSnapshot());
  assert(view.pendingPick && view.incident, "소문 칸을 골랐는데 고를 사건이 없습니다.");
  const envelope = (payload, suffix) => ({
    commandId: `qa:roguelite:${suffix}`,
    expectedRevision: store.revision,
    generationId: store.generationId,
    issuedAtSimulationMs: 0,
    payload: { day, ...payload },
  });
  const other = INCIDENT_CATALOG.find((incident) => incident.incidentId !== view.incident.incidentId);
  const wrongIncident = await system.pickIncident(envelope({ incidentId: other.incidentId, optionId: other.options[0].optionId }, "wrong"));
  assert(!wrongIncident.ok && wrongIncident.code === "INCIDENT_NOT_TODAY", `다른 사건을 받아들였습니다: ${wrongIncident.code}`);
  const wrongOption = await system.pickIncident(envelope({ incidentId: view.incident.incidentId, optionId: "nope" }, "option"));
  assert(!wrongOption.ok && wrongOption.code === "INCIDENT_OPTION_UNKNOWN", `없는 선택지를 받아들였습니다: ${wrongOption.code}`);
  const option = view.incident.options.find((candidate) => candidate.reputationDelta !== 0);
  const before = store.getSnapshot().campaign.reputation;
  const accepted = await system.pickIncident(envelope({ incidentId: view.incident.incidentId, optionId: option.optionId }, "pick"));
  assert(accepted.ok, `사건 선택이 실패했습니다: ${accepted.code}`);
  const after = store.getSnapshot();
  assert(after.campaign.reputation === before + option.reputationDelta, "평판 변화가 반영되지 않았습니다.");
  assert(after.campaign.processedCauseIds.includes(`roguelite:incident:${day}`), "평판 원인 기록이 없습니다.");
  assert(after.extensions[RUN_UPGRADE_NAMESPACE].picks.length === 0, "다른 확장 기록을 건드렸습니다.");
  assert(validateRogueliteState(after.extensions[ROGUELITE_NAMESPACE]).ok, "기록된 로그라이트 상태가 유효하지 않습니다.");
  const again = await system.pickIncident(envelope({ incidentId: view.incident.incidentId, optionId: option.optionId }, "again"));
  assert(!again.ok && again.code === "INCIDENT_ALREADY_PICKED", `같은 날 두 번 골랐습니다: ${again.code}`);
  assert(!projectIncident(after).pendingPick && projectIncident(after).pickedOption?.optionId === option.optionId,
    "고른 뒤 상태가 남았습니다.");
  return `${view.incident.incidentId}/${option.optionId} rep ${before}→${after.campaign.reputation}`;
});

await check("old-save-compatibility", () => {
  const oldExtensions = { [RUN_UPGRADE_NAMESPACE]: { picks: [{ day: 2, cardId: "card.signboard" }] } };
  for (let day = 2; day <= 14; day += 1) {
    const state = oldExtensions[RUN_UPGRADE_NAMESPACE];
    assert(offerRunUpgrades({ campaignId, day, state }).every((id) => !RELIC_IDS.includes(id)), "예전 세이브에 유물이 나왔습니다.");
  }
  const effects = aggregateRunUpgradeEffects(oldExtensions, { day: 5 });
  assert(effects.guestCountBonus === 1, `예전 세이브 카드 효과가 다릅니다: ${effects.guestCountBonus}`);
  const view = projectIncident({ runtimePhase: "PLANNING", campaign: { campaignId, day: 2, terminalResult: null }, extensions: oldExtensions });
  assert(view.seed === null || view.seed === undefined || Number.isInteger(view.seed), "예전 세이브 투영이 깨졌습니다.");
  const balance = json("data/balance.json");
  assert(applyPerkToBalance(balance, null) === balance, "특전이 없으면 밸런스가 그대로여야 합니다.");
});

await check("score-and-legacy", () => {
  const victory = computeRunScore({
    terminalResult: { type: "VICTORY", days: 14, debtG: 0, reputation: 72, cashG: 400 },
    startDebtG: 2800,
    soldTotal: 300,
    challengeLevel: 2,
  });
  assert(victory.multiplierPercent === 150 && victory.score === Math.floor(victory.baseScore * 1.5), "도전 배율이 다릅니다.");
  const loss = computeRunScore({ terminalResult: { type: "BANKRUPT", days: 6, debtG: 2600, reputation: 38, cashG: 0 }, startDebtG: 2800, soldTotal: 60 });
  assert(loss.renown >= 1 && loss.renown < victory.renown, "진 판도 명성을 조금은 받아야 합니다.");

  let progress = emptyLegacyProgress();
  const first = recordLegacyRun(progress, { runId: 1, scoreResult: victory, victory: true, seed: 7 });
  assert(first.recorded && first.progress.renown === victory.renown, "판 기록이 명성에 더해지지 않았습니다.");
  const duplicate = recordLegacyRun(first.progress, { runId: 1, scoreResult: victory, victory: true });
  assert(!duplicate.recorded && duplicate.progress.renown === victory.renown, "같은 판을 두 번 셌습니다.");
  assert(newlyReachedSteps(0, LEGACY_TRACK[0].renown).length === 1, "해금 단계 계산이 다릅니다.");
  progress = selectLegacyPerk(first.progress, "perk.dragon");
  assert(progress.selectedPerkId === null || unlockedPerkIds(progress.renown).includes(progress.selectedPerkId), "없는 특전을 골랐습니다.");
  const locked = rogueliteRecordForNewRun({ seed: 1, legacy: { ...emptyLegacyProgress(), selectedPerkId: "perk.regulars" } });
  assert(locked.perkId === null, "열리지 않은 특전이 적용됐습니다.");

  const storage = new InMemoryStorage();
  const key = legacyStorageKey(2);
  assert(key !== legacyStorageKey(1), "슬롯별 명성 키가 같습니다.");
  writeLegacyProgress(storage, first.progress, key);
  assert(readLegacyProgress(storage, key).renown === first.progress.renown, "명성 기록을 다시 읽지 못했습니다.");
  storage.setItem(key, "{not json");
  assert(readLegacyProgress(storage, key).renown === 0, "깨진 기록에서 기본값으로 돌아가지 않았습니다.");
  storage.setItem(key, JSON.stringify({ renown: -5, runs: "x", recordedRunIds: "bad" }));
  const repaired = readLegacyProgress(storage, key);
  assert(repaired.renown === 0 && repaired.runs === 0 && Array.isArray(repaired.recordedRunIds), "이상한 값을 걸러내지 못했습니다.");
  return `victory L2 ${victory.score}pts/+${victory.renown}, loss +${loss.renown}`;
});

// --- 경로 지도 ----------------------------------------------------------------
await check("route-map-shape", () => {
  const types = new Set(ROUTE_NODE_CATALOG.map((entry) => entry.type));
  for (const type of ROUTE_LEGEND_ORDER) assert(types.has(type), `범례의 ${type}가 카탈로그에 없습니다.`);
  for (const entry of ROUTE_NODE_CATALOG) {
    assert(entry.risk >= 0 && entry.risk <= 3 && entry.reward >= 0 && entry.reward <= 3, `${entry.type} 눈금이 0~3 밖입니다.`);
    for (const field of Object.keys(entry.effects)) {
      assert(Object.hasOwn(aggregateRunUpgradeEffects({}), field), `${entry.type}의 효과 ${field}가 효과 합계에 없습니다.`);
    }
  }
  let elites = 0;
  let maxWidth = 0;
  const seen = new Set();
  for (let index = 0; index < 300; index += 1) {
    const id = `campaign.route-check.${index}`;
    const route = generateRoute(id);
    assert(JSON.stringify(route) === JSON.stringify(generateRoute(id)), `${id} 지도가 결정론적이지 않습니다.`);
    seen.add(JSON.stringify(route.days.map((day) => day.nodes.map((node) => node.type))));
    assert(route.days.length === ROUTE_DAYS, "지도 날짜 수가 다릅니다.");
    assert(route.days[0].nodes.length === 1 && route.days[0].nodes[0].type === "start", "1일차가 개업 한 칸이 아닙니다.");
    assert(route.days[13].nodes.length === 1 && route.days[13].nodes[0].type === "boss", "14일차가 결산의 날 한 칸이 아닙니다.");
    for (const { day, nodes } of route.days) {
      maxWidth = Math.max(maxWidth, nodes.length);
      assert(nodes.length >= 1 && nodes.length <= 4, `${id} ${day}일차 칸 수 ${nodes.length}`);
      if (ROUTE_TREASURE_DAYS.includes(day)) assert(nodes.every((node) => node.type === "treasure"), `${day}일차가 보물 상자 줄이 아닙니다.`);
      if (nodes.length === 1) assert(nodes[0].type !== "elite", `${id} ${day}일차 피할 수 없는 엘리트`);
      if (nodes.length >= 2 && day > 1 && day < ROUTE_DAYS && !ROUTE_TREASURE_DAYS.includes(day)) {
        assert(new Set(nodes.map((node) => node.type)).size >= 2, `${id} ${day}일차 칸이 모두 같은 종류입니다.`);
      }
      for (const node of nodes) {
        if (node.type === "elite") {
          elites += 1;
          assert(ROUTE_ELITE_DAYS.includes(day), `${id} 엘리트가 ${day}일차에 있습니다.`);
        }
        if (day < ROUTE_DAYS) assert(node.next.length > 0, `${id} ${node.nodeId}에서 이어지는 칸이 없습니다.`);
        if (day > 1) {
          const parents = route.days[day - 2].nodes.filter((parent) => parent.next.includes(node.nodeId));
          assert(parents.length > 0, `${id} ${node.nodeId}로 오는 길이 없습니다.`);
          if (node.type === "elite" || node.type === "rest") {
            assert(parents.every((parent) => parent.type !== node.type), `${id} ${node.type}가 연달아 나옵니다.`);
          }
        }
        for (const nextId of node.next) assert(findRouteNode(route, nextId)?.day === day + 1, `${id} ${node.nodeId}→${nextId}`);
      }
      // 선이 엇갈리지 않는다.
      const edges = nodes.flatMap((node) => node.next.map((nextId) => [node.slot, findRouteNode(route, nextId).slot]));
      if (day > 1 && day < ROUTE_DAYS - 1) {
        for (const [a, b] of edges) for (const [c, d] of edges) assert(!((a < c && b > d) || (a > c && b < d)), `${id} ${day}일차 선이 엇갈립니다.`);
      }
    }
    assert(route.days.some(({ nodes }) => nodes.some((node) => node.type === "elite")), `${id}에 엘리트가 없습니다.`);
    assert(route.days[12].nodes.some((node) => node.type === "rest"), `${id} 13일차에 정비 칸이 없습니다.`);
  }
  assert(seen.size >= 290, `판마다 지도가 달라야 합니다(서로 다른 지도 ${seen.size}/300).`);
  return `300 maps, ${seen.size} distinct, avg elites ${(elites / 300).toFixed(1)}, max width ${maxWidth}`;
});

function routeExtensions(routePicks, extra = {}) {
  return {
    [RUN_UPGRADE_NAMESPACE]: { picks: [] },
    [ROGUELITE_NAMESPACE]: { ...rogueliteRecordForNewRun({ seed: 1, legacy: { ...emptyLegacyProgress(), renown: 99 }, seasonId: null }), routePicks, ...extra },
  };
}

await check("route-effects-apply", () => {
  const base = aggregateRunUpgradeEffects(routeExtensions([]), { day: 5 });
  const festival = aggregateRunUpgradeEffects(routeExtensions([{ day: 5, nodeId: "d5s0", type: "festival" }]), { day: 5 });
  const festivalType = getRouteNodeType("festival");
  assert(festival.guestCountBonus === base.guestCountBonus + festivalType.effects.guestCountBonus &&
    festival.patienceBonusMs === base.patienceBonusMs + festivalType.effects.patienceBonusMs, "축제 칸 효과가 오늘 효과에 없습니다.");
  const nextDay = aggregateRunUpgradeEffects(routeExtensions([{ day: 5, nodeId: "d5s0", type: "festival" }]), { day: 6 });
  assert(nextDay.guestCountBonus === base.guestCountBonus, "칸 효과가 다음 날까지 남았습니다.");
  // 장날: 시장값이 실제로 내려간다(장부와 원가도 같은 값).
  const market = routeExtensions([{ day: 3, nodeId: "d3s1", type: "market" }]);
  const bonus = marketPriceBonusBpFor(market, 3);
  assert(bonus === getRouteNodeType("market").effects.marketPriceBonusBp && bonus < 0, `장날 시장값 보정이 ${bonus}입니다.`);
  assert(marketPriceBonusBpFor(market, 4) === 0 && marketPriceBonusBpFor({}, 3) === 0, "장날이 아닌데 시장값이 바뀝니다.");
  assert(effectiveMarketUnitPriceG(20, bonus) < 20 && effectiveMarketUnitPriceG(20, 0) === 20 && effectiveMarketUnitPriceG(1, -5_000) === 1,
    "할인된 개당 값 계산이 다릅니다.");
  const marketState = { day: 3, purchaseLimitQuantity: 40, purchasedQuantity: 0, offers: [{
    offerId: "market:3:ingredient.qa", ingredientId: "ingredient.qa", generatedDay: 3, basePriceG: 20, priceDeltaPercent: 0,
    unitPriceG: 20, initialQuantity: 5, availableQuantity: 5, quality: 50,
  }] };
  const projected = projectMarket(marketState, null, { priceBonusBp: bonus }).offers[0];
  assert(projected.unitPriceG === effectiveMarketUnitPriceG(20, bonus) && projected.baseUnitPriceG === 20, "시장 화면 값에 할인이 없습니다.");
  // 엘리트: 다음 날 3택1이 유물로 바뀐다.
  const elite = routeExtensions([{ day: 5, nodeId: "d5s0", type: "elite" }]);
  const offerFor = (extensions, day) => projectRunUpgrades({ runtimePhase: "PLANNING", campaign: { campaignId, day, terminalResult: null }, extensions });
  const after = offerFor(elite, 6);
  const plain = offerFor(routeExtensions([{ day: 5, nodeId: "d5s0", type: "service" }]), 6);
  assert(after.offers.some((offer) => RELIC_IDS.includes(offer.cardId)), "엘리트 다음 날 유물이 나오지 않았습니다.");
  assert(plain.offers.every((offer) => !RELIC_IDS.includes(offer.cardId)), "평범한 날 다음에 유물이 나왔습니다.");
  assert(offerFor({ [RUN_UPGRADE_NAMESPACE]: { picks: [] } }, 6).offers.every((offer) => !RELIC_IDS.includes(offer.cardId)),
    "예전 저장(유물 풀 없음)에 유물이 나왔습니다.");
  return `festival guests +${festivalType.effects.guestCountBonus}, market ${bonus / 100}%`;
});

await check("route-command-path", async () => {
  const store = incidentStore({ day: 2, extensions: routeExtensions([]) });
  const bus = new CommandBus({ store });
  const system = registerRogueliteSystem(bus);
  const route = routeFor(campaignId);
  const envelope = (payload, suffix) => ({
    commandId: `qa:route:${suffix}`,
    expectedRevision: store.revision,
    generationId: store.generationId,
    issuedAtSimulationMs: 0,
    payload,
  });
  const view = projectRoute(store.getSnapshot());
  assert(view.pendingPick && view.reachableNodeIds.length === route.days[1].nodes.length, "2일차에 고를 칸이 다 열려 있지 않습니다.");
  const wrongDay = await system.pickRoute(envelope({ day: 3, nodeId: route.days[2].nodes[0].nodeId }, "wrong-day"));
  assert(!wrongDay.ok && wrongDay.code === "ROUTE_DAY_MISMATCH", `다른 날 칸을 받았습니다: ${wrongDay.code}`);
  const notToday = await system.pickRoute(envelope({ day: 2, nodeId: route.days[2].nodes[0].nodeId }, "not-today"));
  assert(!notToday.ok && notToday.code === "ROUTE_NODE_UNREACHABLE", `다른 날 줄의 칸을 받았습니다: ${notToday.code}`);
  const first = route.days[1].nodes[0];
  const picked = await system.pickRoute(envelope({ day: 2, nodeId: first.nodeId }, "pick"));
  assert(picked.ok, `칸을 고르지 못했습니다: ${picked.code}`);
  const after = store.getSnapshot();
  assert(readRoutePicks(after.extensions).length === 1 && readRoutePicks(after.extensions)[0].type === first.type, "고른 칸이 기록되지 않았습니다.");
  assert(validateRogueliteState(after.extensions[ROGUELITE_NAMESPACE]).ok, "기록된 로그라이트 상태가 유효하지 않습니다.");
  assert(!projectRoute(after).pendingPick && projectRoute(after).currentNodeId === first.nodeId, "고른 뒤에도 고르라고 합니다.");
  const again = await system.pickRoute(envelope({ day: 2, nodeId: route.days[1].nodes.at(-1).nodeId }, "again"));
  assert(!again.ok && again.code === "ROUTE_ALREADY_PICKED", `같은 날 두 번 골랐습니다: ${again.code}`);
  // 다음 날에는 고른 칸에서 이어지는 칸만 고를 수 있다.
  const reachable = reachableRouteNodes(route, readRoutePicks(after.extensions), 3).map((node) => node.nodeId);
  assert(reachable.length > 0 && reachable.every((nodeId) => first.next.includes(nodeId)), "다음 날 고를 수 있는 칸이 길과 다릅니다.");
  // 정비 칸은 고르는 즉시 평판이 오른다.
  const restCampaign = Array.from({ length: 400 }, (_unused, index) => `campaign.qa-rest.${index}`)
    .find((id) => routeFor(id).days.some(({ day, nodes }) => day >= 5 && nodes.some((node) => node.type === "rest")));
  const restDay = routeFor(restCampaign).days.find(({ day, nodes }) => day >= 5 && nodes.some((node) => node.type === "rest"));
  const restStore = incidentStore({ day: restDay.day, extensions: routeExtensions([]), campaign: restCampaign });
  const restSystem = registerRogueliteSystem(new CommandBus({ store: restStore }));
  const before = restStore.getSnapshot().campaign.reputation;
  const restPicked = await restSystem.pickRoute({
    commandId: "qa:route:rest", expectedRevision: restStore.revision, generationId: restStore.generationId, issuedAtSimulationMs: 0,
    payload: { day: restDay.day, nodeId: restDay.nodes.find((node) => node.type === "rest").nodeId },
  });
  assert(restPicked.ok, `정비 칸을 고르지 못했습니다: ${restPicked.code}`);
  const restAfter = restStore.getSnapshot().campaign;
  assert(restAfter.reputation === before + getRouteNodeType("rest").reputationDelta, "정비 칸 평판이 반영되지 않았습니다.");
  assert(restAfter.processedCauseIds.includes(`roguelite:route:${restDay.day}`), "정비 칸 평판 원인 기록이 없습니다.");
  return `${first.nodeId}(${first.type}) → ${reachable.join("/")}`;
});

await check("route-old-save-gets-a-map", async () => {
  // 예전 저장: extensions.roguelite도 routePicks도 없다. 불러오면 같은 지도가 생기고 그날 줄 전체에서 고른다.
  const store = incidentStore({ day: 6, extensions: { [RUN_UPGRADE_NAMESPACE]: { picks: [{ day: 2, cardId: "card.signboard" }] } } });
  const view = projectRoute(store.getSnapshot());
  const route = routeFor(campaignId);
  assert(view.pendingPick && view.reachableNodeIds.length === route.days[5].nodes.length, "예전 저장에 지도가 생기지 않았습니다.");
  assert(view.takenNodeIds.length === 1 && view.takenNodeIds[0] === route.days[0].nodes[0].nodeId, "예전 저장의 걸어온 길이 이상합니다.");
  const system = registerRogueliteSystem(new CommandBus({ store }));
  const picked = await system.pickRoute({
    commandId: "qa:route:old", expectedRevision: store.revision, generationId: store.generationId, issuedAtSimulationMs: 0,
    payload: { day: 6, nodeId: route.days[5].nodes.at(-1).nodeId },
  });
  assert(picked.ok, `예전 저장에서 칸을 고르지 못했습니다: ${picked.code}`);
  const state = store.getSnapshot().extensions[ROGUELITE_NAMESPACE];
  assert(validateRogueliteState(state).ok && state.relicPool.length === 0 && state.routePicks.length === 1,
    "예전 저장에 만든 기록이 빈 유물 풀 + 고른 칸 하나가 아닙니다.");
  assert(store.getSnapshot().extensions[RUN_UPGRADE_NAMESPACE].picks.length === 1, "카드 기록을 건드렸습니다.");
  // 1일차는 고르지 않는다(첫날 흐름을 막지 않음).
  const dayOne = projectRoute({ runtimePhase: "PLANNING", campaign: { campaignId, day: 1, terminalResult: null }, extensions: {} });
  assert(!dayOne.pendingPick && dayOne.currentNodeId === route.days[0].nodes[0].nodeId, "1일차에 칸을 고르라고 합니다.");
  // 고친 기록은 거부한다.
  const forged = { ...state, routePicks: [{ day: 6, nodeId: "d7s0", type: "elite" }] };
  assert(!validateRogueliteState(forged).ok, "날짜가 맞지 않는 칸 기록을 받아들였습니다.");
});

// --- 밸런스: 로그라이트가 도전 단계를 무너뜨리지 않고, 사건 선택지가 한쪽으로 쏠리지 않는다.
const content = await loadContent();
const seeds = [1, 2, 3, 4, 5, 6];
const bestWin = (rows, skill) => Math.max(...rows.filter((row) => row.skill === skill).map((row) => row.winRate));

await check("veteran-does-not-trivialize-top-challenge", () => {
  const veteran = { legacy: { renown: 99, selectedPerkId: "perk.nest_egg" } };
  const rows = runMatrix(content, { seeds, overrides: { ...challengeSimOverrides(content.balance, MAX_CHALLENGE_LEVEL), ...veteran } });
  const steady = bestWin(rows, "steady");
  const expert = bestWin(rows, "expert");
  assert(steady <= 0.5, `해금을 다 연 steady가 최고 단계를 ${Math.round(steady * 100)}% 이깁니다.`);
  assert(expert >= 0.5, `해금을 다 연 expert도 최고 단계를 ${Math.round(expert * 100)}%밖에 못 이깁니다.`);
  return `L${MAX_CHALLENGE_LEVEL} veteran steady ${Math.round(steady * 100)}% / expert ${Math.round(expert * 100)}%`;
});

await check("incident-options-are-close-calls", () => {
  const net = (overrides, skill) => {
    let total = 0;
    let count = 0;
    for (const seed of seeds) {
      // 두 주력 메뉴(마진 좋은 둘 고정, 제일 좋은 요리 + 오늘의 입맛)로 잰다(r11, docs/roguelite-plan.md 15절).
      for (const menuStrategy of ["topTwo", "craving"]) {
        const run = simulateCampaign({ content, skill: SKILL_PROFILES[skill], menuStrategy, cardPriority: "greedyGuests", seed, overrides });
        total += run.finalCashG - run.finalDebtG;
        count += 1;
      }
    }
    return total / count;
  };
  let widest = 0;
  for (const incident of INCIDENT_CATALOG) {
    for (const skill of ["casual", "steady"]) {
      // 지도 없이(매일 사건) 재야 모든 사건이 모든 시드에 나온다.
      const [a, b] = incident.options.map((option) => net({ route: false, incidentChoices: { [incident.incidentId]: option.optionId } }, skill));
      widest = Math.max(widest, Math.abs(a - b));
      assert(Math.abs(a - b) <= 150, `${incident.incidentId} (${skill}) 선택지 차이가 ${Math.round(a - b)}G입니다.`);
    }
  }
  return `widest gap ${Math.round(widest)}G`;
});

await check("losing-runs-still-earn-renown", () => {
  const renowns = [];
  for (const seed of seeds) {
    const run = simulateCampaign({ content, skill: SKILL_PROFILES.casual, menuStrategy: "rotate", cardPriority: "greedyGuests", seed,
      overrides: challengeSimOverrides(content.balance, 2) });
    if (run.victory) continue;
    const scoreResult = computeRunScore({
      terminalResult: { type: run.bankrupt ? "BANKRUPT" : "GOAL_NOT_MET", days: run.days, debtG: run.finalDebtG, reputation: run.finalReputation, cashG: run.finalCashG },
      startDebtG: content.balance.campaign.startDebtG,
      soldTotal: run.soldTotal,
      challengeLevel: 2,
    });
    renowns.push(scoreResult.renown);
  }
  assert(renowns.length > 0, "진 판이 없어 확인할 수 없습니다.");
  const average = renowns.reduce((sum, value) => sum + value, 0) / renowns.length;
  assert(average >= 4, `진 판 평균 명성이 ${average.toFixed(1)}입니다(첫 해금 ${LEGACY_TRACK[0].renown}).`);
  return `casual L2 losses avg +${average.toFixed(1)} renown`;
});

await check("route-risk-versus-safety", () => {
  // 대담한 길(엘리트·축제)은 손이 빠를수록, 안전한 길(정비·장날)은 손이 느릴수록 낫다.
  // 사건이 20종이라 판마다 만나는 사건이 크게 갈린다. 6판으로는 사건 운이 길 차이를 덮으니 24판 평균을 본다.
  const routeSeeds = Array.from({ length: 24 }, (_, index) => index + 1);
  const net = (skill, routePolicy, level) => {
    let total = 0;
    let count = 0;
    for (const seed of routeSeeds) {
      for (const menuStrategy of Object.keys(MENU_STRATEGIES)) {
        const run = simulateCampaign({ content, skill: SKILL_PROFILES[skill], menuStrategy, cardPriority: "greedyGuests", seed,
          overrides: { ...challengeSimOverrides(content.balance, level), routePolicy } });
        total += run.finalCashG - run.finalDebtG + run.finalReputation * 10;
        count += 1;
      }
    }
    return total / count;
  };
  const lines = [];
  for (const level of [0, 3]) {
    const casual = net("casual", "safe", level) - net("casual", "bold", level);
    const expert = net("expert", "bold", level) - net("expert", "safe", level);
    lines.push(`L${level} casual safe ${casual >= 0 ? "+" : ""}${Math.round(casual)}, expert bold ${expert >= 0 ? "+" : ""}${Math.round(expert)}`);
    assert(casual > 0, `L${level} 처음 하는 사람에게 안전한 길이 대담한 길보다 못합니다(${Math.round(casual)}).`);
    assert(expert > 0, `L${level} 잘하는 사람에게 대담한 길이 안전한 길보다 못합니다(${Math.round(expert)}).`);
  }
  return lines.join("; ");
});

// ── r12-content: 이번 철과 장날 특가 ──
await check("season-is-seeded-saved-and-first-run-has-none", () => {
  const legacy = { renown: 0, selectedPerkId: null };
  assert(rogueliteRecordForNewRun({ seed: LEGACY_FIXED_SEED, legacy }).seasonId === undefined, "첫 판(고정 시드)에 철이 붙었습니다.");
  const seen = new Set();
  for (let seed = 1; seed <= 48; seed += 1) {
    const record = rogueliteRecordForNewRun({ seed, legacy });
    assert(record.seasonId === seasonIdForSeed(seed) && record.seasonId === rogueliteRecordForNewRun({ seed, legacy }).seasonId,
      `시드 ${seed}의 철이 매번 다릅니다.`);
    assert(validateRogueliteState(record).ok, `시드 ${seed} 기록이 규칙에 맞지 않습니다.`);
    assert(readRunSeason({ [ROGUELITE_NAMESPACE]: record })?.seasonId === record.seasonId, `시드 ${seed}의 철을 읽지 못합니다.`);
    seen.add(record.seasonId);
  }
  assert(seen.size >= 8, `48판에 철이 ${seen.size}가지뿐입니다.`);
  const bad = { ...rogueliteRecordForNewRun({ seed: 5, legacy }), seasonId: "season.nope" };
  assert(!validateRogueliteState(bad).ok, "모르는 철을 받아들였습니다.");
  return `${seen.size}/${SEASON_CATALOG.length} seasons in 48 seeds`;
});

await check("market-day-deal-is-stable-and-applies-only-on-market-days", () => {
  const legacy = { renown: 0, selectedPerkId: null };
  const seed = Array.from({ length: 48 }, (_unused, index) => index + 1).find((value) => seasonIdForSeed(value));
  const record = rogueliteRecordForNewRun({ seed, legacy });
  const season = readRunSeason({ [ROGUELITE_NAMESPACE]: record });
  const pool = new Set(SEASON_CATALOG.map((entry) => entry.ingredientId));
  const deals = new Set();
  for (let day = 1; day <= ROUTE_DAYS; day += 1) {
    const deal = marketDealIngredientId({ [ROGUELITE_NAMESPACE]: record }, day);
    assert(pool.has(deal) && deal === marketDealIngredientId({ [ROGUELITE_NAMESPACE]: record }, day), `${day}일차 특가가 흔들립니다.`);
    deals.add(deal);
    const withType = (type, seedValue = seed) => ({ [ROGUELITE_NAMESPACE]: { ...record, seed: seedValue, routePicks: [{ day, nodeId: "r12", type }] } });
    const onMarket = marketPriceBonusBpForIngredient(withType("market"), day, deal);
    const noDeal = marketPriceBonusBpForIngredient(withType("market", null), day, deal);
    assert(onMarket - noDeal === MARKET_DEAL_RULES.discountBp, `${day}일차 장날 특가가 ${onMarket - noDeal}bp로 붙습니다.`);
    const onRest = marketPriceBonusBpForIngredient(withType("rest"), day, deal);
    assert(onRest === marketPriceBonusBpForIngredient(withType("rest", null), day, deal), `${day}일차 장날이 아닌데 특가가 붙습니다.`);
  }
  assert(marketDealIngredientId({ [ROGUELITE_NAMESPACE]: rogueliteRecordForNewRun({ seed: LEGACY_FIXED_SEED, legacy }) }, 3) === null,
    "철이 없는 판에 특가가 붙었습니다.");
  assert(deals.size >= 4, `14일 동안 특가 재료가 ${deals.size}가지뿐입니다.`);
  return `season ${season.seasonId}, ${deals.size} different deals over ${ROUTE_DAYS} days`;
});
// ── r12-content end ──

const passed = results.filter(Boolean).length;
console.log(`Roguelite validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
