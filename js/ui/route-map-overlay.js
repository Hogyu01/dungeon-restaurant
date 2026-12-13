import { getRouteNodeType, ROUTE_DAYS, ROUTE_LEGEND_ORDER, ROUTE_SLOTS, ROUTE_TREASURE_DAYS } from "../domain/route-map.js";
import { FocusManager } from "./focus-manager.js";
import { t } from "./i18n.js";
import { catchUpForWalkouts, isCalmRouteType } from "../domain/catch-up.js";
import { planRoutePath, routeAheadMax, routeTypeCardHooks, summarizeRoutePath } from "../domain/run-synergy.js";
import { getRunUpgradeCard } from "../domain/run-upgrades.js";
import { CARD_ICON_PATH, EFFECT_ICON_PATH, INGREDIENT_ICON_PATH, chip, effectChipSpecs, iconImage } from "./ui-icons.js";
import { MARKET_DEAL_RULES, seasonIngredientName } from "../domain/roguelite.js";

/**
 * 판의 길(경로 지도) 창. Slay the Spire 지도처럼 14일을 왼쪽→오른쪽으로 펼치고,
 * 걸어온 길·오늘 갈 수 있는 칸·앞으로의 갈래를 한 화면에 보여 준다.
 *
 * - 고르기: 준비 단계에서 아직 오늘 칸을 안 골랐으면 열린다. 빛나는 칸을 눌러 자세히 보고
 *   "이 길로 간다"를 눌러야 닫힌다(Esc로 닫히지 않음).
 * - 보기: HUD의 지도 버튼으로 언제든 연다. 칸을 눌러 효과를 볼 수 있고 Esc·닫기로 닫는다.
 *
 * 아이콘은 assets/ui-art/map-icons.png(tools/draw-map-icons.py) 한 장을 CSS로 잘라 쓴다.
 * 이 파일은 DOM만 그린다. 고르기는 onPick(command 경로)으로 넘긴다.
 */

/** map-icons.png 시트 안의 순서(tools/draw-map-icons.py의 ICONS 순서와 같다). */
export const ROUTE_ICON_INDEX = Object.freeze({
  start: 0, service: 1, market: 2, event: 3, guild: 4, festival: 5, critic: 6, rest: 7, elite: 8, treasure: 9, boss: 10, here: 11,
});

const riskLabel = (risk) => [t("안전"), t("조금 위험"), t("위험"), t("매우 위험")][risk] ?? t("위험");

/** 지도 좌표(%). 하루 = 한 열, 갈래 = 한 줄. 한 칸짜리 첫날·마지막 날은 가운데에 둔다. */
export function routeNodePosition(node, dayNodeCount) {
  const x = 4 + ((node.day - 1) / (ROUTE_DAYS - 1)) * 92;
  const slot = dayNodeCount === 1 && (node.day === 1 || node.day === ROUTE_DAYS) ? (ROUTE_SLOTS - 1) / 2 : node.slot;
  const y = 12 + (slot / (ROUTE_SLOTS - 1)) * 76;
  return { x, y };
}

/** 길 요약에 보이는 묶음(지도 아이콘 순서, 이름). 보물은 늘, 나머지는 1칸 이상일 때만. */
export const ROUTE_PLAN_VIEW = Object.freeze([
  { category: "treasure", icon: 9, label: t("보물") },
  { category: "market", icon: 2, label: t("장날") },
  { category: "calm", icon: 7, label: t("조용한 날") },
  { category: "busy", icon: 5, label: t("북적이는 날") },
  { category: "rumour", icon: 3, label: t("소문") },
  { category: "elite", icon: 8, label: t("연회") },
]);

const OWNED_HOOKS_SHOWN = 4;

function pips(count, max = 3) {
  return "●".repeat(count) + "○".repeat(Math.max(0, max - count));
}

export class RouteMapOverlay {
  constructor({ root, overlay, board, title, subtitle, detail, legend, status, closeButton, onPick, onClose = () => undefined }) {
    for (const [field, value] of Object.entries({ root, overlay, board, title, subtitle, detail, legend, status, closeButton })) {
      if (!value) throw new TypeError(`RouteMapOverlay ${field} 요소가 필요합니다.`);
    }
    if (typeof onPick !== "function") throw new TypeError("RouteMapOverlay에는 onPick 함수가 필요합니다.");
    Object.assign(this, { root, overlay, board, title, subtitle, detail, legend, status, closeButton, onPick, onClose });
    this.isOpen = false;
    this.busy = false;
    this.mode = "view";
    this.projection = null;
    this.selectedNodeId = null;
    // r13-ui: 눌러서 고정한 앞날 칸. 지도를 닫았다 열어도(다음 날에도) 그 칸까지 갈 길이 남는다.
    this.pinnedNodeId = null;
    this.pinnedRouteKey = null;
    this.focusManager = new FocusManager({
      root,
      container: overlay,
      onEscape: () => {
        if (this.mode === "view") this.close();
      },
    });
    this.overlay.setAttribute("aria-hidden", "true");
    this.handleClose = () => this.close();
    this.closeButton.addEventListener("click", this.handleClose);
    this.#renderLegend();
  }

  /** projection: roguelite.projectRoute(snapshot). 고를 칸이 있으면 고르기, 아니면 보기. */
  open(projection, { mode = null, walkoutsYesterday = 0, owned = [] } = {}) {
    if (!projection?.days) return false;
    this.projection = projection;
    // 가진 카드·유물: 칸마다 켜지는 카드를 지도와 칸 설명에 보여 준다(표시 전용).
    this.ownedIds = (Array.isArray(owned) ? owned : []).map((card) => card?.cardId ?? card).filter((id) => typeof id === "string");
    // 어제 손님을 놓쳤으면 조용한 칸에 동네 인심이 붙는다는 걸 지도에서 바로 고를 수 있게 한다.
    this.walkoutsYesterday = Number.isSafeInteger(walkoutsYesterday) && walkoutsYesterday > 0 ? walkoutsYesterday : 0;
    this.mode = mode ?? (projection.pendingPick ? "pick" : "view");
    if (this.mode === "pick" && projection.reachableNodeIds.length === 0) this.mode = "view";
    this.status.textContent = "";
    this.title.textContent = this.mode === "pick" ? t("{0}일차 — 오늘 갈 곳을 고르세요", projection.day) : t("판의 길 — {0}일차", projection.day);
    this.subtitle.textContent = this.mode === "pick"
      ? t("빛나는 칸이 어제 온 길에서 이어지는 곳이에요. 칸을 눌러 효과를 보고 정하세요.")
      : t("걸어온 길과 앞으로의 갈래예요. 칸을 누르면 효과가 보여요.");
    if (this.mode === "pick" && this.walkoutsYesterday > 0) {
      this.subtitle.textContent += ` ${t("어제 손님 {0}명이 그냥 갔어요. 조용한 칸(평범한 영업·장날·정비·보물)을 고르면 동네 인심이 붙어요.", this.walkoutsYesterday)}`;
    }
    this.closeButton.classList.toggle("hidden", this.mode === "pick");
    this.overlay.dataset.mode = this.mode;
    // r13-ui: 고정한 길이 아직 갈 수 있으면 고르기 창은 그 길의 오늘 칸에서 시작한다.
    this.#refreshPin();
    const pinnedStart = this.mode === "pick" && this.pinnedNodeId ? this.#planFor(this.pinnedNodeId)?.[0]?.nodeId : null;
    const firstChoice = this.mode === "pick" ? pinnedStart ?? projection.reachableNodeIds[0] : projection.currentNodeId;
    this.selectedNodeId = firstChoice ?? null;
    this.#renderBoard();
    this.#renderDetail();
    this.#highlightPlan(this.selectedNodeId);
    this.#highlightPin();
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.#publish(true);
    const initial = this.board.querySelector(`[data-node-id="${this.selectedNodeId}"]`) ?? this.closeButton;
    this.focusManager.activate({ initialFocus: initial });
    return true;
  }

  #nodeById(nodeId) {
    for (const day of this.projection?.days ?? []) {
      const found = day.nodes.find((node) => node.nodeId === nodeId);
      if (found) return found;
    }
    return null;
  }

  #renderBoard() {
    const { days, takenNodeIds, reachableNodeIds, currentNodeId, day: today } = this.projection;
    const taken = new Set(takenNodeIds);
    const reachable = new Set(reachableNodeIds);
    const doc = this.root;
    this.board.textContent = "";
    const positions = new Map();
    for (const { nodes } of days) {
      for (const node of nodes) positions.set(node.nodeId, routeNodePosition(node, nodes.length));
    }
    // 날짜 머리줄
    const header = doc.createElement("ol");
    header.className = "route-map-days";
    for (const { day } of days) {
      const label = doc.createElement("li");
      label.textContent = t("{0}일", day);
      label.style.left = `${positions.get(days[day - 1].nodes[0].nodeId).x}%`;
      if (day === today) label.classList.add("is-today");
      if (ROUTE_TREASURE_DAYS.includes(day)) label.classList.add("is-treasure");
      header.append(label);
    }
    // 선(SVG). 걸어온 길은 금색, 오늘 갈 수 있는 길은 점선으로 빛난다.
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(svgNs, "svg");
    svg.setAttribute("class", "route-map-lines");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    const pendingFrom = this.mode === "pick" ? takenNodeIds.at(-1) : null;
    for (const { nodes } of days) {
      for (const node of nodes) {
        for (const nextId of node.next) {
          const from = positions.get(node.nodeId);
          const to = positions.get(nextId);
          const line = doc.createElementNS(svgNs, "line");
          line.setAttribute("x1", String(from.x));
          line.setAttribute("y1", String(from.y));
          line.setAttribute("x2", String(to.x));
          line.setAttribute("y2", String(to.y));
          line.setAttribute("vector-effect", "non-scaling-stroke");
          line.setAttribute("data-from", node.nodeId);
          line.setAttribute("data-to", nextId);
          let kind = "route-line";
          if (taken.has(node.nodeId) && (taken.has(nextId) || nextId === currentNodeId)) kind += " is-taken";
          else if (node.nodeId === pendingFrom && reachable.has(nextId)) kind += " is-open";
          line.setAttribute("class", kind);
          svg.append(line);
        }
      }
    }
    const layer = doc.createElement("div");
    layer.className = "route-map-nodes";
    for (const { day, nodes } of days) {
      for (const node of nodes) {
        const type = getRouteNodeType(node.type);
        const button = doc.createElement("button");
        button.type = "button";
        button.className = `route-node risk-${type.risk}`;
        button.dataset.nodeId = node.nodeId;
        button.dataset.nodeType = node.type;
        button.style.left = `${positions.get(node.nodeId).x}%`;
        button.style.top = `${positions.get(node.nodeId).y}%`;
        button.style.setProperty("--icon", String(ROUTE_ICON_INDEX[node.type]));
        const isReachable = reachable.has(node.nodeId);
        const isTaken = taken.has(node.nodeId);
        if (isReachable) button.classList.add("is-reachable");
        if (isReachable && this.mode === "pick" && this.walkoutsYesterday > 0 && isCalmRouteType(node.type)) {
          button.classList.add("has-catch-up");
        }
        if (isTaken) button.classList.add("is-taken");
        if (node.nodeId === currentNodeId) button.classList.add("is-current");
        if (day < today && !isTaken) button.classList.add("is-past");
        if (node.nodeId === this.selectedNodeId) button.classList.add("is-selected");
        // 가진 카드가 이 칸에서 켜지면 칸 귀퉁이에 표시(좋은 효과 수, 벌점만 있으면 빨강).
        const hooks = day >= today ? routeTypeCardHooks(this.ownedIds ?? [], node.type).filter((hit) => hit.kind === "today") : [];
        const good = new Set(hooks.filter((hit) => hit.tone > 0).map((hit) => hit.cardId)).size;
        const bad = new Set(hooks.filter((hit) => hit.tone < 0).map((hit) => hit.cardId)).size;
        let label = t("{0}일차 {1} · {2}", day, t(type.displayName), t(type.description));
        if (good > 0) label += ` · ${t("내 카드 {0}장 켜짐", good)}`;
        if (bad > 0) label += ` · ${t("내 카드 {0}장 벌점", bad)}`;
        button.setAttribute("aria-label", label);
        const icon = doc.createElement("span");
        icon.className = "route-node-icon";
        icon.setAttribute("aria-hidden", "true");
        const reward = doc.createElement("span");
        reward.className = "route-node-reward";
        reward.setAttribute("aria-hidden", "true");
        reward.textContent = type.reward > 0 ? "✦".repeat(type.reward) : "";
        button.append(icon, reward);
        if (good > 0 || bad > 0) {
          const badge = doc.createElement("span");
          badge.className = `route-node-synergy ${good > 0 ? "is-good" : "is-bad"}`;
          badge.setAttribute("aria-hidden", "true");
          badge.textContent = good > 0 ? String(good) : "!";
          button.append(badge);
        }
        if (node.nodeId === this.pinnedNodeId) button.append(this.#pinMarker());
        if (node.nodeId === currentNodeId) {
          const here = doc.createElement("span");
          here.className = "route-node-here";
          here.setAttribute("aria-hidden", "true");
          button.append(here);
        }
        button.addEventListener("click", () => this.#select(node.nodeId));
        button.addEventListener("focus", () => this.#preview(node.nodeId));
        button.addEventListener("mouseenter", () => this.#preview(node.nodeId));
        layer.append(button);
      }
    }
    layer.addEventListener("mouseleave", () => this.#preview(null));
    this.board.append(header, svg, layer);
  }

  /** 마우스·포커스가 올라간 칸을 잠깐 보여 준다. null이면 고른 칸으로 돌아간다. */
  #preview(nodeId) {
    if (this.busy) return;
    const shown = this.previewNodeId ?? this.selectedNodeId;
    this.previewNodeId = nodeId;
    if ((nodeId ?? this.selectedNodeId) !== shown) {
      this.#renderDetail();
      this.#highlightPlan(nodeId ?? this.selectedNodeId);
    }
  }

  /** 계획의 출발점: 고르기에서는 오늘 갈 수 있는 칸, 보기에서는 오늘(지금) 칸. */
  #startNodeIds() {
    if (!this.projection) return [];
    if (this.mode === "pick") return this.projection.reachableNodeIds ?? [];
    return this.projection.currentNodeId ? [this.projection.currentNodeId] : [];
  }

  /** 오늘부터 이 칸까지 갈 길(보상이 가장 큰 길). 지난 날 칸이나 갈 수 없는 칸이면 null. */
  #planFor(nodeId) {
    const node = this.#nodeById(nodeId);
    if (!node || node.day < (this.projection?.day ?? 1)) return null;
    return planRoutePath(this.projection, this.#startNodeIds(), nodeId);
  }

  /** 계획한 길의 칸과 선을 금빛으로 표시한다(마우스를 올리거나 Tab으로 포커스한 칸까지). */
  #highlightPlan(nodeId) {
    const plan = this.#planFor(nodeId) ?? [];
    const planned = new Set(plan.map((node) => node.nodeId));
    const edges = new Set();
    for (let index = 1; index < plan.length; index += 1) edges.add(`${plan[index - 1].nodeId}>${plan[index].nodeId}`);
    const from = this.mode === "pick" ? this.projection?.takenNodeIds?.at(-1) : null;
    if (from && plan[0]) edges.add(`${from}>${plan[0].nodeId}`);
    for (const button of this.board.querySelectorAll(".route-node")) {
      button.classList.toggle("is-planned", planned.has(button.dataset.nodeId) && plan.length > 1);
    }
    for (const line of this.board.querySelectorAll(".route-line")) {
      line.classList.toggle("is-planned", edges.has(`${line.getAttribute("data-from")}>${line.getAttribute("data-to")}`));
    }
    this.board.dataset.planning = plan.length > 1 ? "true" : "false";
  }

  #select(nodeId) {
    if (this.busy) return;
    // r13-ui: 앞날 칸을 누르면 그 칸까지 갈 길을 고정한다(한 번 더 누르면 푼다). 오늘 칸은 예전처럼 고르기만.
    if (this.#isPinnable(nodeId)) this.#setPin(this.pinnedNodeId === nodeId && this.selectedNodeId === nodeId ? null : nodeId);
    this.selectedNodeId = nodeId;
    this.previewNodeId = nodeId;
    for (const button of this.board.querySelectorAll(".route-node")) {
      button.classList.toggle("is-selected", button.dataset.nodeId === nodeId);
    }
    this.#renderDetail();
    this.#highlightPlan(nodeId);
  }

  // ── r13-ui: 길 고정 ──────────────────────────────────────────────────────────────
  /** 고정할 수 있는 칸: 오늘보다 뒤이고, 오늘 출발점에서 이어지는 칸(출발점 자신은 아니다). */
  #isPinnable(nodeId) {
    const node = this.#nodeById(nodeId);
    if (!node || node.day <= (this.projection?.day ?? 1)) return false;
    if (this.#startNodeIds().includes(nodeId)) return false;
    return Boolean(this.#planFor(nodeId));
  }

  /** 다른 판이거나, 고정한 칸으로 가는 길이 끊겼거나, 그날이 지났으면 고정을 푼다. */
  #refreshPin() {
    const days = this.projection?.days ?? [];
    const key = days.map((entry) => entry.nodes.map((node) => `${node.nodeId}:${node.type}`).join(",")).join("|");
    if (this.pinnedRouteKey !== key) {
      this.pinnedRouteKey = key;
      this.pinnedNodeId = null;
    }
    if (this.pinnedNodeId && !this.#isPinnable(this.pinnedNodeId)) this.pinnedNodeId = null;
  }

  #setPin(nodeId) {
    this.pinnedNodeId = nodeId;
    for (const marker of this.board.querySelectorAll(".route-node-pin")) marker.remove();
    if (nodeId) this.board.querySelector(`[data-node-id="${nodeId}"]`)?.append(this.#pinMarker());
    this.#highlightPin();
  }

  #pinMarker() {
    const marker = this.root.createElement("span");
    marker.className = "route-node-pin";
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }

  /** 고정한 길은 마우스를 다른 칸에 올려도 점선으로 남는다(미리 보는 길은 금빛 실선). */
  #highlightPin() {
    const plan = this.pinnedNodeId ? this.#planFor(this.pinnedNodeId) ?? [] : [];
    const pinned = new Set(plan.map((node) => node.nodeId));
    const edges = new Set();
    for (let index = 1; index < plan.length; index += 1) edges.add(`${plan[index - 1].nodeId}>${plan[index].nodeId}`);
    const from = this.mode === "pick" ? this.projection?.takenNodeIds?.at(-1) : this.projection?.currentNodeId;
    if (from && plan[0] && plan[0].nodeId !== from) edges.add(`${from}>${plan[0].nodeId}`);
    for (const button of this.board.querySelectorAll(".route-node")) {
      button.classList.toggle("is-pinned", pinned.has(button.dataset.nodeId));
      const label = button.getAttribute("aria-label")?.replace(` · ${t("고정한 길")}`, "") ?? "";
      button.setAttribute("aria-label", button.dataset.nodeId === this.pinnedNodeId ? `${label} · ${t("고정한 길")}` : label);
    }
    for (const line of this.board.querySelectorAll(".route-line")) {
      line.classList.toggle("is-pinned", edges.has(`${line.getAttribute("data-from")}>${line.getAttribute("data-to")}`));
    }
    this.board.dataset.pinned = plan.length > 0 ? "true" : "false";
  }

  /** 칸 설명 맨 위: 고정했는지, 누르면 고정된다는 안내. */
  #renderPinRow(node) {
    if (!this.#isPinnable(node.nodeId)) return;
    const doc = this.root;
    const isPinned = this.pinnedNodeId === node.nodeId;
    const row = doc.createElement("div");
    row.className = `route-detail-pin${isPinned ? " is-pinned" : ""}`;
    row.append(Object.assign(doc.createElement("span"), {
      className: "route-detail-pin-text",
      textContent: isPinned ? t("고정한 길 — 닫아도 남아요") : t("누르면 이 칸까지 갈 길을 고정해요"),
    }));
    if (isPinned) {
      const unpin = doc.createElement("button");
      unpin.type = "button";
      unpin.className = "btn-secondary route-detail-unpin";
      unpin.textContent = t("고정 풀기");
      unpin.addEventListener("click", () => {
        this.#setPin(null);
        this.#renderDetail();
      });
      row.append(unpin);
    }
    this.detail.append(row);
  }
  // ── r13-ui end ──

  /** 오늘 붙는 효과 칩, 이 칸에서 이어지는 다음 날 칸, 다음 보물 상자 날. 표시 전용. */
  #renderDetailExtras(node, type) {
    const doc = this.root;
    const specs = effectChipSpecs(type.effects ?? {}, { reputationDelta: type.reputationDelta ?? 0 });
    if (specs.length > 0) {
      const chips = doc.createElement("div");
      chips.className = "route-detail-chips";
      for (const spec of specs) chips.append(chip(doc, spec));
      this.detail.append(chips);
    }
    // r12: 장날 칸이면 그날 특가 재료(철이 있는 판만).
    const dealId = node.type === "market" ? this.projection?.marketDeals?.[node.day] ?? null : null;
    if (dealId) {
      const row = doc.createElement("div");
      row.className = "route-detail-chips route-detail-deal";
      if (INGREDIENT_ICON_PATH[dealId]) row.append(iconImage(doc, INGREDIENT_ICON_PATH[dealId], { className: "route-detail-deal-icon" }));
      row.append(Object.assign(doc.createElement("span"), { className: "route-detail-subhead", textContent: t("장날 특가") }));
      row.append(chip(doc, { icon: EFFECT_ICON_PATH.market, tone: "good",
        text: t("{0} {1}%", t(seasonIngredientName(dealId) ?? dealId), MARKET_DEAL_RULES.discountBp / 100) }));
      this.detail.append(row);
    }
    this.#renderOwnedHooks(node);
    this.#renderPlanSummary(node);
    if (this.walkoutsYesterday > 0 && node.day === this.projection?.day) {
      const help = catchUpForWalkouts(this.walkoutsYesterday, { calmDay: isCalmRouteType(node.type) });
      const row = doc.createElement("div");
      row.className = `route-detail-chips route-detail-catch-up${help.active ? "" : " is-waiting"}`;
      row.append(Object.assign(doc.createElement("span"), {
        className: "route-detail-subhead",
        textContent: help.active ? t("동네 인심") : t("동네 인심 없음 — 북적이는 날이에요"),
      }));
      if (help.active) {
        for (const spec of effectChipSpecs({ patienceBonusMs: help.patienceBonusMs })) row.append(chip(doc, spec));
        if (help.priceBonusBp > 0) {
          row.append(chip(doc, { icon: EFFECT_ICON_PATH.price, tone: "good",
            text: t("첫 {0}접시 값 +{1}%", help.plateLimit, help.priceBonusBp / 100) }));
        }
      }
      this.detail.append(row);
    }
    const nextNodes = (node.next ?? []).map((nodeId) => this.#nodeById(nodeId)).filter(Boolean);
    if (nextNodes.length > 0) {
      const section = doc.createElement("div");
      section.className = "route-detail-next";
      section.append(Object.assign(doc.createElement("span"), {
        className: "route-detail-subhead",
        textContent: t("{0}일차로 이어지는 길", node.day + 1),
      }));
      const list = doc.createElement("ul");
      for (const next of nextNodes) {
        const nextType = getRouteNodeType(next.type);
        const item = doc.createElement("li");
        item.className = `risk-${nextType?.risk ?? 0}`;
        const icon = doc.createElement("span");
        icon.className = "route-detail-icon";
        icon.style.setProperty("--icon", String(ROUTE_ICON_INDEX[next.type] ?? 0));
        icon.setAttribute("aria-hidden", "true");
        item.append(icon, Object.assign(doc.createElement("span"), { textContent: t(nextType?.displayName ?? next.type) }));
        list.append(item);
      }
      section.append(list);
      this.detail.append(section);
    }
    const taken = (this.projection?.takenNodeIds ?? []).map((nodeId) => this.#nodeById(nodeId)).filter(Boolean)
      .sort((a, b) => a.day - b.day);
    if (taken.length > 0) {
      const section = doc.createElement("div");
      section.className = "route-detail-path";
      section.append(Object.assign(doc.createElement("span"), {
        className: "route-detail-subhead",
        textContent: t("지나온 길"),
      }));
      const strip = doc.createElement("ol");
      for (const step of taken) {
        const stepType = getRouteNodeType(step.type);
        const item = doc.createElement("li");
        item.title = t("{0}일차 {1}", step.day, t(stepType?.displayName ?? step.type));
        const icon = doc.createElement("span");
        icon.className = "route-detail-icon";
        icon.style.setProperty("--icon", String(ROUTE_ICON_INDEX[step.type] ?? 0));
        icon.setAttribute("aria-hidden", "true");
        item.append(icon, Object.assign(doc.createElement("small"), { textContent: String(step.day) }));
        strip.append(item);
      }
      section.append(strip);
      this.detail.append(section);
    }
    const treasureDay = ROUTE_TREASURE_DAYS.find((day) => day > node.day);
    if (treasureDay) {
      this.detail.append(Object.assign(doc.createElement("p"), {
        className: "route-detail-treasure",
        textContent: t("다음 보물 상자: {0}일차", treasureDay),
      }));
    }
  }

  /** 이 칸에서 켜지는 내 카드(좋은 효과는 초록, 벌점은 빨강)와 이 칸을 지나면 커지는 카드. */
  #renderOwnedHooks(node) {
    const doc = this.root;
    const hits = routeTypeCardHooks(this.ownedIds ?? [], node.type);
    if (hits.length === 0) return;
    const row = doc.createElement("div");
    row.className = "route-detail-owned";
    row.append(Object.assign(doc.createElement("span"), { className: "route-detail-subhead", textContent: t("내 카드") }));
    const list = doc.createElement("ul");
    const seen = new Set();
    for (const hit of hits) {
      if (seen.has(hit.cardId) || seen.size >= OWNED_HOOKS_SHOWN) continue;
      seen.add(hit.cardId);
      const card = getRunUpgradeCard(hit.cardId);
      const item = doc.createElement("li");
      item.className = hit.tone < 0 ? "is-bad" : hit.kind === "grows" ? "is-grows" : "is-good";
      const path = CARD_ICON_PATH[hit.cardId];
      if (path) item.append(iconImage(doc, path, { className: "route-detail-owned-icon", alt: "" }));
      const sign = hit.kind === "grows" ? "↑" : hit.tone < 0 ? "−" : "+";
      item.append(Object.assign(doc.createElement("span"), { textContent: `${t(card?.displayName ?? hit.cardId)} ${sign}` }));
      item.title = `${t(card?.displayName ?? hit.cardId)} · ${t(hit.label)}`;
      list.append(item);
    }
    const more = new Set(hits.map((hit) => hit.cardId)).size - seen.size;
    if (more > 0) list.append(Object.assign(doc.createElement("li"), { className: "is-more", textContent: `+${more}` }));
    row.append(list);
    this.detail.append(row);
  }

  /**
   * 길 요약. 오늘 칸이면 그 칸에서 끝까지 어느 길로든 최대 몇 칸(앞길 최대), 앞날 칸이면 오늘부터
   * 그 칸까지 계획한 길에서 지나는 칸 수. 보물은 늘, 다른 묶음은 1칸 이상일 때만 보인다.
   */
  #renderPlanSummary(node) {
    const doc = this.root;
    const today = this.projection?.day ?? 1;
    if (node.day < today) return;
    const isStart = this.#startNodeIds().includes(node.nodeId);
    const plan = isStart ? null : this.#planFor(node.nodeId);
    if (!isStart && !plan) {
      if (node.day > today) {
        this.detail.append(Object.assign(doc.createElement("p"), { className: "route-detail-hint", textContent: t("이 칸으로 가는 길은 이미 지났어요.") }));
      }
      return;
    }
    const counts = isStart ? routeAheadMax(this.projection, node.nodeId) : summarizeRoutePath(plan);
    const section = doc.createElement("div");
    section.className = `route-detail-plan ${isStart ? "is-ahead" : "is-path"}`;
    section.append(Object.assign(doc.createElement("span"), {
      className: "route-detail-subhead",
      textContent: isStart ? t("이 칸부터 끝까지 최대") : t("이 칸까지 계획한 길 ({0}일, 위험 {1})", counts.days, counts.risk),
    }));
    const list = doc.createElement("ul");
    for (const view of ROUTE_PLAN_VIEW) {
      const value = counts[view.category] ?? 0;
      if (value === 0 && view.category !== "treasure") continue;
      const item = doc.createElement("li");
      item.dataset.category = view.category;
      const icon = doc.createElement("span");
      icon.className = "route-detail-icon";
      icon.style.setProperty("--icon", String(view.icon));
      icon.setAttribute("aria-hidden", "true");
      item.append(icon, Object.assign(doc.createElement("b"), { textContent: String(value) }),
        Object.assign(doc.createElement("small"), { textContent: view.label }));
      list.append(item);
    }
    section.append(list);
    this.detail.append(section);
  }

  /** 고르기 창 안내: 오늘 칸이면 한 번 더 누르기, 앞날 칸이면 오늘 어느 칸으로 가야 이어지는지(빛나는 길의 첫 칸). */
  #pickHint(node, pickable) {
    if (pickable) return t("한 번 더 누르면 이 칸을 고를 수 있어요.");
    const today = this.projection?.day ?? 1;
    if (node.day <= today) return t("오늘은 갈 수 없는 칸이에요.");
    // 갈 수 없는 앞날 칸은 아래 길 요약이 "이미 지났어요"라고 말한다.
    const first = this.#planFor(node.nodeId)?.[0];
    if (!first) return null;
    return t("{0}일 뒤의 칸이에요. 오늘 {1} 칸으로 가면 이 길로 이어져요.", node.day - today,
      t(getRouteNodeType(first.type)?.displayName ?? first.type));
  }

  #renderDetail() {
    const doc = this.root;
    const nodeId = this.previewNodeId ?? this.selectedNodeId;
    const node = this.#nodeById(nodeId);
    this.detail.textContent = "";
    if (!node) {
      this.detail.append(Object.assign(doc.createElement("p"), { textContent: t("칸을 누르면 효과가 보여요.") }));
      return;
    }
    const type = getRouteNodeType(node.type);
    const head = doc.createElement("div");
    head.className = "route-detail-head";
    const icon = doc.createElement("span");
    icon.className = "route-detail-icon";
    icon.style.setProperty("--icon", String(ROUTE_ICON_INDEX[node.type]));
    icon.setAttribute("aria-hidden", "true");
    const name = doc.createElement("strong");
    name.textContent = t(type.displayName);
    const day = doc.createElement("small");
    day.textContent = t("{0}일차", node.day);
    head.append(icon, name, day);
    const description = doc.createElement("p");
    description.className = "route-detail-effect";
    description.textContent = t(type.description);
    const meters = doc.createElement("dl");
    meters.className = "route-detail-meters";
    const risk = doc.createElement("div");
    risk.className = `risk-${type.risk}`;
    risk.append(
      Object.assign(doc.createElement("dt"), { textContent: t("위험도") }),
      Object.assign(doc.createElement("dd"), { textContent: `${pips(type.risk)} ${riskLabel(type.risk)}` }),
    );
    const reward = doc.createElement("div");
    reward.className = "route-detail-reward";
    reward.append(
      Object.assign(doc.createElement("dt"), { textContent: t("보상") }),
      Object.assign(doc.createElement("dd"), { textContent: pips(type.reward) }),
    );
    meters.append(risk, reward);
    this.detail.append(head, description, meters);
    this.#renderPinRow(node); // r13-ui
    const pickable = this.mode === "pick" && this.projection.reachableNodeIds.includes(node.nodeId);
    const showGo = pickable && node.nodeId === this.selectedNodeId;
    // 고르기 안내는 칸 설명 바로 아래(작은 화면에서도 스크롤 없이 보인다). "이 길로 간다"는 맨 아래에 붙는다.
    if (this.mode === "pick" && !showGo) {
      const hint = this.#pickHint(node, pickable);
      if (hint) this.detail.append(Object.assign(doc.createElement("p"), { className: "route-detail-hint", textContent: hint }));
    }
    this.#renderDetailExtras(node, type);
    if (showGo) {
      const go = doc.createElement("button");
      go.type = "button";
      go.className = "btn-primary route-detail-go";
      go.dataset.routeAction = "pick";
      go.textContent = t("이 길로 간다");
      go.addEventListener("click", () => this.#pick(node.nodeId, go));
      this.detail.append(go);
    }
  }

  async #pick(nodeId, button) {
    if (this.busy) return;
    this.busy = true;
    button.disabled = true;
    let result;
    try {
      result = await this.onPick({ nodeId });
    } catch (error) {
      result = { ok: false, code: error?.code ?? "UNKNOWN" };
    }
    this.busy = false;
    if (result?.ok) {
      this.close();
      return;
    }
    button.disabled = false;
    this.status.textContent = t("선택하지 못했어요. ({0})", result?.code ?? "UNKNOWN");
  }

  #renderLegend() {
    const doc = this.root;
    this.legend.textContent = "";
    for (const typeId of ROUTE_LEGEND_ORDER) {
      const type = getRouteNodeType(typeId);
      const item = doc.createElement("li");
      item.className = `risk-${type.risk}`;
      const icon = doc.createElement("span");
      icon.className = "route-legend-icon";
      icon.style.setProperty("--icon", String(ROUTE_ICON_INDEX[typeId]));
      icon.setAttribute("aria-hidden", "true");
      item.append(icon, doc.createTextNode(t(type.displayName)));
      this.legend.append(item);
    }
    const key = doc.createElement("li");
    key.className = "route-legend-key";
    key.textContent = t("테두리 색 = 위험(초록 안전 → 빨강 매우 위험) · ✦ = 보상 · 숫자 = 그 칸에서 켜지는 내 카드 · 칸에 올리면 갈 길이 빛나고, 누르면 고정돼요");
    this.legend.append(key);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.previewNodeId = null;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.#publish(false);
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose({ mode: this.mode });
  }

  destroy() {
    this.focusManager.deactivate({ returnFocus: false });
    this.closeButton.removeEventListener("click", this.handleClose);
  }

  #publish(open) {
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor !== "function") return;
    this.root.dispatchEvent(new EventConstructor("ui:modal-context-change", {
      detail: Object.freeze({ modal: "route-map", open }),
    }));
  }
}
