#!/usr/bin/env node
// 시너지와 길 계획(표시 전용 계산): 카드 주제, "함께 쓰면 좋은" 카드, 오늘 켜진 유물, 계열 진척,
// 지도 칸에서 켜지는 보유 카드, 계획한 길과 앞길 최대 셈을 확인한다.
import { isCalmRouteType } from "../js/domain/catch-up.js";
import { generateRoute, reachableRouteNodes, ROUTE_DAYS, ROUTE_TREASURE_DAYS } from "../js/domain/route-map.js";
import {
  aggregateRunUpgradeEffects,
  getRunUpgradeCard,
  ownedCardActivity,
  RUN_UPGRADE_CATALOG,
  RUN_UPGRADE_NAMESPACE,
  tagSetProgress,
} from "../js/domain/run-upgrades.js";
import {
  cardSynergyProfile,
  getSynergyTheme,
  ownedSynergyGroups,
  planRoutePath,
  routeAheadMax,
  routeAheadMaxFrom,
  routeCategoriesOf,
  routeCategoriesWanted,
  routeTypeCardHooks,
  summarizeRoutePath,
  SYNERGY_THEMES,
  synergiesForPick,
} from "../js/domain/run-synergy.js";
import { ROGUELITE_NAMESPACE } from "../js/domain/roguelite.js";

const results = [];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function check(id, execute) {
  try {
    const details = await execute();
    results.push({ id, status: "PASS", details });
  } catch (error) {
    results.push({ id, status: "FAIL", error: error instanceof Error ? error.message : String(error) });
  }
}

const ids = (list) => list.map((entry) => entry.cardId ?? entry);
const themeOf = (result, themeId) => result.find((entry) => entry.themeId === themeId);

await check("every-card-has-known-themes", () => {
  let themed = 0;
  for (const card of RUN_UPGRADE_CATALOG) {
    const profile = cardSynergyProfile(card);
    for (const theme of [...profile.wants, ...profile.gives]) assert(getSynergyTheme(theme), `${card.cardId}: 모르는 주제 ${theme}`);
    if (profile.wants.length + profile.gives.length > 0) themed += 1;
  }
  // 길·사건·빚·계열·판매 순서에 걸린 조건부 카드는 모두 무언가를 원한다. 날짜·재료·하루 첫 접시 조건만 있는 카드는 짝이 없다.
  const unpaired = new Set(["saleIndexBelow", "dishIngredients", "dayAtMost", "dayAtLeast"]);
  for (const card of RUN_UPGRADE_CATALOG) {
    const keyed = (card.hooks ?? []).filter((hook) => hook.per || Object.keys(hook.when ?? {}).some((key) => !unpaired.has(key)));
    if (keyed.some((hook) => (hook.effects ?? []).some((effect) => effect.value > 0))) {
      assert(cardSynergyProfile(card).wants.length > 0, `${card.cardId}: 조건부 카드인데 원하는 주제가 없음`);
    }
  }
  assert(themed >= RUN_UPGRADE_CATALOG.length * 0.75, `주제가 있는 카드가 너무 적음 ${themed}/${RUN_UPGRADE_CATALOG.length}`);
  return `${themed}/${RUN_UPGRADE_CATALOG.length} cards themed, ${SYNERGY_THEMES.length} themes`;
});

await check("known-combos-are-found", () => {
  // 조용한 날 유물끼리, 타이밍 → 완벽 조리, 손님 → 9번째 접시부터, 인내심 → 인내심이 깎이는 유물, 홀 카드 → 홀 문장.
  const calm = synergiesForPick("relic.ember_hearth", ["card.quiet_corner", "relic.neighbor_pot", "card.rope_line"]);
  assert(ids(themeOf(calm, "calm")?.cardIds ?? []).join() === "card.quiet_corner,relic.neighbor_pot", `잔불 화덕 조용한 날 ${JSON.stringify(calm)}`);
  assert(!calm.some((entry) => entry.cardIds.includes("card.rope_line")), "북적이는 날 밧줄은 잔불 화덕과 맞지 않아야 함");
  assert(themeOf(synergiesForPick("relic.golden_ladle", ["card.seasoned_pan"]), "perfect"), "황금 국자 ↔ 무쇠 팬(완벽 조리)");
  assert(themeOf(synergiesForPick("card.seasoned_pan", ["relic.golden_ladle"]), "perfect"), "무쇠 팬 → 황금 국자(주는 쪽에서 봐도)");
  assert(themeOf(synergiesForPick("card.night_ledger", ["card.signboard"]), "volume"), "야간 장부 ↔ 간판(많이 팔기)");
  assert(themeOf(synergiesForPick("relic.brass_bell", ["card.warm_tea"]), "patience"), "황동 초인종 ↔ 보리차(인내심 메우기)");
  assert(!themeOf(synergiesForPick("relic.brass_bell", ["relic.adventurer_banner"]), "patience"), "인내심이 깎이는 둘은 서로 메우지 않음");
  assert(themeOf(synergiesForPick("card.greeter", ["relic.hall_crest"]), "family.hall"), "홀 카드 → 홀 문장");
  assert(themeOf(synergiesForPick("relic.hall_crest", ["card.greeter", "card.tally_sticks"]), "family.hall")?.cardIds.join() === "card.greeter",
    "홀 문장 → 홀 카드만");
  assert(themeOf(synergiesForPick("card.goodwill_jar", ["relic.neighbor_pot"]), "goodwill"), "인심 저금통 ↔ 이웃의 냄비");
  assert(!themeOf(synergiesForPick("relic.paid_stamp", ["relic.moneylender_seal"]), "debtHigh") &&
    !themeOf(synergiesForPick("relic.paid_stamp", ["relic.moneylender_seal"]), "debtPaid"), "완납 도장과 사채업자 도장은 반대 방향");
  assert(themeOf(synergiesForPick("relic.debtors_gambit", ["relic.moneylender_seal"]), "debtHigh"), "빚쟁이의 배짱 ↔ 사채업자 도장");
  // 같은 "조용한 날"이라도 켜지는 칸이 겹치지 않으면 맞지 않는다(장날 저울 ↔ 정비·소문 날 차양).
  assert(!themeOf(synergiesForPick("relic.haggler_scales", ["relic.wide_awning"]), "calm"), "장날 저울과 정비·소문 차양은 같은 날 켜지지 않음");
  assert(themeOf(synergiesForPick("relic.haggler_scales", ["card.lantern_row"]), "calm"), "장날 저울 ↔ 등불줄(둘 다 장날)");
  assert(themeOf(synergiesForPick("relic.wide_awning", ["card.quiet_corner"]), "calm"), "정비 차양 ↔ 구석자리(정비하는 날은 위험 0)");
  return "10 combos";
});

await check("owned-synergy-groups", () => {
  const owned = ["card.quiet_corner", "relic.neighbor_pot", "card.rope_line", "relic.trophy_wall", "card.signboard", "relic.hall_crest", "card.greeter"];
  const groups = ownedSynergyGroups([...owned, "card.quiet_corner", "card.unknown"]);
  const calm = themeOf(groups, "calm");
  assert(calm && calm.cardIds.join() === "card.quiet_corner,relic.neighbor_pot", `조용한 날 묶음 ${JSON.stringify(groups)}`);
  assert(themeOf(groups, "busy")?.cardIds.join() === "card.rope_line,relic.trophy_wall", "북적이는 날 묶음");
  assert(themeOf(groups, "family.hall")?.cardIds.includes("relic.hall_crest"), "홀 문장 묶음");
  for (const group of groups) {
    assert(group.cardIds.length >= 2, "혼자인 묶음");
    assert(group.cardIds.every((id) => owned.includes(id)), "가진 카드만");
    // 묶음 안 카드는 모두 묶음의 다른 카드 하나 이상과 그 주제로 맞는다.
    for (const id of group.cardIds) {
      const partners = themeOf(synergiesForPick(id, group.cardIds), group.themeId)?.cardIds ?? [];
      assert(partners.length > 0, `${group.themeId}: ${id}에 짝이 없음`);
    }
  }
  const family = (group) => (group.themeId.startsWith("family.") ? 1 : 0);
  for (let index = 1; index < groups.length; index += 1) {
    const [before, after] = [groups[index - 1], groups[index]];
    assert(family(before) < family(after) || (family(before) === family(after) && before.cardIds.length >= after.cardIds.length),
      "계열 묶음은 뒤, 그 안에서 큰 묶음 먼저");
  }
  for (let index = 1; index < groups.length; index += 1) {
    assert(!groups.slice(0, index).some((earlier) => groups[index].cardIds.every((id) => earlier.cardIds.includes(id))),
      `${groups[index].themeId}: 앞 묶음에 다 들어 있음`);
  }
  // 장날 저울·등불줄은 조용한 날 묶음 안에 있으니 장날 묶음은 따로 나오지 않는다.
  const calmMarket = ownedSynergyGroups(["card.lantern_row", "relic.haggler_scales", "card.quiet_corner"]);
  assert(calmMarket.length === 1 && calmMarket[0].themeId === "calm", `장날 묶음 중복 ${JSON.stringify(calmMarket)}`);
  assert(ownedSynergyGroups(["card.signboard"]).length === 0 && ownedSynergyGroups([]).length === 0, "한 장이면 묶음 없음");
  return `${groups.length} groups`;
});

await check("synergy-results-are-owned-only-and-stable", () => {
  const owned = RUN_UPGRADE_CATALOG.map((card) => card.cardId);
  for (const card of RUN_UPGRADE_CATALOG) {
    const first = synergiesForPick(card.cardId, [...owned, card.cardId, owned[0]]);
    const again = synergiesForPick(card.cardId, owned);
    assert(JSON.stringify(first) === JSON.stringify(again), `${card.cardId}: 같은 입력에 다른 결과`);
    for (const entry of first) {
      assert(!entry.cardIds.includes(card.cardId), `${card.cardId}: 자기 자신과 맞는다고 나옴`);
      assert(new Set(entry.cardIds).size === entry.cardIds.length, `${card.cardId}: 같은 카드 두 번`);
      assert(entry.cardIds.every((id) => getRunUpgradeCard(id)), `${card.cardId}: 모르는 카드`);
      assert(entry.label === getSynergyTheme(entry.themeId).label, "주제 이름");
    }
    assert(synergiesForPick(card.cardId, []).length === 0, `${card.cardId}: 가진 카드가 없는데 시너지`);
  }
  assert(synergiesForPick("card.unknown", owned).length === 0, "모르는 카드는 빈 결과");
  return `${RUN_UPGRADE_CATALOG.length} cards`;
});

await check("route-categories-wanted", () => {
  assert(routeCategoriesWanted("card.quiet_corner").join() === "calm", "구석자리 = 조용한 날");
  assert(routeCategoriesWanted("card.rope_line").join() === "busy", "밧줄 = 북적이는 날");
  assert(routeCategoriesWanted("relic.haggler_scales").join() === "calm,market", "흥정 저울 = 장날(조용한 날)");
  assert(routeCategoriesWanted("card.signboard").length === 0, "간판은 길과 무관");
  assert(routeCategoriesOf("market").includes("calm") && routeCategoriesOf("festival").includes("busy") &&
    routeCategoriesOf("event").join() === "rumour" && routeCategoriesOf("treasure").includes("calm"), "칸 묶음");
  return "ok";
});

// --- 오늘 켜진 유물 -----------------------------------------------------------
function extensionsWith({ picks, routeTypes, startRelicIds = [] }) {
  const routePicks = routeTypes.map((type, index) => ({ day: index + 2, nodeId: `d${index + 2}s0`, type }));
  return {
    [ROGUELITE_NAMESPACE]: { version: 1, seed: 1, perkId: null, relicPool: [], startRelicIds, incidents: [], routePicks },
    [RUN_UPGRADE_NAMESPACE]: { picks: picks.map((cardId, index) => ({ day: index + 2, cardId })) },
  };
}

await check("owned-card-activity-follows-today", () => {
  const picks = ["card.quiet_corner", "card.rope_line", "card.signboard", "card.night_ledger", "relic.moneylender_seal", "relic.trophy_wall"];
  const calmDay = extensionsWith({ picks, routeTypes: ["service", "market", "treasure", "festival", "rest", "service"] });
  const byId = (list) => Object.fromEntries(list.map((entry) => [entry.cardId, entry]));
  const calm = byId(ownedCardActivity(calmDay, 7));
  assert(calm["card.quiet_corner"].state === "on", "조용한 날 구석자리 켜짐");
  assert(calm["card.rope_line"].state === "off", "조용한 날 밧줄 꺼짐");
  assert(calm["card.signboard"].state === "always", "간판은 늘");
  assert(calm["card.night_ledger"].state === "plate", "야간 장부는 접시마다");
  assert(calm["relic.moneylender_seal"].state === "plate", "빚을 모르면 접시마다");
  // 전리품 벽: 지난 축제 1칸 → 칸마다 hook 켜짐(×1), 오늘 북적이는 날 아님 → 꺼짐.
  const wall = calm["relic.trophy_wall"];
  assert(wall.state === "on" && wall.hooks[0].times === 1 && wall.hooks[1].state === "off", `전리품 벽 ${JSON.stringify(wall)}`);
  const debt = byId(ownedCardActivity(calmDay, 7, { debtG: 2000, arrearsG: 0, catchUpActive: false }));
  assert(debt["relic.moneylender_seal"].state === "on", `빚 2000G면 사채업자 도장 켜짐 ${JSON.stringify(debt["relic.moneylender_seal"])}`);
  const arrears = byId(ownedCardActivity(calmDay, 7, { debtG: 500, arrearsG: 30 }));
  assert(arrears["relic.moneylender_seal"].state === "warn", "연체만 켜지면 경고");
  const busyDay = extensionsWith({ picks, routeTypes: ["service", "market", "treasure", "festival", "rest", "festival"] });
  const busy = byId(ownedCardActivity(busyDay, 7));
  assert(busy["card.quiet_corner"].state === "off" && busy["card.rope_line"].state === "on", "북적이는 날은 반대");
  // 표시와 실제 효과가 같은 조건을 본다: 구석자리 켜짐 ⇔ 하루 인내심에 4초가 들어감.
  const patience = (extensions) => aggregateRunUpgradeEffects(extensions, { day: 7 }).patienceBonusMs;
  const withoutCorner = (list) => extensionsWith({ picks: picks.map((id) => (id === "card.quiet_corner" ? "card.signboard" : id)).slice(0, 6), routeTypes: list });
  assert(patience(calmDay) - patience(withoutCorner(["service", "market", "treasure", "festival", "rest", "service"])) === 4_000,
    "조용한 날 구석자리 효과 4초");
  assert(patience(busyDay) - patience(withoutCorner(["service", "market", "treasure", "festival", "rest", "festival"])) === 0,
    "북적이는 날 구석자리 효과 0");
  // 잔불 화덕: 북적이는 날은 벌점만 켜져 경고.
  const ember = byId(ownedCardActivity(extensionsWith({ picks: ["relic.ember_hearth"], routeTypes: ["festival"] }), 2));
  assert(ember["relic.ember_hearth"].state === "warn", "잔불 화덕 북적이는 날 경고");
  return "ok";
});

await check("tag-set-progress", () => {
  const extensions = extensionsWith({ picks: ["card.warm_tea", "card.greeter", "card.quiet_corner", "relic.adventurer_banner"], routeTypes: [] });
  const [hall, kitchen, ledger] = tagSetProgress(extensions);
  assert(hall.tag === "hall" && hall.points === 5 && hall.reached.length === 1 && hall.next.points === 7, `홀 5점 ${JSON.stringify(hall)}`);
  assert(kitchen.points === 0 && kitchen.next.points === 4 && kitchen.reached.length === 0, "주방 0점");
  assert(ledger.maxPoints === 7, "마지막 단계 7점");
  return "hall 5/7";
});

await check("route-node-card-hooks", () => {
  const owned = ["card.quiet_corner", "card.rope_line", "relic.ember_hearth", "relic.haggler_scales", "relic.trophy_wall", "card.signboard"];
  const market = routeTypeCardHooks(owned, "market");
  assert(market.some((hit) => hit.cardId === "card.quiet_corner" && hit.tone > 0 && hit.kind === "today"), "장날 = 조용한 날 구석자리");
  assert(market.some((hit) => hit.cardId === "relic.haggler_scales" && hit.kind === "today"), "장날 흥정 저울");
  assert(market.some((hit) => hit.cardId === "relic.haggler_scales" && hit.kind === "grows"), "장날을 지나면 흥정 저울이 큼");
  assert(!market.some((hit) => hit.cardId === "card.rope_line" || hit.cardId === "card.signboard"), "장날에 밧줄·간판 없음");
  const festival = routeTypeCardHooks(owned, "festival");
  assert(festival.some((hit) => hit.cardId === "relic.ember_hearth" && hit.tone < 0), "축제 날 잔불 화덕 벌점");
  assert(festival.some((hit) => hit.cardId === "relic.trophy_wall" && hit.kind === "grows"), "축제를 지나면 전리품 벽이 큼");
  assert(routeTypeCardHooks(owned, "guild").every((hit) => hit.cardId !== "card.rope_line"), "길드 예약(위험 1)은 북적이는 날 아님");
  return `${market.length}+${festival.length} hits`;
});

// --- 길 계획 -----------------------------------------------------------------
function allPaths(route, startNodeIds) {
  const byId = new Map(route.days.flatMap((day) => day.nodes).map((node) => [node.nodeId, node]));
  const paths = [];
  const walk = (node, path) => {
    const next = [...path, node];
    if (node.next.length === 0) paths.push(next);
    for (const nextId of node.next) walk(byId.get(nextId), next);
  };
  for (const nodeId of startNodeIds) walk(byId.get(nodeId), []);
  return paths;
}

await check("route-ahead-max-matches-brute-force", () => {
  let checked = 0;
  for (let index = 0; index < 6; index += 1) {
    const route = generateRoute(`campaign.qa-synergy-${index}`);
    for (const day of [2, 5, 9]) {
      for (const node of route.days[day - 1].nodes) {
        const ahead = routeAheadMax(route, node.nodeId);
        const paths = allPaths(route, [node.nodeId]);
        for (const category of ["market", "calm", "busy", "rumour", "elite", "rest", "treasure"]) {
          const brute = Math.max(...paths.map((path) => summarizeRoutePath(path)[category]));
          assert(ahead[category] === brute, `${route.campaignId} ${node.nodeId} ${category}: ${ahead[category]} != ${brute}`);
        }
        assert(ahead.treasure === ROUTE_TREASURE_DAYS.filter((treasureDay) => treasureDay >= day).length, "보물 상자는 남은 보물 날 수");
        assert(ahead.days === ROUTE_DAYS - day + 1, "남은 날 수");
        checked += 1;
      }
      const starts = route.days[day - 1].nodes.map((node) => node.nodeId);
      const merged = routeAheadMaxFrom(route, starts);
      assert(merged.calm === Math.max(...starts.map((nodeId) => routeAheadMax(route, nodeId).calm)), "여러 시작 칸의 최대");
    }
  }
  assert(routeAheadMax(generateRoute("campaign.qa-synergy-0"), "d99s0") === null, "모르는 칸은 null");
  return `${checked} nodes`;
});

await check("planned-path-connects-and-prefers-reward", () => {
  let planned = 0;
  for (let index = 0; index < 8; index += 1) {
    const route = generateRoute(`campaign.qa-synergy-plan-${index}`);
    const routePicks = [];
    const starts = reachableRouteNodes(route, routePicks, 2).map((node) => node.nodeId);
    for (const day of [3, 6, 10, 14]) {
      for (const target of route.days[day - 1].nodes) {
        const path = planRoutePath(route, starts, target.nodeId);
        const candidates = allPaths(route, starts).filter((full) => full.some((node) => node.nodeId === target.nodeId))
          .map((full) => full.slice(0, full.findIndex((node) => node.nodeId === target.nodeId) + 1));
        if (candidates.length === 0) {
          assert(path === null, `${target.nodeId}: 갈 수 없는 칸인데 길이 나옴`);
          continue;
        }
        assert(path && starts.includes(path[0].nodeId) && path.at(-1).nodeId === target.nodeId, `${target.nodeId}: 시작·끝`);
        for (let step = 1; step < path.length; step += 1) {
          assert(path[step - 1].next.includes(path[step].nodeId), `${target.nodeId}: 끊긴 길`);
          assert(path[step].day === path[step - 1].day + 1, "하루에 한 칸");
        }
        const bestReward = Math.max(...candidates.map((candidate) => summarizeRoutePath(candidate).reward));
        assert(summarizeRoutePath(path).reward === bestReward, `${target.nodeId}: 보상이 가장 큰 길이 아님`);
        planned += 1;
      }
    }
    // 오늘 칸 자신을 고르면 그 칸 하나, 지난 날 칸은 null.
    assert(planRoutePath(route, starts, starts[0]).length === 1, "오늘 칸 = 한 칸 길");
    assert(planRoutePath(route, starts, route.days[0].nodes[0].nodeId) === null, "지난 날 칸은 null");
  }
  return `${planned} plans`;
});

await check("route-summary-counts", () => {
  const summary = summarizeRoutePath([
    { type: "market" }, { type: "event" }, { type: "treasure" }, { type: "festival" }, { type: "rest" }, { type: "elite" },
  ]);
  assert(summary.days === 6 && summary.market === 1 && summary.rumour === 1 && summary.treasure === 1, "칸 수");
  assert(summary.calm === 3 && summary.busy === 2 && summary.elite === 1 && summary.rest === 1, `조용한 날 3, 북적이는 날 2 ${JSON.stringify(summary)}`);
  assert(summary.calm === ["market", "event", "treasure", "festival", "rest", "elite"].filter(isCalmRouteType).length, "동네 인심 날과 같은 기준");
  assert(summary.risk === 0 + 1 + 0 + 2 + 0 + 3 && summary.reward === 1 + 1 + 2 + 2 + 1 + 3, "위험·보상 합");
  return "ok";
});

for (const result of results) {
  console.log(`${result.status}  ${result.id}${result.status === "FAIL" ? ` — ${result.error}` : result.details ? ` (${result.details})` : ""}`);
}
const passed = results.filter((result) => result.status === "PASS").length;
console.log(`Run synergy: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
