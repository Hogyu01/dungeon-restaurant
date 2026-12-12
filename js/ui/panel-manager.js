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
    renderContent = null,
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
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    delete this.overlay.dataset.semantic;
    this.onContextChange?.(false, previous);
    this.focusManager.deactivate({ returnFocus });
    return previous;
  }

  destroy() {
    this.focusManager.destroy();
  }

  snapshot() {
    return freezeDeep({
      isOpen: this.openState,
      activeZoneId: this.activeZoneId,
      activeSemantic: this.activeSemantic,
      title: this.title.textContent,
      body: this.body.textContent,
    });
  }
}
