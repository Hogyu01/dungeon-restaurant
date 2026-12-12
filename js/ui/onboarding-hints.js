/**
 * 첫날 안내 힌트. 월드 안의 화살표(길드 게시판 → 화로 → 손님)와, 지도·카드·유물·사건 창을
 * 처음 열 때 한 줄 설명을 보여 준다. 플레이어가 그 행동을 한 번 하면 그 힌트는 다시 안 나온다.
 *
 * "본 힌트" 기록은 조작키·언어처럼 설정 저장소(localStorage)에 따로 둔다. 캠페인 저장
 * (canonical save)에는 넣지 않으므로 저장 해시와 저장 검증기는 그대로다. 게임 규칙도 건드리지 않는다.
 */
import { t } from "./i18n.js";

export const HINTS_STORAGE_KEY = "dungeonRestaurant.settings.hints.v1";

/** 월드 화살표 순서. anchor는 가리킬 곳(설비 semantic 또는 요리를 기다리는 손님). */
export const WORLD_HINT_STEPS = Object.freeze([
  Object.freeze({ id: "board-menu", anchor: "board", text: t("게시판에서 재료를 사고 메뉴를 정해요") }),
  Object.freeze({ id: "board-start", anchor: "board", text: t("게시판에서 영업을 시작해요") }),
  Object.freeze({ id: "hearth", anchor: "stove", text: t("주문이 왔어요. 화로에서 요리해요") }),
  Object.freeze({ id: "serve", anchor: "guest", text: t("주문한 손님에게 가져다줘요") }),
]);

/** 창을 처음 열 때 한 번 보여 주는 한 줄 설명. */
export const FIRST_TIME_TIPS = Object.freeze({
  "route-map": t("하루에 한 칸씩 가요. 테두리 색은 위험, ✦는 보상이에요."),
  card: t("초록 칩은 이득, 빨간 칩은 대가예요. 고른 카드는 계속 쌓여요."),
  relic: t("유물은 판이 끝날 때까지 남아요. 같은 계열을 모으면 보너스가 붙어요."),
  incident: t("둘 중 하나를 골라요. 칩으로 얻는 것과 잃는 것을 비교하세요."),
});

const KNOWN_IDS = new Set([
  ...WORLD_HINT_STEPS.map((step) => step.id),
  ...Object.keys(FIRST_TIME_TIPS).map((kind) => `tip.${kind}`),
]);

export function defaultHintSettings() {
  return Object.freeze({ enabled: true, seen: Object.freeze([]) });
}

export function normalizeHintSettings(raw) {
  if (!raw || typeof raw !== "object") return defaultHintSettings();
  const seen = Array.isArray(raw.seen)
    ? [...new Set(raw.seen.filter((id) => typeof id === "string" && KNOWN_IDS.has(id)))].sort()
    : [];
  return Object.freeze({ enabled: raw.enabled !== false, seen: Object.freeze(seen) });
}

export function readHintSettings(storage) {
  try {
    const text = storage?.getItem?.(HINTS_STORAGE_KEY);
    return normalizeHintSettings(text ? JSON.parse(text) : null);
  } catch {
    return defaultHintSettings();
  }
}

export function writeHintSettings(storage, settings) {
  const normalized = normalizeHintSettings(settings);
  try {
    storage?.setItem?.(HINTS_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    // 저장을 못 하면 다음에 힌트가 한 번 더 보일 뿐이다.
    return false;
  }
}

/** 게임 상태에서 힌트 진행에 필요한 사실만 뽑는다(읽기 전용). */
export function hintFacts(snapshot) {
  const orders = snapshot?.service?.orders ?? [];
  return Object.freeze({
    phase: snapshot?.runtimePhase ?? null,
    menuLocked: Boolean(snapshot?.menu?.locked),
    activeOrders: orders.filter((order) => order.state === "ACTIVE").length,
    carrying: Boolean(snapshot?.service?.carriedDishId),
    served: orders.some((order) => order.state === "COMPLETED"),
  });
}

const AFTER_PLANNING = new Set(["SERVICE", "PAUSED", "SETTLEMENT", "TERMINAL"]);

/** 이번 상태로 끝났다고 볼 수 있는 단계 id. 한 번 끝나면 기록에 남는다. */
export function completedStepIds(facts) {
  const done = [];
  if (facts.menuLocked || AFTER_PLANNING.has(facts.phase)) done.push("board-menu");
  if (AFTER_PLANNING.has(facts.phase)) done.push("board-start");
  if (facts.carrying || facts.served) done.push("hearth");
  if (facts.served) done.push("serve");
  return done;
}

/** 지금 보여 줄 월드 힌트 하나(없으면 null). */
export function activeWorldHint(facts, settings) {
  if (!settings.enabled) return null;
  const seen = new Set(settings.seen);
  const open = (id) => !seen.has(id);
  if (facts.phase === "PLANNING") {
    if (!facts.menuLocked && open("board-menu")) return WORLD_HINT_STEPS[0];
    if (facts.menuLocked && open("board-start")) return WORLD_HINT_STEPS[1];
    return null;
  }
  if (facts.phase !== "SERVICE") return null;
  if (facts.carrying) return open("serve") ? WORLD_HINT_STEPS[3] : null;
  if (facts.activeOrders > 0 && open("hearth")) return WORLD_HINT_STEPS[2];
  return null;
}

export class OnboardingHints {
  constructor({ storage = null } = {}) {
    this.storage = storage;
    this.settings = readHintSettings(storage);
    this.listeners = new Set();
  }

  get enabled() {
    return this.settings.enabled;
  }

  /** 아직 안 끝난 월드 힌트가 있는지(건너뛰기 버튼 표시용). */
  get hasPendingWorldHints() {
    if (!this.settings.enabled) return false;
    const seen = new Set(this.settings.seen);
    return WORLD_HINT_STEPS.some((step) => !seen.has(step.id));
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 매 프레임 호출된다. 끝난 단계를 기록하고, 지금 보여 줄 힌트를 돌려준다. */
  update(snapshot) {
    const facts = hintFacts(snapshot);
    const newlyDone = completedStepIds(facts).filter((id) => !this.settings.seen.includes(id));
    if (newlyDone.length > 0) this.#save({ ...this.settings, seen: [...this.settings.seen, ...newlyDone] });
    return activeWorldHint(facts, this.settings);
  }

  /** 처음 여는 창이면 한 줄 설명을 돌려주고 본 것으로 기록한다. */
  takeTip(kind) {
    const text = FIRST_TIME_TIPS[kind];
    const id = `tip.${kind}`;
    if (!text || !this.settings.enabled || this.settings.seen.includes(id)) return null;
    this.#save({ ...this.settings, seen: [...this.settings.seen, id] });
    return text;
  }

  /** 모든 힌트 끄기. 설정에서 다시 켤 수 있다. */
  skipAll() {
    this.setEnabled(false);
  }

  /** 다시 켜면 처음부터 다시 보여 준다. */
  setEnabled(enabled) {
    this.#save(enabled ? { enabled: true, seen: [] } : { ...this.settings, enabled: false });
  }

  #save(next) {
    this.settings = normalizeHintSettings(next);
    writeHintSettings(this.storage, this.settings);
    for (const listener of this.listeners) listener(this.settings);
  }
}

const TIP_MODALS = Object.freeze({
  "route-map": "#route-map-overlay",
  upgrade: "#upgrade-overlay",
  incident: "#incident-overlay",
});

/**
 * 지도·카드·유물·사건 창이 열릴 때(ui:modal-context-change) 처음이면 제목 아래에 한 줄을 끼운다.
 * 창이 닫히면 그 줄을 지운다. 돌려준 함수로 연결을 끊는다.
 */
export function attachFirstTimeTips(root, hints) {
  const onModal = (event) => {
    const selector = TIP_MODALS[event.detail?.modal];
    const overlay = selector ? root.querySelector(selector) : null;
    const panel = overlay?.querySelector(".credits-panel");
    if (!panel) return;
    panel.querySelector(".first-time-tip")?.remove();
    if (!event.detail.open) return;
    const kind = event.detail.modal === "upgrade"
      ? (overlay.dataset.treasure === "true" ? "relic" : "card")
      : event.detail.modal;
    const text = hints.takeTip(kind);
    if (!text) return;
    const tip = root.createElement("p");
    tip.className = "first-time-tip";
    tip.setAttribute("role", "note");
    tip.dataset.tip = kind;
    tip.textContent = text;
    const heading = panel.querySelector(".route-map-heading, .incident-heading, h2");
    if (heading?.parentElement === panel) heading.after(tip);
    else panel.prepend(tip);
  };
  root.addEventListener("ui:modal-context-change", onModal);
  return () => root.removeEventListener("ui:modal-context-change", onModal);
}
