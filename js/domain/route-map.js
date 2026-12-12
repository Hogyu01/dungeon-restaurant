import { freezeDeep } from "../core/result.js";

/**
 * 판의 길(경로 지도) — Slay the Spire의 지도를 14일 식당 운영에 맞게 줄인 것.
 *
 * - 하루 = 한 줄. 1일차 "개업"과 14일차 "결산의 날"은 한 칸, 그 사이에는 최대 4갈래 길이
 *   갈라졌다 합쳐진다. 매일 준비를 시작할 때 어제 칸에서 이어지는 칸 하나를 고른다.
 * - 칸 종류마다 오늘 하루의 규칙이 바뀐다(손님 수·인내심·판매가·시장값·평판). 효과는
 *   run-upgrades.js의 aggregateRunUpgradeEffects() 한 통로로 다른 효과와 합쳐진다.
 * - 4·8·12일은 모든 칸이 보물 상자(유물 3택1)다. 갈림길 사건은 "소문" 칸에서만 일어난다.
 *
 * 지도는 campaignId(= 판 시드)에서 해시로 다시 계산하고 저장하지 않는다. 저장에는 고른 칸
 * 기록(extensions.roguelite.routePicks = [{ day, nodeId }])만 남는다. 그래서 예전 저장도
 * 불러오는 순간 같은 지도가 생긴다. Math.random과 게임 RNG stream은 쓰지 않는다.
 *
 * 이 파일은 순수 함수만 둔다(roguelite.js가 기록·command를 맡는다).
 */

export const ROUTE_DAYS = 14;
export const ROUTE_SLOTS = 4;
export const ROUTE_TREASURE_DAYS = Object.freeze([4, 8, 12]);
/** 엘리트 칸은 다음 날 유물을 주므로, 다음 날이 보물 상자 날이나 마지막 날이면 두지 않는다. */
export const ROUTE_ELITE_DAYS = Object.freeze([5, 6, 9, 10]);

export const ROUTE_NODE_TYPE = Object.freeze({
  START: "start",
  SERVICE: "service",
  MARKET: "market",
  EVENT: "event",
  FESTIVAL: "festival",
  CRITIC: "critic",
  GUILD: "guild",
  REST: "rest",
  ELITE: "elite",
  TREASURE: "treasure",
  BOSS: "boss",
});

/**
 * 칸 종류. risk·reward는 지도에서 한눈에 보이는 0~3 눈금이다.
 * effects는 오늘 하루만, reputationDelta는 칸을 고르는 즉시.
 * 숫자는 tools/balance-sim으로 맞췄다(docs/roguelite-plan.md 7장).
 */
export const ROUTE_NODE_CATALOG = freezeDeep([
  {
    type: "start", displayName: "개업", description: "첫날. 조용히 문을 엽니다.",
    risk: 0, reward: 0, reputationDelta: 0, effects: {},
  },
  {
    type: "service", displayName: "평범한 영업", description: "특별한 일 없는 하루",
    risk: 0, reward: 0, reputationDelta: 0, effects: {},
  },
  {
    type: "market", displayName: "장날", description: "시장 재료 10% 할인, 손님 -1 (다들 장 보러 감)",
    risk: 0, reward: 1, reputationDelta: 0, effects: { marketPriceBonusBp: -1_000, guestCountBonus: -1 },
  },
  {
    type: "event", displayName: "소문", description: "갈림길 사건이 하나 일어납니다",
    risk: 1, reward: 1, reputationDelta: 0, effects: {},
  },
  {
    type: "festival", displayName: "축제 러시", description: "손님 +3, 판매가 +8%, 인내심 -6초",
    risk: 2, reward: 2, reputationDelta: 0, effects: { guestCountBonus: 3, salePriceBonusBp: 800, patienceBonusMs: -6_000 },
  },
  {
    type: "critic", displayName: "미식 평론가", description: "완벽 조리 평판 +1, 판매가 +8%, 인내심 -5초",
    risk: 2, reward: 2, reputationDelta: 0,
    effects: { perfectCookReputationBonus: 1, salePriceBonusBp: 800, patienceBonusMs: -5_000 },
  },
  {
    type: "guild", displayName: "길드 단체 예약", description: "손님 +2, 판매가 +4%, 인내심 -3초",
    risk: 1, reward: 1, reputationDelta: 0, effects: { guestCountBonus: 2, salePriceBonusBp: 400, patienceBonusMs: -3_000 },
  },
  {
    type: "rest", displayName: "정비하는 날", description: "손님 -3, 인내심 +4초, 고르면 평판 +2",
    risk: 0, reward: 1, reputationDelta: 2, effects: { guestCountBonus: -3, patienceBonusMs: 4_000 },
  },
  {
    type: "elite", displayName: "원정대 연회", description: "손님 +5, 판매가 +15%, 인내심 -8초. 다음 날 유물 3택1",
    risk: 3, reward: 3, reputationDelta: 0,
    effects: { guestCountBonus: 5, salePriceBonusBp: 1_500, patienceBonusMs: -8_000 },
    grantsRelicNextDay: true,
  },
  {
    type: "treasure", displayName: "보물 상자", description: "오늘 카드 대신 유물 3택1",
    risk: 0, reward: 2, reputationDelta: 0, effects: {},
  },
  {
    type: "boss", displayName: "결산의 날", description: "길드장이 장부를 보러 옵니다. 손님 +3, 인내심 -6초",
    risk: 2, reward: 0, reputationDelta: 0, effects: { guestCountBonus: 3, patienceBonusMs: -6_000 },
  },
]);

const NODE_TYPE_BY_ID = new Map(ROUTE_NODE_CATALOG.map((entry) => [entry.type, entry]));

export function getRouteNodeType(type) {
  return NODE_TYPE_BY_ID.get(type) ?? null;
}

/** 지도 범례 순서(지도에 나올 수 있는 칸만). */
export const ROUTE_LEGEND_ORDER = Object.freeze([
  "service", "market", "event", "guild", "festival", "critic", "rest", "elite", "treasure", "boss",
]);

// --- 해시 (roguelite.js와 같은 FNV-1a + LCG; 순환 import를 피하려고 여기 따로 둔다) ----
function hash32(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function createLcg(seedText) {
  let state = hash32(seedText);
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state;
  };
}

// --- 지도 만들기 --------------------------------------------------------------
/** 길을 걷는 횟수. 4갈래 위를 4번 걸으면 대개 2~4칸짜리 줄이 생기고 갈라졌다 합쳐진다. */
const PATH_WALKS = 4;

/** 칸 종류 뽑기 비중과 처음 나올 수 있는 날. */
const TYPE_WEIGHTS = Object.freeze([
  { type: "service", weight: 20, fromDay: 2 },
  { type: "market", weight: 14, fromDay: 2 },
  { type: "event", weight: 22, fromDay: 2 },
  { type: "guild", weight: 10, fromDay: 3 },
  { type: "festival", weight: 12, fromDay: 3 },
  { type: "critic", weight: 10, fromDay: 3 },
  { type: "rest", weight: 8, fromDay: 5 },
  { type: "elite", weight: 12, fromDay: 5 },
]);

export function routeNodeId(day, slot) {
  return `d${day}s${slot}`;
}

function crosses(edges, fromSlot, toSlot) {
  return edges.some(([a, b]) => (a < fromSlot && b > toSlot) || (a > fromSlot && b < toSlot));
}

function allowedTypes(day, parentTypes, sole = false) {
  return TYPE_WEIGHTS.filter((entry) => {
    if (day < entry.fromDay) return false;
    // 길이 하나로 모인 날에 엘리트를 두면 피할 수 없으니 두지 않는다.
    if (entry.type === "elite" && (sole || !ROUTE_ELITE_DAYS.includes(day))) return false;
    // 연속 엘리트·연속 정비는 없다(StS처럼 한 길에서 같은 무거운 칸이 이어지지 않게).
    if ((entry.type === "elite" || entry.type === "rest") && parentTypes.includes(entry.type)) return false;
    return true;
  });
}

function pickWeighted(entries, next) {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = next() % total;
  for (const entry of entries) {
    if (roll < entry.weight) return entry.type;
    roll -= entry.weight;
  }
  return entries[entries.length - 1].type;
}

/**
 * campaignId로 이번 판의 지도를 만든다. 같은 campaignId면 언제나 같은 지도.
 * 돌려주는 값: { days: [{ day, nodes: [{ nodeId, day, slot, type, next: [nodeId] }] }] }
 */
export function generateRoute(campaignId) {
  const next = createLcg(`${campaignId}:route-map`);
  // 1) 길 걷기: 2일차의 서로 다른 칸에서 출발해 하루씩 -1/0/+1 칸 옮긴다. 엇갈리는 선은 곧게 편다.
  const slotsByDay = new Map();
  const edgesByDay = new Map(); // day → [[fromSlot, toSlot]] (day → day+1)
  for (let day = 1; day <= ROUTE_DAYS; day += 1) {
    slotsByDay.set(day, new Set());
    edgesByDay.set(day, []);
  }
  const starts = [0, 1, 2, 3];
  for (let index = starts.length - 1; index > 0; index -= 1) {
    const swap = next() % (index + 1);
    [starts[index], starts[swap]] = [starts[swap], starts[index]];
  }
  for (let walk = 0; walk < PATH_WALKS; walk += 1) {
    let slot = walk < 3 ? starts[walk] : next() % ROUTE_SLOTS;
    slotsByDay.get(2).add(slot);
    for (let day = 2; day < ROUTE_DAYS - 1; day += 1) {
      const delta = (next() % 3) - 1;
      let target = Math.max(0, Math.min(ROUTE_SLOTS - 1, slot + delta));
      const edges = edgesByDay.get(day);
      if (crosses(edges, slot, target)) target = slot;
      if (!edges.some(([a, b]) => a === slot && b === target)) edges.push([slot, target]);
      slotsByDay.get(day + 1).add(target);
      slot = target;
    }
  }
  // 2) 칸 만들기. 1일차·14일차는 가운데 한 칸.
  const nodesByDay = new Map();
  for (let day = 1; day <= ROUTE_DAYS; day += 1) {
    const slots = day === 1 || day === ROUTE_DAYS ? [1] : [...slotsByDay.get(day)].sort((a, b) => a - b);
    nodesByDay.set(day, slots.map((slot) => ({ nodeId: routeNodeId(day, slot), day, slot, type: null, next: [] })));
  }
  const node = (day, slot) => nodesByDay.get(day).find((candidate) => candidate.slot === slot);
  for (const start of nodesByDay.get(2)) nodesByDay.get(1)[0].next.push(start.nodeId);
  for (let day = 2; day < ROUTE_DAYS - 1; day += 1) {
    for (const [fromSlot, toSlot] of edgesByDay.get(day)) node(day, fromSlot).next.push(routeNodeId(day + 1, toSlot));
  }
  for (const last of nodesByDay.get(ROUTE_DAYS - 1)) last.next.push(nodesByDay.get(ROUTE_DAYS)[0].nodeId);
  for (const list of nodesByDay.values()) for (const entry of list) entry.next.sort();

  // 3) 칸 종류 정하기.
  const parentsOf = (target) => (nodesByDay.get(target.day - 1) ?? []).filter((candidate) => candidate.next.includes(target.nodeId));
  for (let day = 1; day <= ROUTE_DAYS; day += 1) {
    const list = nodesByDay.get(day);
    for (const entry of list) {
      if (day === 1) entry.type = "start";
      else if (day === ROUTE_DAYS) entry.type = "boss";
      else if (ROUTE_TREASURE_DAYS.includes(day)) entry.type = "treasure";
      else entry.type = pickWeighted(allowedTypes(day, parentsOf(entry).map((parent) => parent.type), list.length === 1), next);
    }
    // 갈래가 둘 이상인 날은 적어도 두 종류가 있어야 고르는 의미가 있다.
    if (list.length >= 2 && day > 1 && day < ROUTE_DAYS && !ROUTE_TREASURE_DAYS.includes(day) &&
        list.every((entry) => entry.type === list[0].type)) {
      const last = list[list.length - 1];
      const others = allowedTypes(day, parentsOf(last).map((parent) => parent.type)).filter((entry) => entry.type !== last.type);
      if (others.length > 0) last.type = pickWeighted(others, next);
    }
  }
  // 4) 판마다 엘리트 하나와 마지막 날 앞 정비 칸 하나는 꼭 있게 한다(위험과 안전 둘 다 고를 수 있게).
  const ensureType = (type, days) => {
    if (days.some((day) => nodesByDay.get(day).some((entry) => entry.type === type))) return;
    for (const day of days) {
      const candidate = nodesByDay.get(day).find((entry) =>
        allowedTypes(day, parentsOf(entry).map((parent) => parent.type), nodesByDay.get(day).length === 1)
          .some((allowed) => allowed.type === type) &&
        (nodesByDay.get(day + 1) ?? []).every((child) => !entry.next.includes(child.nodeId) || child.type !== type));
      if (candidate) {
        candidate.type = type;
        return;
      }
    }
  };
  ensureType("elite", [...ROUTE_ELITE_DAYS]);
  ensureType("rest", [ROUTE_DAYS - 1]);

  return freezeDeep({
    campaignId,
    days: Array.from({ length: ROUTE_DAYS }, (_unused, index) => ({ day: index + 1, nodes: nodesByDay.get(index + 1) })),
  });
}

/** 같은 판의 지도를 여러 번 그려도 다시 만들지 않게 최근 몇 개만 기억한다(결과는 불변 객체). */
const routeCache = new Map();
export function routeFor(campaignId) {
  if (typeof campaignId !== "string") return null;
  let route = routeCache.get(campaignId);
  if (!route) {
    route = generateRoute(campaignId);
    routeCache.set(campaignId, route);
    if (routeCache.size > 8) routeCache.delete(routeCache.keys().next().value);
  }
  return route;
}

export function findRouteNode(route, nodeId) {
  if (!route || typeof nodeId !== "string") return null;
  const match = /^d(\d+)s\d+$/.exec(nodeId);
  const day = match ? Number(match[1]) : NaN;
  return route.days[day - 1]?.nodes.find((entry) => entry.nodeId === nodeId) ?? null;
}

/** 한 칸짜리 날(1일차·14일차)은 고르지 않아도 그 칸을 지난 것으로 본다. */
function implicitNode(route, day) {
  const nodes = route?.days[day - 1]?.nodes ?? [];
  return nodes.length === 1 ? nodes[0] : null;
}

/** 이 날 지난(고른) 칸. 고른 기록이 없고 한 칸짜리 날도 아니면 null(효과 없음, 평범한 하루). */
export function routeNodeForDay(route, routePicks, day) {
  if (!route || !Number.isSafeInteger(day)) return null;
  const pick = Array.isArray(routePicks) ? routePicks.find((entry) => entry?.day === day) : null;
  const picked = pick ? findRouteNode(route, pick.nodeId) : null;
  if (picked && picked.day === day) return picked;
  return implicitNode(route, day);
}

/**
 * 오늘 고를 수 있는 칸. 어제 지난 칸에서 이어지는 칸들이다.
 * 어제 칸을 모르면(예전 저장, 빠진 날) 오늘 줄의 모든 칸을 고를 수 있다.
 */
export function reachableRouteNodes(route, routePicks, day) {
  const today = route?.days[day - 1]?.nodes ?? [];
  if (day <= 1) return today;
  const previous = routeNodeForDay(route, routePicks, day - 1);
  if (!previous) return today;
  return today.filter((entry) => previous.next.includes(entry.nodeId));
}

/** 지금까지 지난 칸(날짜 순). 지도에 걸어온 길을 그릴 때 쓴다. */
export function takenRoutePath(route, routePicks, uptoDay) {
  const taken = [];
  for (let day = 1; day <= Math.min(uptoDay, ROUTE_DAYS); day += 1) {
    const entry = routeNodeForDay(route, routePicks, day);
    if (entry) taken.push(entry);
  }
  return taken;
}

/** 오늘 지난 칸의 오늘 효과. */
export function routeEffectsForDay(route, routePicks, day) {
  const entry = routeNodeForDay(route, routePicks, day);
  return entry ? NODE_TYPE_BY_ID.get(entry.type).effects : {};
}

/** 어제 엘리트 칸을 지났으면 오늘 3택1이 유물로 바뀐다. */
export function routeGrantsRelicOffer(route, routePicks, day) {
  const yesterday = routeNodeForDay(route, routePicks, day - 1);
  return Boolean(yesterday && NODE_TYPE_BY_ID.get(yesterday.type).grantsRelicNextDay);
}

/** 고른 기록 검사: 날짜 오름차순, 날마다 하나, 그날의 칸, 어제 칸에서 이어지는 칸. */
export function validateRoutePicks(route, routePicks) {
  if (!Array.isArray(routePicks)) return false;
  let previousDay = 0;
  for (const entry of routePicks) {
    if (!entry || typeof entry !== "object" || !Number.isSafeInteger(entry.day) || entry.day <= previousDay ||
        entry.day < 2 || entry.day > ROUTE_DAYS || typeof entry.nodeId !== "string") return false;
    if (route) {
      const found = findRouteNode(route, entry.nodeId);
      if (!found || found.day !== entry.day) return false;
      const earlier = routePicks.filter((candidate) => candidate.day < entry.day);
      if (!reachableRouteNodes(route, earlier, entry.day).some((candidate) => candidate.nodeId === entry.nodeId)) return false;
    }
    previousDay = entry.day;
  }
  return true;
}

/**
 * 시뮬레이터와 지도 미리보기용: 칸 종류마다 점수를 주면, 오늘부터 끝까지 가장 점수가 큰 길을 고른다.
 * (한 칸만 보지 않고 앞길 전체를 보는 플레이어를 흉내 낸다.)
 */
export function bestRoutePlan(route, routePicks, fromDay, scoreOf) {
  const memo = new Map();
  const value = (entry) => {
    if (memo.has(entry.nodeId)) return memo.get(entry.nodeId);
    const childValues = entry.next.map((nodeId) => value(findRouteNode(route, nodeId)));
    const total = scoreOf(entry) + (childValues.length > 0 ? Math.max(...childValues) : 0);
    memo.set(entry.nodeId, total);
    return total;
  };
  const options = reachableRouteNodes(route, routePicks, fromDay);
  if (options.length === 0) return null;
  // 같은 점수면 slot이 작은 쪽(결정론).
  return [...options].sort((a, b) => value(b) - value(a) || a.slot - b.slot)[0];
}
