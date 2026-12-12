/**
 * Task 33 / Requirement 12.4 — mandatory first-campaign guidance covering Planning/Service/
 * Settlement purpose, movement, action, pause, and the PLANNING_READY rollback boundary, in one
 * short line each. Step-by-step guidance comes from the day-1 world pointers (onboarding-hints.js).
 * "Start without hints" closes this screen and turns those pointers off; either button leads
 * straight into Day 1 Planning.
 */

const STORAGE_KEY = "dungeon-restaurant.onboarding-seen.v1";

// 짧게: 자세한 건 첫날 월드 안 화살표 힌트(onboarding-hints.js)가 그때그때 알려 준다.
const GUIDANCE_ITEMS = Object.freeze([
  { title: t("준비"), body: t("길드 게시판에서 재료를 사고 오늘 메뉴를 정해요.") },
  { title: t("영업"), body: t("주문이 오면 화로에서 요리해 손님에게 가져다줘요.") },
  { title: t("정산"), body: t("영업이 끝나면 이익을 확인하고 다음 날로 넘어가요.") },
  { title: t("조작"), body: t("WASD·방향키로 이동, E·Enter·Space·클릭으로 사용해요. 일시정지는 HUD 버튼이에요.") },
  { title: t("되돌리기 경계"), body: t("영업을 시작하면 그날 준비로 되돌릴 수 없어요.") },
]);

function readSeenFlag(storage) {
  try {
    return storage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSeenFlag(storage) {
  try {
    storage?.setItem(STORAGE_KEY, "1");
  } catch {
    // localStorage 접근 불가(private mode 등)는 guidance 반복 표시로만 이어지는 UI 편의 저하일 뿐이므로 무시한다.
  }
}

export class OnboardingGuide {
  constructor({ root, overlay, list, closeButton, storage = null, skipHintsButton = null, onSkipHints = () => undefined }) {
    for (const [field, value] of Object.entries({ root, overlay, list, closeButton })) {
      if (!value) throw new TypeError(`OnboardingGuide ${field} 요소가 필요합니다.`);
    }
    this.root = root;
    this.overlay = overlay;
    this.list = list;
    this.closeButton = closeButton;
    this.storage = storage;
    // "안내 없이 시작": 이 창을 닫으면서 첫날 화살표 힌트도 끈다(설정에서 다시 켤 수 있다).
    this.skipHintsButton = skipHintsButton;
    this.onSkipHints = onSkipHints;
    this.focusManager = new FocusManager({
      root,
      container: overlay,
      onEscape: () => this.closeButton.click(),
    });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  shouldShow() {
    return !readSeenFlag(this.storage);
  }

  show() {
    this.list.textContent = "";
    for (const item of GUIDANCE_ITEMS) {
      const li = this.root.createElement("li");
      const strong = this.root.createElement("strong");
      strong.textContent = `${item.title} — `;
      li.append(strong, this.root.createTextNode(item.body));
      this.list.append(li);
    }
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.#publishModalContextChange(true);
    this.focusManager.activate({ initialFocus: this.closeButton });
    return new Promise((resolve) => {
      const onSkip = () => {
        this.onSkipHints();
        onClose();
      };
      const onClose = () => {
        this.closeButton.removeEventListener("click", onClose);
        this.skipHintsButton?.removeEventListener("click", onSkip);
        this.overlay.classList.add("hidden");
        this.overlay.setAttribute("aria-hidden", "true");
        this.root.documentElement.dataset.modalOpen = "closed";
        this.focusManager.deactivate({ returnFocus: false });
        this.#publishModalContextChange(false);
        writeSeenFlag(this.storage);
        resolve();
      };
      this.closeButton.addEventListener("click", onClose);
      this.skipHintsButton?.addEventListener("click", onSkip);
    });
  }

  destroy() {
    this.focusManager.destroy();
  }

  #publishModalContextChange(open) {
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor !== "function") return;
    this.root.dispatchEvent(new EventConstructor("ui:modal-context-change", {
      detail: Object.freeze({ modal: "onboarding", open }),
    }));
  }
}
import { FocusManager } from "./focus-manager.js";
import { t } from "./i18n.js";
