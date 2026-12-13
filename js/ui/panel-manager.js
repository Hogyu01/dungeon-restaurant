import { freezeDeep } from "../core/result.js";
import { FocusManager } from "./focus-manager.js";
import { t } from "./i18n.js";

export const STATIC_PANEL_DEFINITIONS = freezeDeep({
  board: {
    label: t("길드 게시판"),
    body: t("시장·계약·메뉴 계획을 확인합니다."),
  },
  stove: {
    label: t("조리대"),
    body: t("주문 Recipe의 Timing Cook을 시작합니다."),
  },
  counter: {
    label: t("카운터"),
    body: t("완성한 요리와 서빙 대상을 확인합니다."),
  },
  storage: {
    label: t("식재료 보관고"),
    body: t("재료 lot: 0개 · 운반 중 dish: 없음"),
  },
});

// 작업 설비 창 배치(표시 전용). 창이 설비와 주인장을 덮지 않도록, 둘을 감싼 칸(keep) 둘레의 빈 곳에
// 창을 붙인다. 먼저 방 아래쪽(설비는 모두 방 위쪽 벽에 있다), 안 들어가면 설비 오른쪽, 왼쪽, 위쪽 순.
// 어디에도 다 안 들어가면 가장 많이 보이는 쪽에 두고 창 안을 스크롤한다. 너무 좁으면 예전처럼 가운데.
const ANCHOR_GAP_PX = 14;
const ANCHOR_EDGE_PX = 10;
const ANCHOR_MIN_WIDTH_PX = 460;
const ANCHOR_MIN_HEIGHT_PX = 240;
const ANCHOR_MAX_WIDTH_PX = 1080;
const ANCHOR_SIDES = Object.freeze(["below", "right", "left", "above"]);

function relativeRect(rect, origin) {
  return {
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    right: rect.right - origin.left,
    bottom: rect.bottom - origin.top,
  };
}

function finiteRect(rect) {
  return Boolean(rect) && ["left", "top", "right", "bottom"].every((key) => Number.isFinite(rect[key])) &&
    rect.right > rect.left && rect.bottom > rect.top;
}

/**
 * 설비 창을 놓을 후보 칸들. keep(설비+주인장)과 stage(방 그림) 모두 overlay 기준 좌표다.
 * 모든 칸은 방 그림(stage) 안에 둔다. 오른쪽 영업 일지(주문 쪽지·장부)는 창을 연 채로도 읽혀야 하므로
 * 창이 그 위로 넘어가지 않는다(예전에는 1366x768에서 화로 창이 주문 목록을 덮었다).
 */
export function stationPanelRegions({ keep, stage, bounds }) {
  const inner = {
    left: Math.max(bounds.left + ANCHOR_EDGE_PX, stage.left + ANCHOR_EDGE_PX),
    right: Math.min(bounds.right - ANCHOR_EDGE_PX, stage.right - ANCHOR_EDGE_PX),
    top: Math.max(bounds.top + ANCHOR_EDGE_PX, stage.top + ANCHOR_EDGE_PX),
    bottom: Math.min(bounds.bottom - ANCHOR_EDGE_PX, stage.bottom - ANCHOR_EDGE_PX),
  };
  const regions = {
    below: { left: inner.left, right: inner.right, top: keep.bottom + ANCHOR_GAP_PX, bottom: inner.bottom },
    right: { left: keep.right + ANCHOR_GAP_PX, right: inner.right, top: inner.top, bottom: inner.bottom },
    left: { left: inner.left, right: keep.left - ANCHOR_GAP_PX, top: inner.top, bottom: inner.bottom },
    above: { left: inner.left, right: inner.right, top: inner.top, bottom: keep.top - ANCHOR_GAP_PX },
  };
  return ANCHOR_SIDES.map((side) => ({ side, ...regions[side] }))
    .map((region) => ({
      ...region,
      width: Math.min(ANCHOR_MAX_WIDTH_PX, region.right - region.left),
      height: region.bottom - region.top,
    }))
    .filter((region) => region.width >= ANCHOR_MIN_WIDTH_PX && region.height >= ANCHOR_MIN_HEIGHT_PX);
}

/** 후보 칸마다 그 폭에서의 창 높이(naturalHeight)를 받아, 다 들어가는 첫 칸이나 가장 많이 보이는 칸을 고른다. */
export function chooseStationPanelRegion(regions, naturalHeightFor) {
  let best = null;
  for (const region of regions) {
    const naturalHeight = naturalHeightFor(region.width);
    if (!Number.isFinite(naturalHeight) || naturalHeight <= 0) continue;
    const shown = Math.min(1, region.height / naturalHeight);
    const candidate = { ...region, naturalHeight, shown };
    if (shown >= 1) return candidate;
    if (!best || shown > best.shown + 0.02) best = candidate;
  }
  return best;
}

/** 고른 칸 안에서 창의 left/top/width/maxHeight. 옆 칸에서는 설비 쪽에 붙이고 세로로는 설비 높이에 맞춘다. */
export function placeStationPanel(region, keep) {
  const height = Math.min(region.naturalHeight, region.height);
  let left;
  if (region.side === "right") left = region.left;
  else if (region.side === "left") left = region.right - region.width;
  else left = region.left + (region.right - region.left - region.width) / 2;
  let top;
  if (region.side === "below") top = region.top;
  else if (region.side === "above") top = region.bottom - height;
  else {
    const keepMiddle = (keep.top + keep.bottom) / 2;
    top = Math.min(Math.max(keepMiddle - height / 2, region.top), region.bottom - height);
  }
  return {
    side: region.side,
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(region.width),
    maxHeight: Math.floor(region.height),
  };
}

function projectionFor(semantic, projection = {}) {
  const definition = STATIC_PANEL_DEFINITIONS[semantic] ?? {
    label: semantic,
    body: t("{0} 상호작용", semantic),
  };
  if (semantic !== "storage") return definition;
  const lots = Array.isArray(projection.lots) ? projection.lots : [];
  const carriedDish = projection.carriedDish ?? null;
  return {
    label: definition.label,
    body: t("재료 lot: {0}개 · 운반 중 dish: {1}", lots.length, carriedDish?.recipeId ?? t("없음")),
  };
}

/** DOM-only panel adapter; zone occupancy remains authoritative in StaticZoneController. */
export class PanelManager {
  constructor({
    root,
    overlay,
    title,
    body,
    closeButton,
    canvas,
    onContextChange = null,
  }) {
    if (!root || typeof root.querySelector !== "function") throw new TypeError("PanelManager root document가 필요합니다.");
    for (const [field, value] of Object.entries({ overlay, title, body, closeButton, canvas })) {
      if (!value) throw new TypeError(`PanelManager ${field} 요소가 필요합니다.`);
    }
    if (onContextChange !== null && typeof onContextChange !== "function") {
      throw new TypeError("PanelManager onContextChange는 함수 또는 null이어야 합니다.");
    }
    this.root = root;
    this.overlay = overlay;
    this.title = title;
    this.body = body;
    this.closeButton = closeButton;
    this.canvas = canvas;
    this.onContextChange = onContextChange;
    this.activeZoneId = null;
    this.activeSemantic = null;
    this.openState = false;
    this.anchor = null;
    this.anchorLayoutKey = null;
    this.anchorFrame = 0;
    this.anchorResizeObserver = null;
    this.onAnchorResize = () => this.#scheduleAnchorLayout();
    this.focusManager = new FocusManager({
      root,
      container: overlay,
      onEscape: () => this.close(),
      returnTarget: canvas,
    });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  get isOpen() {
    return this.openState;
  }

  open({
    zoneId, semantic, label = undefined, body = undefined, projection = undefined, actions = [],
    renderContent = null, anchor = null,
  }) {
    if (typeof zoneId !== "string" || zoneId.length === 0 ||
        typeof semantic !== "string" || semantic.length === 0) {
      throw new TypeError("Panel open에는 zoneId와 semantic이 필요합니다.");
    }
    const resolved = projectionFor(semantic, projection);
    this.activeZoneId = zoneId;
    this.activeSemantic = semantic;
    this.openState = true;
    this.title.textContent = label ?? resolved.label;
    this.activeRenderContent = typeof renderContent === "function" ? renderContent : null;
    if (typeof renderContent === "function") {
      this.body.textContent = "";
      this.overlay.querySelector(".panel")?.classList.add("panel--rich");
      renderContent(this.body, this.root);
    } else {
      this.overlay.querySelector(".panel")?.classList.remove("panel--rich");
      this.#renderBody(body ?? resolved.body, actions);
    }
    // CSS가 설비 종류에 따라 뒤 배경을 다르게 어둡게 한다(작업 설비는 방이 보이게 옅게).
    this.overlay.dataset.semantic = semantic;
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.#startAnchor(typeof anchor === "function" ? anchor : null);
    this.onContextChange?.(true, this.snapshot());
    this.focusManager.activate({ initialFocus: this.closeButton });
    return this.snapshot();
  }

  /** Task 24 최소 배선: 텍스트 본문 아래에 real command를 dispatch하는 button과 결과 한 줄을 붙인다. */
  #renderBody(bodyText, actions) {
    this.body.textContent = "";
    this.body.append(this.root.createTextNode(bodyText));
    if (!Array.isArray(actions) || actions.length === 0) return;
    const resultLine = this.root.createElement("p");
    resultLine.className = "panel-action-result";
    for (const action of actions) {
      const button = this.root.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.addEventListener("click", async () => {
        button.disabled = true;
        resultLine.textContent = t("처리 중...");
        try {
          const result = await action.onClick();
          resultLine.textContent = result?.ok
            ? t("완료: {0}", action.label)
            : t("실패: {0}", result?.code ?? "UNKNOWN");
        } catch (error) {
          resultLine.textContent = t("오류: {0}", error instanceof Error ? error.message : String(error));
        } finally {
          button.disabled = false;
        }
      });
      this.body.append(button);
    }
    this.body.append(resultLine);
  }

  /** Redraws a rich panel in place, for when the game state under it changed. */
  refresh() {
    if (!this.openState || !this.activeRenderContent) return false;
    const focused = this.root.activeElement;
    const hadFocusInside = this.body.contains(focused);
    const focusedAction = hadFocusInside ? focused?.dataset?.serviceAction ?? null : null;
    this.body.textContent = "";
    this.activeRenderContent(this.body, this.root);
    this.layoutAnchor();
    if (!hadFocusInside) return true;
    const sameAction = focusedAction
      ? this.body.querySelector(`[data-service-action="${focusedAction}"]`)
      : null;
    (sameAction ?? this.body.querySelector("button:not([disabled])") ?? this.closeButton)?.focus?.({ preventScroll: true });
    return true;
  }

  close({ returnFocus = true } = {}) {
    this.activeRenderContent = null;
    const previous = this.snapshot();
    this.activeZoneId = null;
    this.activeSemantic = null;
    this.openState = false;
    this.#stopAnchor();
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    delete this.overlay.dataset.semantic;
    this.onContextChange?.(false, previous);
    this.focusManager.deactivate({ returnFocus });
    return previous;
  }

  destroy() {
    this.#stopAnchor();
    this.focusManager.destroy();
  }

  /**
   * 작업 설비 창: anchor()가 돌려주는 {keep, stage}(client px)를 피해 창을 붙인다. keep은 설비와
   * 주인장을 감싼 칸, stage는 방 그림 칸이다. 창 크기나 내용이 바뀌면 다시 놓는다.
   */
  #startAnchor(anchor) {
    this.#stopAnchor();
    this.anchor = anchor;
    if (!anchor) return;
    const view = this.root.defaultView;
    view?.addEventListener?.("resize", this.onAnchorResize);
    if (typeof view?.ResizeObserver === "function") {
      this.anchorResizeObserver = new view.ResizeObserver(this.onAnchorResize);
      this.anchorResizeObserver.observe(this.body);
    }
    this.layoutAnchor();
  }

  #stopAnchor() {
    const view = this.root.defaultView;
    view?.removeEventListener?.("resize", this.onAnchorResize);
    this.anchorResizeObserver?.disconnect();
    this.anchorResizeObserver = null;
    if (this.anchorFrame) view?.cancelAnimationFrame?.(this.anchorFrame);
    this.anchorFrame = 0;
    this.anchor = null;
    this.#clearAnchorLayout();
  }

  #scheduleAnchorLayout() {
    const view = this.root.defaultView;
    if (!this.anchor || this.anchorFrame || typeof view?.requestAnimationFrame !== "function") return;
    this.anchorFrame = view.requestAnimationFrame(() => {
      this.anchorFrame = 0;
      this.layoutAnchor();
    });
  }

  #clearAnchorLayout() {
    this.anchorLayoutKey = null;
    this.overlay.classList.remove("panel-overlay--anchored");
    delete this.overlay.dataset.anchorSide;
    for (const name of ["--keep-x", "--keep-y", "--keep-r"]) this.overlay.style.removeProperty(name);
    const panel = this.overlay.querySelector(".panel");
    if (!panel) return;
    for (const name of ["left", "top", "width", "max-width", "max-height"]) panel.style.removeProperty(name);
  }

  /** 지금 창을 설비 옆 빈 곳에 놓는다. 놓을 곳이 없으면 가운데(기본 CSS)로 둔다. 놓은 쪽을 돌려준다. */
  layoutAnchor() {
    const panel = this.overlay.querySelector(".panel");
    if (!this.openState || !this.anchor || !panel || typeof this.overlay.getBoundingClientRect !== "function") return null;
    let geometry = null;
    try {
      geometry = this.anchor();
    } catch {
      geometry = null;
    }
    const box = this.overlay.getBoundingClientRect();
    if (!geometry || !finiteRect(geometry.keep) || !finiteRect(geometry.stage) || !(box.width > 0 && box.height > 0)) {
      this.#clearAnchorLayout();
      return null;
    }
    const keep = relativeRect(geometry.keep, box);
    const stage = relativeRect(geometry.stage, box);
    // 창(window) 밖으로 나간 overlay 부분에는 놓지 않는다(좁은 창에서 방이 세로로 길어질 때).
    const view = this.root.defaultView;
    const bounds = {
      left: Math.max(0, -box.left),
      top: Math.max(0, -box.top),
      right: Math.min(box.width, (view?.innerWidth ?? box.right) - box.left),
      bottom: Math.min(box.height, (view?.innerHeight ?? box.bottom) - box.top),
    };
    const regions = stationPanelRegions({ keep, stage, bounds });
    // 재는 동안에는 창을 왼쪽 위에 겹쳐 두고 높이 제한을 푼다(transform이 없는 offsetHeight로 잰다).
    this.overlay.classList.add("panel-overlay--anchored");
    const previous = { width: panel.style.width, maxHeight: panel.style.maxHeight, maxWidth: panel.style.maxWidth };
    panel.style.maxWidth = "none";
    panel.style.maxHeight = "none";
    const region = chooseStationPanelRegion(regions, (width) => {
      panel.style.width = `${width}px`;
      return panel.offsetHeight;
    });
    if (!region) {
      Object.assign(panel.style, previous);
      this.#clearAnchorLayout();
      return null;
    }
    const place = placeStationPanel(region, keep);
    panel.style.left = `${place.left}px`;
    panel.style.top = `${place.top}px`;
    panel.style.width = `${place.width}px`;
    panel.style.maxHeight = `${place.maxHeight}px`;
    this.overlay.dataset.anchorSide = place.side;
    // 뒤 배경은 설비 자리만 밝게 남긴다(스포트라이트).
    const keepX = (keep.left + keep.right) / 2;
    const keepY = (keep.top + keep.bottom) / 2;
    const keepR = Math.max(keep.right - keep.left, keep.bottom - keep.top) / 2;
    this.overlay.style.setProperty("--keep-x", `${Math.round(keepX)}px`);
    this.overlay.style.setProperty("--keep-y", `${Math.round(keepY)}px`);
    this.overlay.style.setProperty("--keep-r", `${Math.round(keepR)}px`);
    this.anchorLayoutKey = `${place.side}:${place.left},${place.top},${place.width},${place.maxHeight}`;
    return place.side;
  }

  snapshot() {
    return freezeDeep({
      isOpen: this.openState,
      activeZoneId: this.activeZoneId,
      activeSemantic: this.activeSemantic,
      anchorSide: this.overlay.dataset?.anchorSide ?? null,
      title: this.title.textContent,
      body: this.body.textContent,
    });
  }
}
