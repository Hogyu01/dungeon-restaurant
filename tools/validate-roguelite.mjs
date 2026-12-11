#!/usr/bin/env node
// 로그라이트 요소: 판 시드, 유물·세트, 갈림길 사건, 명성 해금, 판 점수, 예전 세이브 호환, 밸런스 범위를 확인한다.
import { readFileSync } from "node:fs";

import { CommandBus } from "../js/core/command-bus.js";
import { GameStore } from "../js/core/store.js";
import { calculateSalePriceG } from "../js/domain/direct-service.js";
import { createReputationCampaignFields } from "../js/domain/reputation.js";
import {
  aggregateRunUpgradeEffects,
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
  readLegacyProgress,
  recordLegacyRun,
  registerRogueliteSystem,
  rememberSeedOverride,
  ROGUELITE_NAMESPACE,
  rogueliteRecordForNewRun,
  seedOverrideFor,
  selectLegacyPerk,
  TREASURE_DAYS,
  unlockedPerkIds,
  unlockedRelicIds,
  validateRogueliteState,
  writeLegacyProgress,
} from "../js/domain/roguelite.js";
import { createProgressionState, createUnlockCatalog } from "../js/domain/unlocks.js";
import { InMemoryStorage } from "../js/infrastructure/storage-adapter.js";
import { challengeSimOverrides, MAX_CHALLENGE_LEVEL } from "../js/domain/challenge.js";
import { loadContent, runMatrix, simulateCampaign, SKILL_PROFILES } from "./balance-sim.mjs";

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
    assert(incident.options.length === 2, `${incident.incidentId} 선택지가 2개가 아닙니다.`);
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

function incidentStore({ extensions = {}, day = null, reputation = 50 } = {}) {
  const recipes = json("data/recipes.json").recipes;
  const facilities = json("data/upgrades.json").facilities;
  const progression = createProgressionState({ unlockCatalog: createUnlockCatalog({ recipes, facilities }) });
  const incidentDay = day ?? INCIDENT_DAYS.find((candidate) => {
    const incident = INCIDENT_CATALOG.find((entry) => entry.incidentId === offerIncident({ campaignId, day: candidate }));
    return incident.options.some((option) => option.reputationDelta !== 0);
  });
  return new GameStore({
    revision: 0,
    generationId: 1,
    runtimePhase: "PLANNING",
    campaign: { campaignId, day: incidentDay, terminalResult: null, ...createReputationCampaignFields(reputation) },
    progression,
    extensions,
  });
}

await check("incident-command-path", async () => {
  // 예전 세이브처럼 extensions.roguelite가 없는 상태에서도 고를 수 있어야 한다.
  const store = incidentStore({ extensions: { [RUN_UPGRADE_NAMESPACE]: { picks: [] } } });
  const bus = new CommandBus({ store });
  const system = registerRogueliteSystem(bus);
  const view = projectIncident(store.getSnapshot());
  assert(view.pendingPick && view.incident, "준비 단계인데 고를 사건이 없습니다.");
  const day = store.getSnapshot().campaign.day;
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
      for (const menuStrategy of ["topTwo", "rotate"]) {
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
      const [a, b] = incident.options.map((option) => net({ incidentChoices: { [incident.incidentId]: option.optionId } }, skill));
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

const passed = results.filter(Boolean).length;
console.log(`Roguelite validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
