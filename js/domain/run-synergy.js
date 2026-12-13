import { freezeDeep } from "../core/result.js";
import { isCalmRouteType } from "./catch-up.js";
import {
  findRouteNode,
  getRouteNodeType,
  ROUTE_NODE_CATALOG,
  reachableRouteNodes,
  ROUTE_DAYS,
  ROUTE_TREASURE_DAYS,
  routeFor,
  routeNodeForDay,
} from "./route-map.js";
import { cardEffects, effectFieldOf, effectsTone, getRunUpgradeCard, RUN_UPGRADE_CATALOG } from "./run-upgrades.js";

/**
 * 시너지와 길 계획(표시 전용, 순수 함수). Slay the Spire처럼 "이 카드는 무엇과 잘 맞나", "이 길로 가면 무엇을 얻나"를
 * 카드·유물 정의와 지도에서 계산한다. 규칙은 run-upgrades.js와 route-map.js가 정하고, 여기서는 읽기만 한다.
 *
 * 카드마다 두 묶음의 주제(theme)를 뽑는다.
 *   - wants: 이 주제가 일어나면 효과가 난다(조용한 날에 켜짐, 완벽 조리 값 +%, 9번째 접시부터 …).
 *   - gives: 이 주제를 돕는다(타이밍 구간 → 완벽 조리, 손님 수 → 많이 팔기, 인내심 → 인내심이 깎이는 카드).
 * 두 카드는 같은 주제를 둘 다 원하거나(같은 날 함께 켜짐), 한쪽이 주는 것을 다른 쪽이 원할 때 잘 맞는다.
 * 같은 계열(홀·주방·장부) 점수는 카드 아래 계열 줄이 따로 보여 주므로, 여기서는 계열 점수로 크는 유물만 묶는다.
 */

export const SYNERGY_THEMES = freezeDeep([
  { themeId: "calm", label: "조용한 날", routeCategory: "calm" },
  { themeId: "busy", label: "북적이는 날", routeCategory: "busy" },
  { themeId: "rumour", label: "소문·사건", routeCategory: "rumour" },
  { themeId: "market", label: "장날·재료값", routeCategory: "market" },
  { themeId: "goodwill", label: "동네 인심", routeCategory: "calm" },
  { themeId: "perfect", label: "완벽 조리", routeCategory: null },
  { themeId: "volume", label: "많이 팔기", routeCategory: null },
  { themeId: "firsts", label: "요리별 첫 접시", routeCategory: null },
  { themeId: "repeat", label: "같은 요리 반복", routeCategory: null },
  { themeId: "debtHigh", label: "빚 안고 버티기", routeCategory: null },
  { themeId: "debtPaid", label: "빚 갚기", routeCategory: null },
  { themeId: "patience", label: "인내심 메우기", routeCategory: null },
  { themeId: "family.hall", label: "홀 점수", routeCategory: null },
  { themeId: "family.kitchen", label: "주방 점수", routeCategory: null },
  { themeId: "family.ledger", label: "장부 점수", routeCategory: null },
]);
const THEME_BY_ID = new Map(SYNERGY_THEMES.map((theme) => [theme.themeId, theme]));

export function getSynergyTheme(themeId) {
  return THEME_BY_ID.get(themeId) ?? null;
}

/** 지도 칸 종류 → 경로 묶음. calm = 위험 0(동네 인심이 붙는 날), busy = 위험 2 이상. */
export function routeCategoriesOf(type) {
  const risk = getRouteNodeType(type)?.risk ?? 0;
  const categories = [];
  if (isCalmRouteType(type)) categories.push("calm");
  if (risk >= 2) categories.push("busy");
  if (type === "event") categories.push("rumour");
  if (type === "market") categories.push("market");
  if (type === "treasure") categories.push("treasure");
  if (type === "elite") categories.push("elite");
  if (type === "rest") categories.push("rest");
  return categories;
}

const ROUTE_THEMES = Object.freeze(["calm", "busy", "rumour", "market"]);

function routeTypeThemes(types = []) {
  const themes = new Set();
  for (const type of types) {
    for (const category of routeCategoriesOf(type)) {
      if (ROUTE_THEMES.includes(category)) themes.add(category);
    }
    // 축제 등불처럼 길드 단체 예약을 축제·결산과 함께 묶는 카드는 북적이는 날 카드로 본다.
    if (type === "guild") themes.add("busy");
  }
  return themes;
}

/** 길 주제마다 이 카드가 켜지는(또는 지나면 커지는) 칸 종류. 두 카드가 같은 길 주제를 원해도 칸이 겹쳐야 맞는다. */
function addRouteTypes(routeTypes, types) {
  for (const type of types) {
    const themes = routeTypeThemes([type]);
    for (const theme of themes) {
      if (!routeTypes.has(theme)) routeTypes.set(theme, new Set());
      routeTypes.get(theme).add(type);
    }
  }
}

const ALL_ROUTE_TYPES = ROUTE_NODE_CATALOG.map((entry) => entry.type).filter((type) => type !== "start");
const typesWithRisk = (test) => ALL_ROUTE_TYPES.filter((type) => test(getRouteNodeType(type)?.risk ?? 0));

function addEffectThemes(profile, effects, { conditional = false } = {}) {
  for (const effect of effects) {
    const field = effectFieldOf(effect.type);
    const value = effect.value;
    if (!field || value === 0) continue;
    if (field === "timingWindowBonusMs" && value > 0) profile.gives.add("perfect");
    if ((field === "perfectCookPriceBonusBp" || field === "perfectCookReputationBonus") && value > 0) profile.wants.add("perfect");
    // 늘 깎이는 인내심만 "메워야 할 것"으로 센다(어떤 날에만 깎이는 벌점은 그날을 피하면 된다).
    if (field === "patienceBonusMs" && value > 0) profile.gives.add("patience");
    if (field === "patienceBonusMs" && value < 0 && !conditional) profile.wants.add("patience");
    if (field === "guestCountBonus" && value > 0) profile.gives.add("volume");
    if ((field === "varietyLimitBonus" || field === "repeatSalePriceBonusBp") && value > 0) profile.wants.add("repeat");
    if (field === "marketPriceBonusBp" && value < 0) profile.wants.add("market");
  }
}

/** 카드 하나의 주제와, 길 주제마다 켜지는 칸 종류(내부용). */
function buildProfile(card) {
  const profile = { wants: new Set(), gives: new Set(), routeTypes: new Map() };
  if (!card) return profile;
  addEffectThemes(profile, cardEffects(card).filter(Boolean));
  for (const hook of card.hooks ?? []) {
    const when = hook.when ?? {};
    const positive = effectsTone(hook.effects) >= 0;
    // 조건이 맞으면 좋은 효과가 나는 hook만 "원한다"로 센다(잔불 화덕의 북적이는 날 벌점은 원하는 게 아니다).
    if (positive) {
      for (const theme of routeTypeThemes(when.routeTypes)) profile.wants.add(theme);
      if (when.routeTypes) addRouteTypes(profile.routeTypes, when.routeTypes);
      if (when.routeRiskAtMost !== undefined && when.routeRiskAtMost <= 0) {
        profile.wants.add("calm");
        addRouteTypes(profile.routeTypes, typesWithRisk((risk) => risk <= when.routeRiskAtMost));
      }
      if (when.routeRiskAtLeast !== undefined && when.routeRiskAtLeast >= 2) {
        profile.wants.add("busy");
        addRouteTypes(profile.routeTypes, typesWithRisk((risk) => risk >= when.routeRiskAtLeast));
      }
      // 동네 인심은 조용한 날에만 붙으니 조용한 날 카드와도 맞는다.
      if (when.catchUpToday) profile.wants.add("goodwill").add("calm");
      if (when.saleIndexAtLeast !== undefined || when.guildLevied) profile.wants.add("volume");
      if (when.firstOfRecipe) profile.wants.add("firsts");
      if (when.judgment === "SUCCESS") profile.wants.add("perfect");
      if (when.incidentToday) profile.wants.add("rumour");
      if (when.marketIngredients) profile.wants.add("market");
      if (when.debtAtLeast !== undefined) profile.wants.add("debtHigh");
      if (when.debtCleared || when.debtBelow !== undefined) profile.wants.add("debtPaid");
      if (when.tagLeads?.tag) profile.wants.add(`family.${when.tagLeads.tag}`);
      if (when.tagPointsAtLeast?.tag) profile.wants.add(`family.${when.tagPointsAtLeast.tag}`);
      const per = hook.per ?? {};
      if (per.tagPoints) profile.wants.add(`family.${per.tagPoints}`);
      if (per.incidentsTaken || per.lastingIncidents) profile.wants.add("rumour");
      if (per.routeTaken) {
        for (const theme of routeTypeThemes(per.routeTaken)) profile.wants.add(theme);
        addRouteTypes(profile.routeTypes, per.routeTaken);
      }
    }
    if (when.judgment === "NORMAL" && !positive) profile.wants.add("perfect");
    // hook이 주는 효과도 주제를 만든다(조건부 인내심도 인내심을 메운다).
    addEffectThemes(profile, hook.effects ?? [], { conditional: true });
  }
  return profile;
}

/** 카드 하나의 주제: { wants: [themeId], gives: [themeId] }. */
export function cardSynergyProfile(cardOrId) {
  const card = typeof cardOrId === "string" ? getRunUpgradeCard(cardOrId) : cardOrId;
  const profile = buildProfile(card);
  return { wants: [...profile.wants].sort(), gives: [...profile.gives].sort() };
}

/**
 * 길 주제(조용한 날·북적이는 날·장날·소문)를 둘 다 원할 때, 두 카드가 실제로 같은 칸 종류에서 켜지나.
 * 장날에만 켜지는 카드와 정비하는 날에만 켜지는 카드는 둘 다 "조용한 날"이지만 같은 날 함께 켜지지 않는다.
 * 한쪽이 칸이 아닌 것(재료값·사건)으로 그 주제를 원하면 칸을 따지지 않는다.
 */
function routeThemeOverlaps(theme, a, b) {
  const typesA = a.routeTypes.get(theme);
  const typesB = b.routeTypes.get(theme);
  if (!typesA || !typesB) return true;
  for (const type of typesA) if (typesB.has(type)) return true;
  return false;
}

/** 서로 원하기만 해서는 맞지 않는 주제: 인내심이 깎이는 카드 둘은 함께 더 나빠질 뿐이다(주는 카드와만 맞는다). */
const GIVE_ONLY_THEMES = new Set(["patience"]);

const FULL_PROFILE_BY_ID = new Map(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, buildProfile(card)]));
const PROFILE_BY_ID = new Map(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, cardSynergyProfile(card)]));

/** 같은 계열 점수로 크는 유물(문장·단골 게시판·구리 냄비·주판)과 그 계열 카드는 서로 맞는다. */
function familyLinks(offer, other) {
  const links = [];
  const offerProfile = PROFILE_BY_ID.get(offer.cardId);
  const otherProfile = PROFILE_BY_ID.get(other.cardId);
  for (const tag of offer.tags ?? []) {
    if (otherProfile.wants.includes(`family.${tag}`)) links.push(`family.${tag}`);
  }
  for (const tag of other.tags ?? []) {
    if (offerProfile.wants.includes(`family.${tag}`)) links.push(`family.${tag}`);
  }
  return links;
}

/**
 * 이 카드를 고르면 이미 가진 카드 중 무엇과 맞물리나. 같은 주제를 둘 다 원하거나, 한쪽이 주는 것을 다른 쪽이 원하면 맞는다.
 * 돌려주는 값: [{ themeId, label, cardIds }] — SYNERGY_THEMES 순서(길에 걸린 주제가 먼저, 인내심 메우기는 뒤쪽).
 */
export function synergiesForPick(cardId, ownedCardIds = []) {
  const offer = getRunUpgradeCard(cardId);
  if (!offer) return [];
  const mine = PROFILE_BY_ID.get(cardId);
  const byTheme = new Map();
  const seen = new Set();
  for (const otherId of ownedCardIds) {
    if (otherId === cardId || seen.has(otherId)) continue;
    seen.add(otherId);
    const other = getRunUpgradeCard(otherId);
    if (!other) continue;
    const theirs = PROFILE_BY_ID.get(otherId);
    const themes = new Set(familyLinks(offer, other));
    for (const theme of mine.wants) {
      if (theme.startsWith("family.")) continue;
      if (theirs.gives.includes(theme)) themes.add(theme);
      else if (theirs.wants.includes(theme) && !GIVE_ONLY_THEMES.has(theme) &&
        routeThemeOverlaps(theme, FULL_PROFILE_BY_ID.get(cardId), FULL_PROFILE_BY_ID.get(otherId))) themes.add(theme);
    }
    for (const theme of mine.gives) if (theirs.wants.includes(theme)) themes.add(theme);
    for (const theme of themes) {
      if (!byTheme.has(theme)) byTheme.set(theme, []);
      byTheme.get(theme).push(otherId);
    }
  }
  const order = SYNERGY_THEMES.map((theme) => theme.themeId);
  return freezeDeep([...byTheme.entries()]
    .map(([themeId, cardIds]) => ({ themeId, label: THEME_BY_ID.get(themeId).label, cardIds }))
    .sort((a, b) => order.indexOf(a.themeId) - order.indexOf(b.themeId)));
}

/**
 * 가진 카드·유물끼리 맞물리는 묶음(판 요약·HUD용). 주제마다 서로 맞는 보유 카드를 모은다(2장 이상만).
 * 돌려주는 값: [{ themeId, label, cardIds }] — 계열 점수 묶음은 뒤로(계열 세트 줄이 따로 보여 준다),
 * 그 안에서 카드가 많은 묶음 먼저, 같으면 SYNERGY_THEMES 순서. 앞 묶음에 다 들어 있는 묶음은 뺀다.
 * cardIds는 ownedCardIds에 처음 나온 순서.
 */
export function ownedSynergyGroups(ownedCardIds = []) {
  const unique = [...new Set(ownedCardIds)].filter((cardId) => getRunUpgradeCard(cardId));
  const byTheme = new Map();
  for (const cardId of unique) {
    for (const entry of synergiesForPick(cardId, unique)) {
      if (!byTheme.has(entry.themeId)) byTheme.set(entry.themeId, new Set());
      const members = byTheme.get(entry.themeId);
      members.add(cardId);
      for (const otherId of entry.cardIds) members.add(otherId);
    }
  }
  const order = SYNERGY_THEMES.map((theme) => theme.themeId);
  const sorted = [...byTheme.entries()]
    .map(([themeId, members]) => ({
      themeId,
      label: THEME_BY_ID.get(themeId).label,
      cardIds: unique.filter((cardId) => members.has(cardId)),
    }))
    .filter((group) => group.cardIds.length >= 2)
    .sort((a, b) => isFamilyTheme(a.themeId) - isFamilyTheme(b.themeId) || b.cardIds.length - a.cardIds.length ||
      order.indexOf(a.themeId) - order.indexOf(b.themeId));
  // 앞 묶음에 카드가 모두 들어 있는 묶음은 새로 알려 주는 게 없으니 뺀다(장날 둘이 조용한 날 묶음 안에 있을 때).
  const kept = [];
  for (const group of sorted) {
    if (kept.some((earlier) => group.cardIds.every((cardId) => earlier.cardIds.includes(cardId)))) continue;
    kept.push(group);
  }
  return freezeDeep(kept);
}

function isFamilyTheme(themeId) {
  return themeId.startsWith("family.") ? 1 : 0;
}

/** 이 카드가 원하는 경로 묶음(calm·busy·rumour·market). 카드 아래 "앞길 조용한 칸 최대 N"에 쓴다. */
export function routeCategoriesWanted(cardId) {
  const profile = PROFILE_BY_ID.get(cardId);
  if (!profile) return [];
  const categories = new Set();
  for (const theme of profile.wants) {
    const category = THEME_BY_ID.get(theme)?.routeCategory;
    if (category) categories.add(category);
  }
  return [...categories].sort();
}

// --- 지도 칸과 보유 카드 ----------------------------------------------------------

function routeConditionMatches(when, type) {
  const risk = getRouteNodeType(type)?.risk ?? null;
  if (risk === null) return false;
  if (when.routeTypes && !when.routeTypes.includes(type)) return false;
  if (when.routeRiskAtLeast !== undefined && !(risk >= when.routeRiskAtLeast)) return false;
  if (when.routeRiskAtMost !== undefined && !(risk <= when.routeRiskAtMost)) return false;
  return true;
}

/**
 * 이 지도 칸에서 켜지는 보유 카드의 조건(오늘 칸 조건)과, 이 칸을 지나면 커지는 카드(지난 칸 수만큼 크는 hook).
 * 돌려주는 값: [{ cardId, label, tone, kind: "today" | "grows" }]. tone 1 좋음, -1 나쁨.
 */
export function routeTypeCardHooks(ownedCardIds, type) {
  const hits = [];
  const seen = new Set();
  for (const cardId of ownedCardIds) {
    if (seen.has(cardId)) continue;
    seen.add(cardId);
    const card = getRunUpgradeCard(cardId);
    for (const hook of card?.hooks ?? []) {
      const when = hook.when ?? {};
      const routeKeyed = when.routeTypes || when.routeRiskAtLeast !== undefined || when.routeRiskAtMost !== undefined;
      if (routeKeyed && routeConditionMatches(when, type)) {
        hits.push({ cardId, label: hook.label, tone: effectsTone(hook.effects), kind: "today" });
      } else if (hook.per?.routeTaken?.includes(type)) {
        hits.push({ cardId, label: hook.label, tone: effectsTone(hook.effects), kind: "grows" });
      }
    }
  }
  return freezeDeep(hits);
}

// --- 길 계획 ----------------------------------------------------------------------

export const ROUTE_PLAN_CATEGORIES = Object.freeze(["treasure", "market", "calm", "busy", "rumour", "elite", "rest"]);

/** 칸 묶음 셈: 날 수, 묶음마다 칸 수, 위험·보상 눈금 합. */
export function summarizeRoutePath(nodes = []) {
  const summary = { days: nodes.length, risk: 0, reward: 0 };
  for (const category of ROUTE_PLAN_CATEGORIES) summary[category] = 0;
  for (const node of nodes) {
    const type = getRouteNodeType(node.type);
    summary.risk += type?.risk ?? 0;
    summary.reward += type?.reward ?? 0;
    for (const category of routeCategoriesOf(node.type)) summary[category] += 1;
  }
  return freezeDeep(summary);
}

/**
 * 시작 칸들(오늘 고를 수 있는 칸, 또는 이미 고른 오늘 칸) 중 하나에서 target까지 가는 길 하나.
 * 갈 수 있는 길이 여럿이면 보상 합이 큰 길, 같으면 위험 합이 작은 길, 그래도 같으면 칸 번호가 작은 쪽(결정론).
 * target에 갈 수 없으면 null. route는 { days: [{ day, nodes }] } (route-map.generateRoute나 지도 projection).
 */
export function planRoutePath(route, startNodeIds = [], targetNodeId) {
  const target = findRouteNode(route, targetNodeId);
  if (!target) return null;
  const starts = startNodeIds.map((nodeId) => findRouteNode(route, nodeId)).filter(Boolean);
  const memo = new Map();
  // best(node) = node에서 target까지 가는 가장 좋은 길(없으면 null).
  const best = (node) => {
    if (memo.has(node.nodeId)) return memo.get(node.nodeId);
    let result = null;
    if (node.nodeId === target.nodeId) result = [node];
    else if (node.day < target.day) {
      let bestTail = null;
      for (const nextId of node.next) {
        const next = findRouteNode(route, nextId);
        const tail = next ? best(next) : null;
        if (tail && (!bestTail || comparePaths(tail, bestTail) < 0)) bestTail = tail;
      }
      if (bestTail) result = [node, ...bestTail];
    }
    memo.set(node.nodeId, result);
    return result;
  };
  let chosen = null;
  for (const start of starts) {
    const path = best(start);
    if (path && (!chosen || comparePaths(path, chosen) < 0)) chosen = path;
  }
  return chosen ? freezeDeep(chosen) : null;
}

function comparePaths(a, b) {
  const sa = summarizeRoutePath(a);
  const sb = summarizeRoutePath(b);
  if (sa.reward !== sb.reward) return sb.reward - sa.reward;
  if (sa.risk !== sb.risk) return sa.risk - sb.risk;
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index].slot !== b[index].slot) return a[index].slot - b[index].slot;
  }
  return 0;
}

/**
 * 이 칸(포함)부터 마지막 날까지, 묶음마다 어느 한 길에서 최대 몇 칸을 지날 수 있나.
 * 보물 상자는 모든 길에 있으므로 남은 보물 상자 날 수와 같다.
 */
export function routeAheadMax(route, fromNodeId) {
  const start = findRouteNode(route, fromNodeId);
  if (!start) return null;
  const result = {};
  for (const category of ROUTE_PLAN_CATEGORIES) {
    const memo = new Map();
    const value = (node) => {
      if (memo.has(node.nodeId)) return memo.get(node.nodeId);
      const own = routeCategoriesOf(node.type).includes(category) ? 1 : 0;
      const children = node.next.map((nextId) => findRouteNode(route, nextId)).filter(Boolean).map(value);
      const total = own + (children.length > 0 ? Math.max(...children) : 0);
      memo.set(node.nodeId, total);
      return total;
    };
    result[category] = value(start);
  }
  result.days = ROUTE_DAYS - start.day + 1;
  return freezeDeep(result);
}

/** 여러 시작 칸 중 어느 것에서든 갈 수 있는 최대(오늘 칸을 아직 안 고른 아침). */
export function routeAheadMaxFrom(route, startNodeIds = []) {
  let merged = null;
  for (const nodeId of startNodeIds) {
    const ahead = routeAheadMax(route, nodeId);
    if (!ahead) continue;
    merged = merged ? Object.fromEntries(Object.keys(ahead).map((key) => [key, Math.max(merged[key], ahead[key])])) : { ...ahead };
  }
  return merged ? freezeDeep(merged) : null;
}

/** 남은 보물 상자 날 수(오늘 포함). */
export function treasureDaysFrom(day) {
  return ROUTE_TREASURE_DAYS.filter((treasureDay) => treasureDay >= day).length;
}

/**
 * 오늘 아침 기준 앞길 최대: 오늘 칸을 골랐으면 그 칸부터, 아직이면 오늘 갈 수 있는 칸 중 어디서든.
 * 카드 고르기 창의 "앞길 조용한 날 최대 N칸"에 쓴다(카드는 칸을 고른 뒤 같은 날 받으니 오늘 칸도 센다).
 */
export function routeAheadToday(campaignId, routePicks, day) {
  const route = routeFor(campaignId);
  if (!route || !Number.isSafeInteger(day)) return null;
  const today = routeNodeForDay(route, routePicks, day);
  if (today) return routeAheadMax(route, today.nodeId);
  return routeAheadMaxFrom(route, reachableRouteNodes(route, routePicks, day).map((node) => node.nodeId));
}
