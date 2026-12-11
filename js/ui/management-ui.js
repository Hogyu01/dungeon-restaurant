import { isRushTime } from "../domain/demand.js";
import { t } from "./i18n.js";
/**
 * Task 33 — Requirement 12.3 required projections that don't belong to any single zone panel:
 * the always-visible campaign HUD (day/cash/debt/reputation/pause) and the Settlement drill-down
 * shown when `settlement.day-sealed` fires. Pure DOM writers; no domain/command logic here.
 */

const SETTLEMENT_LINES = Object.freeze([
  [t("매출"), "revenueG"],
  [t("판매 수량"), "soldQuantity"],
  [t("매출원가(COGS)"), "cogsG"],
  [t("조리 손실"), "cookingWasteExpenseG"],
  [t("고정비"), "fixedCostIncurredG"],
  [t("계약 손실"), "contractFailureLossG"],
  [t("영업이익"), "operatingProfitG"],
  [t("빚 상환"), "debtPaymentG"],
  [t("현금 변동"), "netCashChangeG"],
  [t("기말 현금"), "endingCashG"],
  [t("기말 미수금(연체)"), "endingArrearsG"],
]);

const PHASE_LABELS = Object.freeze({
  TITLE: t("시작"),
  PLANNING: t("준비"),
  SERVICE: t("영업 중"),
  PAUSED: t("일시정지"),
  SETTLEMENT: t("정산"),
  TERMINAL: t("완료"),
});

// 영업 중에는 남은 시간을 보여 줘야 마지막 손님을 받을지, 정리할지 판단할 수 있다.
export function phaseBadgeText(phase, serviceClock) {
  const label = PHASE_LABELS[phase] ?? phase;
  if (!serviceClock) return label;
  const totalSeconds = Math.ceil(serviceClock.remainingMs / 1000);
  const clock = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
  const elapsedMs = serviceClock.durationMs - serviceClock.remainingMs;
  const rush = phase === "SERVICE" && isRushTime(elapsedMs, serviceClock.durationMs) ? t(" · 손님 몰림") : "";
  return `${label} ${clock}${rush}`;
}

function setText(root, selector, value) {
  const element = root.querySelector(selector);
  if (element) element.textContent = String(value);
}

function projectObjective(snapshot, { activeOrderCount, dishCount }) {
  switch (snapshot?.runtimePhase) {
    case "PLANNING":
      return snapshot.menu?.locked
        ? t("준비가 끝났습니다. 영업을 시작하세요")
        : t("길드 게시판에서 오늘 메뉴를 구성하세요");
    case "SERVICE":
      if ((snapshot.saleSlots?.slots ?? []).length > 0 &&
          (snapshot.saleSlots?.slots ?? []).every((slot) => slot.state === "SOLD")) {
        return t("준비한 음식이 모두 팔렸습니다. 남은 손님은 품절 처리될 수 있습니다.");
      }
      if (snapshot.service?.carriedDishId) return t("완성 요리를 주문한 손님에게 전달하세요");
      if (dishCount > 0) return t("배식대에서 완성 요리를 확인하세요");
      if (activeOrderCount > 0) return t("화로에서 들어온 주문을 조리하세요");
      return t("새 손님의 주문을 기다리는 중입니다");
    case "PAUSED":
      return t("영업이 일시정지되었습니다");
    case "SETTLEMENT":
      return t("오늘의 정산 결과를 확인하세요");
    case "TERMINAL":
      return t("14일간의 식당 운영이 끝났습니다");
    default:
      return t("오늘의 식당 운영을 준비하세요");
  }
}

function projectNextAction(snapshot, { activeOrderCount, dishCount }) {
  switch (snapshot?.runtimePhase) {
    case "PLANNING":
      return snapshot.menu?.locked ? t("길드 게시판에서 영업을 시작하세요") : t("길드 게시판에서 재료와 메뉴를 준비하세요");
    case "SERVICE":
      if (snapshot.service?.carriedDishId) return t("요리를 들고 주문한 손님의 테이블로 가세요");
      if (dishCount > 0) return t("배식대에서 완성 요리를 드세요");
      if (activeOrderCount > 0) return t("화로에서 대기 주문을 조리하세요");
      return t("손님은 앉자마자 주문해요. 인내심 막대가 닳기 전에 가져다주세요");
    case "PAUSED":
      return t("일시정지를 해제하면 영업을 계속합니다");
    case "SETTLEMENT":
      return t("결산을 확인하고 다음 날로 넘어가세요");
    default:
      return t("오늘의 준비 상태를 확인하세요");
  }
}

function updatePhaseRail(root, phase, { activeOrderCount, dishCount }) {
  const activeStep = phase === "PLANNING" ? "PLANNING"
    : phase === "SERVICE" && (activeOrderCount > 0 || dishCount > 0) ? "COOK"
      : phase === "SERVICE" || phase === "PAUSED" ? "SERVICE"
        : phase === "SETTLEMENT" || phase === "TERMINAL" ? "SETTLEMENT"
          : "PLANNING";
  for (const item of root.querySelectorAll("[data-phase-step]")) {
    const step = item.dataset.phaseStep;
    item.dataset.state = step === activeStep ? "active"
      : ["PLANNING", "SERVICE", "COOK", "SETTLEMENT"].indexOf(step) < ["PLANNING", "SERVICE", "COOK", "SETTLEMENT"].indexOf(activeStep) ? "done"
        : "pending";
  }
}

// 주문 쪽지는 매 프레임 다시 그리지 않고 키로 재사용한다. 새로 들어온 쪽지에만 `ticket-new`를
// 붙여 핀 꽂히는 연출이 한 번만 돌고, 기존 쪽지의 애니메이션은 다시 시작되지 않는다.
function updateOrderTickets(root, snapshot, guestCatalog) {
  const list = root.querySelector("#hud-order-list");
  const summary = root.querySelector("#hud-order-summary");
  if (!list || !summary) return;
  const activeOrders = (snapshot.service?.orders ?? []).filter((order) => order.state === "ACTIVE");
  const planByGuestId = new Map((snapshot.service?.plans ?? []).map((plan) => [plan.guestId, plan]));
  const guestByArchetype = new Map((guestCatalog ?? []).map((guest) => [guest.guestArchetypeId, guest]));
  const guestName = (guestId) => {
    const name = guestByArchetype.get(planByGuestId.get(guestId)?.archetypeId)?.displayName;
    return name ? t(name) : t("손님");
  };
  const recipeName = (recipeId) => t(snapshot.recipes?.definitions?.find((recipe) => recipe.recipeId === recipeId)?.displayName ?? recipeId);
  const reactingGuests = (snapshot.service?.guests ?? []).filter((guest) => guest.reaction?.kind?.startsWith("FAILURE_"));
  const wanted = [];
  for (const order of activeOrders) {
    wanted.push({
      key: `order:${order.orderId ?? `${order.guestId}:${order.recipeId}`}`,
      name: guestName(order.guestId),
      detail: recipeName(order.recipeId),
      status: t("조리 대기"),
      className: "",
    });
  }
  for (const guest of reactingGuests) {
    wanted.push({
      key: `failure:${guest.guestId}`,
      name: guestName(guest.guestId),
      detail: guest.reaction.kind === "FAILURE_STOCKOUT" ? t("품절") : t("시간 초과"),
      status: t("곧 퇴장"),
      className: "hud-order-failure",
    });
  }
  summary.textContent = activeOrders.length > 0 ? t("{0}건 대기", activeOrders.length) : reactingGuests.length > 0 ? t("실패 반응") : t("대기 없음");

  const existing = new Map();
  for (const child of [...list.children]) {
    if (child.dataset?.ticketKey) existing.set(child.dataset.ticketKey, child);
    else child.remove();
  }
  const firstRender = list.dataset.ticketsReady !== "true";
  let cursor = list.firstElementChild;
  for (const ticket of wanted) {
    let item = existing.get(ticket.key);
    if (item) {
      existing.delete(ticket.key);
    } else {
      item = root.createElement("li");
      item.dataset.ticketKey = ticket.key;
      item.append(root.createElement("strong"), root.createElement("span"), root.createElement("em"));
      if (!firstRender) item.classList.add("ticket-new");
      item.addEventListener?.("animationend", () => item.classList.remove("ticket-new"), { once: true });
    }
    const [nameEl, detailEl, statusEl] = item.children;
    if (nameEl.textContent !== ticket.name) nameEl.textContent = ticket.name;
    if (detailEl.textContent !== ticket.detail) detailEl.textContent = ticket.detail;
    if (statusEl.textContent !== ticket.status) statusEl.textContent = ticket.status;
    item.classList.toggle("hud-order-failure", ticket.className === "hud-order-failure");
    if (item !== cursor) list.insertBefore(item, cursor);
    else cursor = cursor.nextElementSibling;
  }
  for (const stale of existing.values()) stale.remove();
  list.dataset.ticketsReady = "true";
}

// 현금·평판이 바뀌면 숫자를 잠깐 튀게 해 결과를 눈으로 느끼게 한다(규칙은 건드리지 않는 연출).
function setStatText(element, text, value) {
  if (!element) return;
  if (element.textContent !== text) element.textContent = text;
  const previous = element.dataset.value === undefined ? null : Number(element.dataset.value);
  element.dataset.value = String(value);
  if (previous === null || !Number.isFinite(previous) || previous === value) return;
  const className = value > previous ? "is-bumped" : "is-dropped";
  element.classList.remove("is-bumped", "is-dropped");
  void element.offsetWidth;
  element.classList.add(className);
}

export function updateCampaignHud(root, {
  day,
  totalDays,
  cashG,
  debtG,
  reputation,
  paused,
  snapshot = null,
  guestCatalog = [],
  serviceClock = null,
  challengeLevel = 0,
}) {
  const dayEl = root.querySelector("#hud-day");
  const cashEl = root.querySelector("#hud-cash");
  const debtEl = root.querySelector("#hud-debt");
  const reputationEl = root.querySelector("#hud-reputation");
  const pauseButton = root.querySelector("#btn-pause");
  if (dayEl) dayEl.textContent = challengeLevel > 0 ? t("Day {0}/{1} · 도전 {2}", day, totalDays, challengeLevel) : `Day ${day}/${totalDays}`;
  setStatText(cashEl, t("현금 {0}G", cashG), cashG);
  setStatText(debtEl, t("부채 {0}G", debtG), -debtG);
  setStatText(reputationEl, t("평판 {0}/100", reputation), reputation);
  if (pauseButton) pauseButton.textContent = paused ? t("재개") : t("일시정지");

  if (!snapshot) return;
  const phase = snapshot.runtimePhase;
  const entries = snapshot.menu?.locked
    ? snapshot.menu.confirmedEntries
    : snapshot.menu?.draftEntries;
  const menuCount = (entries ?? []).filter(
    (entry) => entry.enabled && entry.plannedQuantity > 0,
  ).length;
  const guestCount = (snapshot.service?.guests ?? []).filter(
    (guest) => guest.state !== "EXITED",
  ).length;
  const activeOrderCount = (snapshot.service?.orders ?? []).filter(
    (order) => order.state === "ACTIVE",
  ).length;
  const dishCount = (snapshot.inventory?.completedDishes ?? []).filter(
    (dish) => dish.state === "CARRIED",
  ).length;
  const phaseEl = root.querySelector("#hud-phase");
  if (phaseEl) {
    phaseEl.textContent = phaseBadgeText(phase, serviceClock);
    phaseEl.dataset.phase = phase;
    phaseEl.dataset.rush = serviceClock && isRushTime(serviceClock.durationMs - serviceClock.remainingMs,
      serviceClock.durationMs) ? "true" : "false";
  }
  setText(root, "#hud-menu-count", menuCount);
  setText(root, "#hud-guest-count", guestCount);
  setText(root, "#hud-order-count", activeOrderCount);
  setText(root, "#hud-dish-count", dishCount);
  setText(root, "#hud-objective", projectObjective(snapshot, { activeOrderCount, dishCount }));
  setText(root, "#hud-next-action", projectNextAction(snapshot, { activeOrderCount, dishCount }));
  updatePhaseRail(root, phase, { activeOrderCount, dishCount });
  updateOrderTickets(root, snapshot, guestCatalog);
}

export class SettlementOverlay {
  constructor({ root, overlay, body, closeButton, onClose = () => undefined }) {
    for (const [field, value] of Object.entries({ root, overlay, body, closeButton })) {
      if (!value) throw new TypeError(`SettlementOverlay ${field} 요소가 필요합니다.`);
    }
    this.root = root;
    this.overlay = overlay;
    this.body = body;
    this.closeButton = closeButton;
    this.onClose = onClose;
    this.isOpen = false;
    this._onCloseClick = () => this.close();
    this._onBackdropClick = (event) => {
      if (event.target === this.overlay) this.close();
    };
    this.closeButton.addEventListener("click", this._onCloseClick);
    this.overlay.addEventListener("click", this._onBackdropClick);
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => this.close() });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  open(result, { totalDays }) {
    this.closeButton.textContent = t("다음 날로");
    this.body.textContent = "";
    for (const [label, field] of SETTLEMENT_LINES) {
      const dt = this.root.createElement("dt");
      dt.textContent = label;
      const dd = this.root.createElement("dd");
      const value = result[field];
      dd.textContent = typeof value === "number" ? `${value}${field.endsWith("G") ? "G" : ""}` : String(value);
      if (field === "netCashChangeG" && value < 0) dd.classList.add("status-danger");
      if (field === "operatingProfitG" && value < 0) dd.classList.add("status-danger");
      this.body.append(dt, dd);
    }
    const dt = this.root.createElement("dt");
    dt.textContent = "Day";
    const dd = this.root.createElement("dd");
    dd.textContent = `${result.day}/${totalDays}`;
    this.body.prepend(dd);
    this.body.prepend(dt);
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.#publishModalContextChange(true);
    this.focusManager.activate({ initialFocus: this.closeButton });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.#publishModalContextChange(false);
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose();
  }

  destroy() {
    this.close();
    this.closeButton.removeEventListener("click", this._onCloseClick);
    this.overlay.removeEventListener("click", this._onBackdropClick);
    this.focusManager.destroy();
  }

  #publishModalContextChange(open) {
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor !== "function") return;
    this.root.dispatchEvent(new EventConstructor("ui:modal-context-change", {
      detail: Object.freeze({ modal: "settlement", open }),
    }));
  }
}

/**
 * 하루 결산 뒤 준비 단계 시작에 뜨는 3택1 카드 창. 반드시 한 장을 골라야 닫힌다.
 * onPick(cardId)는 실제 command 결과({ ok, code, ... })를 돌려준다.
 */
const RARITY_LABEL = Object.freeze({ common: t("일반"), rare: t("희귀"), legendary: t("전설") });
const TAG_LABEL = Object.freeze({ hall: t("홀"), kitchen: t("주방"), ledger: t("장부") });

/** 카드 아래 한 줄: 희귀도·계열, 그리고 보유/최대 장수. */
export function upgradeCardMeta(offer) {
  const tags = (offer.tags ?? []).map((tag) => TAG_LABEL[tag] ?? tag).join("·");
  const kind = [RARITY_LABEL[offer.rarity] ?? "", tags].filter(Boolean).join(" · ");
  const stack = offer.rarity && offer.rarity !== "common"
    ? t("유물 · 한 판에 1장")
    : offer.stacks > 0 ? t("보유 {0}장 · 최대 {1}장", offer.stacks, offer.maxStacks) : t("최대 {0}장", offer.maxStacks);
  return kind ? `${kind} — ${stack}` : stack;
}

export class UpgradeCardOverlay {
  constructor({ root, overlay, cards, status, onPick, onClose = () => undefined, title = null, subtitle = null }) {
    for (const [field, value] of Object.entries({ root, overlay, cards, status })) {
      if (!value) throw new TypeError(`UpgradeCardOverlay ${field} 요소가 필요합니다.`);
    }
    if (typeof onPick !== "function") throw new TypeError("UpgradeCardOverlay에는 onPick 함수가 필요합니다.");
    this.root = root;
    this.overlay = overlay;
    this.cards = cards;
    this.status = status;
    this.onPick = onPick;
    this.onClose = onClose;
    this.title = title;
    this.subtitle = subtitle;
    this.isOpen = false;
    this.busy = false;
    // Escape로는 닫히지 않는다. 카드를 골라야 다음으로 넘어간다.
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => undefined });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  open(projection) {
    if (!projection?.pendingPick || projection.offers.length === 0) return false;
    this.cards.textContent = "";
    this.status.textContent = "";
    if (this.title) this.title.textContent = projection.treasureDay ? t("보물 상자") : t("오늘의 업그레이드");
    if (this.subtitle) {
      this.subtitle.textContent = projection.treasureDay
        ? t("유물을 하나 고를 수 있어요. 같은 계열(홀·주방·장부)을 모으면 세트 보너스가 붙어요.")
        : t("한 장을 골라요. 고른 카드는 남은 날 동안 계속 쌓여요.");
    }
    const buttons = projection.offers.map((offer) => {
      const button = this.root.createElement("button");
      button.type = "button";
      button.className = "upgrade-card";
      button.dataset.cardId = offer.cardId;
      button.dataset.rarity = offer.rarity ?? "common";
      const name = this.root.createElement("span");
      name.className = "upgrade-card-name";
      name.textContent = t(offer.displayName);
      const description = this.root.createElement("span");
      description.textContent = t(offer.description);
      const stack = this.root.createElement("span");
      stack.className = "upgrade-card-stack";
      stack.textContent = upgradeCardMeta(offer);
      button.append(name, description, stack);
      button.addEventListener("click", () => this.#pick(offer.cardId, buttons));
      return button;
    });
    this.cards.append(...buttons);
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.#publishModalContextChange(true);
    this.focusManager.activate({ initialFocus: buttons[0] });
    return true;
  }

  async #pick(cardId, buttons) {
    if (this.busy) return;
    this.busy = true;
    for (const button of buttons) button.disabled = true;
    let result;
    try {
      result = await this.onPick(cardId);
    } catch (error) {
      result = { ok: false, code: error?.code ?? "UNKNOWN" };
    }
    this.busy = false;
    if (result?.ok) {
      this.close();
      return;
    }
    for (const button of buttons) button.disabled = false;
    const message = result?.diagnostics?.find((entry) => typeof entry?.details?.message === "string")?.details?.message;
    this.status.textContent = message ?? t("카드를 고르지 못했어요. ({0})", result?.code ?? "UNKNOWN");
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.#publishModalContextChange(false);
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose();
  }

  destroy() {
    this.close();
    this.focusManager.destroy();
  }

  #publishModalContextChange(open) {
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor !== "function") return;
    this.root.dispatchEvent(new EventConstructor("ui:modal-context-change", {
      detail: Object.freeze({ modal: "upgrade", open }),
    }));
  }
}

/**
 * 갈림길 사건: 카드를 고른 뒤 하루 한 번, 둘 중 하나를 고른다. 효과는 오늘 하루만, 평판은 바로.
 * 반드시 하나를 골라야 닫힌다(Escape로 닫히지 않음). onPick(optionId)는 실제 command 결과를 돌려준다.
 */
export class IncidentOverlay {
  constructor({ root, overlay, title, description, options, status, onPick, onClose = () => undefined }) {
    for (const [field, value] of Object.entries({ root, overlay, title, description, options, status })) {
      if (!value) throw new TypeError(`IncidentOverlay ${field} 요소가 필요합니다.`);
    }
    if (typeof onPick !== "function") throw new TypeError("IncidentOverlay에는 onPick 함수가 필요합니다.");
    Object.assign(this, { root, overlay, title, description, options, status, onPick, onClose });
    this.isOpen = false;
    this.busy = false;
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => undefined });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  open(projection) {
    if (!projection?.pendingPick || !projection.incident) return false;
    const incident = projection.incident;
    this.title.textContent = t(incident.displayName);
    this.description.textContent = t(incident.description);
    this.status.textContent = "";
    this.options.textContent = "";
    const buttons = incident.options.map((option) => {
      const button = this.root.createElement("button");
      button.type = "button";
      button.className = "upgrade-card";
      button.dataset.optionId = option.optionId;
      const name = this.root.createElement("span");
      name.className = "upgrade-card-name";
      name.textContent = t(option.label);
      const effect = this.root.createElement("span");
      effect.textContent = t(option.description);
      button.append(name, effect);
      button.addEventListener("click", () => this.#pick(incident.incidentId, option.optionId, buttons));
      return button;
    });
    this.options.append(...buttons);
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.#publish(true);
    this.focusManager.activate({ initialFocus: buttons[0] });
    return true;
  }

  async #pick(incidentId, optionId, buttons) {
    if (this.busy) return;
    this.busy = true;
    for (const button of buttons) button.disabled = true;
    let result;
    try {
      result = await this.onPick({ incidentId, optionId });
    } catch (error) {
      result = { ok: false, code: error?.code ?? "UNKNOWN" };
    }
    this.busy = false;
    if (result?.ok) {
      this.close();
      return;
    }
    for (const button of buttons) button.disabled = false;
    this.status.textContent = t("선택하지 못했어요. ({0})", result?.code ?? "UNKNOWN");
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.#publish(false);
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose();
  }

  #publish(open) {
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor !== "function") return;
    this.root.dispatchEvent(new EventConstructor("ui:modal-context-change", {
      detail: Object.freeze({ modal: "incident", open }),
    }));
  }
}

/**
 * 모험가 의뢰가 끝난 날 아침에 봇짐을 풀어 보여 주는 창. 등급은 들어오는 순간에야 알 수 있으니
 * 잠깐 뜸을 들인 뒤 하나씩 보여 준다. 확인을 눌러야 다음(업그레이드 카드)으로 넘어간다.
 */
export class ContractRevealOverlay {
  constructor({ root, overlay, title, status, list, confirmButton, onClose = () => undefined, revealDelayMs = 1_500, itemDelayMs = 300 }) {
    for (const [field, value] of Object.entries({ root, overlay, title, status, list, confirmButton })) {
      if (!value) throw new TypeError(`ContractRevealOverlay ${field} 요소가 필요합니다.`);
    }
    this.root = root;
    this.overlay = overlay;
    this.title = title;
    this.status = status;
    this.list = list;
    this.confirmButton = confirmButton;
    this.onClose = onClose;
    this.revealDelayMs = revealDelayMs;
    this.itemDelayMs = itemDelayMs;
    this.isOpen = false;
    this.timers = [];
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => undefined });
    this.overlay.setAttribute("aria-hidden", "true");
    this.handleConfirm = () => this.close();
    this.confirmButton.addEventListener("click", this.handleConfirm);
  }

  /** reveals: [{ outcome: "SUCCESS"|"FAILURE", riskLabel, prepaidLostG, lines: [{ name, iconPath, quantity, gradeLabel, gradeColor, quality }] }] */
  open(reveals) {
    if (!Array.isArray(reveals) || reveals.length === 0) return false;
    this.#clearTimers();
    this.list.textContent = "";
    const anySuccess = reveals.some((reveal) => reveal.outcome === "SUCCESS");
    this.title.textContent = anySuccess ? t("모험가가 돌아왔어요") : t("모험가가 빈손으로 돌아왔어요");
    this.status.textContent = t("봇짐을 풀어 보여줍니다...");
    this.status.classList.add("reveal-waiting");
    this.confirmButton.disabled = true;
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.#publishModalContextChange(true);
    this.focusManager.activate({ initialFocus: this.confirmButton });

    const items = [];
    for (const reveal of reveals) {
      if (reveal.outcome !== "SUCCESS") {
        const item = this.root.createElement("li");
        item.className = "reveal-item reveal-failure";
        item.textContent = t("{0} 의뢰는 실패했어요. 선금 {1}G는 돌아오지 않아요.", reveal.riskLabel, reveal.prepaidLostG);
        items.push(item);
        continue;
      }
      for (const line of reveal.lines) {
        const item = this.root.createElement("li");
        item.className = "reveal-item";
        const icon = this.root.createElement("img");
        icon.className = "reveal-icon";
        icon.alt = "";
        if (line.iconPath) icon.src = line.iconPath;
        const name = this.root.createElement("span");
        name.className = "reveal-name";
        name.textContent = `${line.name} x${line.quantity}`;
        const grade = this.root.createElement("span");
        grade.className = "reveal-grade";
        grade.style.color = line.gradeColor;
        grade.style.borderColor = line.gradeColor;
        grade.textContent = t("{0} · 품질 {1}", line.gradeLabel, line.quality);
        item.append(icon, name, grade);
        items.push(item);
      }
    }
    this.timers.push(this.root.defaultView.setTimeout(() => {
      this.status.classList.remove("reveal-waiting");
      this.status.textContent = anySuccess ? t("창고에 넣어 뒀어요. 고급·희귀 재료로 만든 요리는 값을 더 받아요.") : "";
      items.forEach((item, index) => {
        this.timers.push(this.root.defaultView.setTimeout(() => {
          item.classList.add("reveal-item-in");
          this.list.append(item);
          if (index === items.length - 1) this.confirmButton.disabled = false;
        }, index * this.itemDelayMs));
      });
      if (items.length === 0) this.confirmButton.disabled = false;
    }, this.revealDelayMs));
    return true;
  }

  close() {
    if (!this.isOpen) return;
    this.#clearTimers();
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.#publishModalContextChange(false);
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose();
  }

  destroy() {
    this.close();
    this.confirmButton.removeEventListener("click", this.handleConfirm);
    this.focusManager.destroy();
  }

  #clearTimers() {
    for (const timer of this.timers) this.root.defaultView?.clearTimeout(timer);
    this.timers = [];
  }

  #publishModalContextChange(open) {
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor !== "function") return;
    this.root.dispatchEvent(new EventConstructor("ui:modal-context-change", {
      detail: Object.freeze({ modal: "contract-reveal", open }),
    }));
  }
}

const CAMPAIGN_RESULT_COPY = Object.freeze({
  VICTORY: {
    title: t("승리 · 빚을 모두 갚았습니다"),
    summary: t("14일 동안 식당을 지켜 내고 빚 0G, 평판 70 이상을 달성했습니다."),
  },
  GOAL_NOT_MET: {
    title: t("목표 미달 · 14일을 버텼습니다"),
    summary: t("파산은 피했지만 14일차 결산에서 빚 0G와 평판 70을 함께 채우지 못했습니다."),
  },
  BANKRUPTCY: {
    title: t("파산 · 식당 문을 닫았습니다"),
    summary: t("연체가 80G를 넘었거나 이틀 연속 연체되어 더 이상 운영할 수 없습니다."),
  },
});

const CAMPAIGN_RESULT_LINES = Object.freeze([
  [t("운영 일수"), "days", (value) => t("{0}/14일", value)],
  [t("남은 빚"), "debtG", (value) => `${value}G`],
  [t("평판"), "reputation", (value) => `${value}/100`],
  [t("보유 현금"), "cashG", (value) => `${value}G`],
  [t("연체"), "arrearsG", (value) => `${value}G`],
  [t("누적 매출"), "revenueG", (value) => `${value}G`],
  [t("누적 영업이익"), "terminalOperatingProfitG", (value) => `${value}G`],
]);

/**
 * 캠페인이 끝났을 때(승리·목표 미달·파산) 보여 주는 최종 결과 창. 이전에는 TERMINAL이 돼도
 * 마지막 결산 창을 닫으면 방 화면만 남아 결과를 알 수 없었다.
 */
/** 결과 창 아래 한 줄: 이기면 다음 단계에 붙는 규칙, 끝까지 깼으면 그 사실. */
export function challengeResultNote(terminalResult, challenge) {
  if (!terminalResult || terminalResult.type !== "VICTORY" || !challenge) return null;
  if (challenge.nextLevel !== null && challenge.nextLevel !== undefined) {
    const prefix = challenge.newlyUnlocked === challenge.nextLevel ? t("새 단계가 열렸어요.") : t("다음 단계가 열려 있어요.");
    return t("{0} 도전 {1}단계에는 \"{2}\" 규칙이 더 붙습니다.", prefix, challenge.nextLevel, challenge.nextRule);
  }
  if (challenge.level >= 5) return t("마지막 도전 단계까지 깼어요. 더 높은 단계는 없습니다.");
  return null;
}

/**
 * 런 요약: 점수 내역과 명성. summary = { scoreResult, renownTotal, newlyReached, nextStep, seedText }.
 * 결과 창 아래에 정의 목록(dt/dd) 한 묶음과 안내 문장들로 그린다.
 */
export function runSummaryRows(summary) {
  if (!summary?.scoreResult) return [];
  const { scoreResult } = summary;
  // 결과 창이 길어지지 않게 점수는 한 줄로: 도전 배율이 있으면 기본 점수와 배율을 같이 보인다.
  const scoreText = scoreResult.multiplierPercent !== 100
    ? t("{0}점 (기본 {1} × {2}%)", scoreResult.score, scoreResult.baseScore, scoreResult.multiplierPercent)
    : t("{0}점", scoreResult.score);
  return [
    [t("점수"), scoreText],
    [t("얻은 명성"), t("+{0} (누적 {1})", scoreResult.renown, summary.renownTotal ?? scoreResult.renown)],
  ];
}

export function runSummaryNotes(summary) {
  if (!summary) return [];
  const notes = [];
  for (const step of summary.newlyReached ?? []) notes.push(t("새로 열렸어요: {0}", t(step.title)));
  if (summary.nextStep) notes.push(t("다음 해금: {0} (명성 {1} 남음)", t(summary.nextStep.title), summary.nextStep.remaining));
  if (summary.seedText) notes.push(t("시드 {0}", summary.seedText));
  return notes;
}

export class CampaignResultOverlay {
  constructor({ root, overlay, title, summary, body, closeButton, newGameButton, onNewGame, nextLevelButton = null,
    challengeNote = null, runSummary = null, onClose = () => undefined }) {
    for (const [field, value] of Object.entries({ root, overlay, title, summary, body, closeButton, newGameButton })) {
      if (!value) throw new TypeError(`CampaignResultOverlay ${field} 요소가 필요합니다.`);
    }
    this.root = root;
    this.overlay = overlay;
    this.title = title;
    this.summary = summary;
    this.body = body;
    this.closeButton = closeButton;
    this.newGameButton = newGameButton;
    this.nextLevelButton = nextLevelButton;
    this.challengeNote = challengeNote;
    this.runSummary = runSummary;
    this.onClose = onClose;
    this.isOpen = false;
    this.challenge = null;
    this._onCloseClick = () => this.close();
    // "새 게임"은 같은 단계를 다시, "다음 단계 도전"은 방금 열린 단계로 시작한다.
    this._onNewGameClick = () => onNewGame?.(this.challenge?.level ?? 0);
    this._onNextLevelClick = () => {
      if (this.challenge?.nextLevel !== null && this.challenge?.nextLevel !== undefined) {
        onNewGame?.(this.challenge.nextLevel);
      }
    };
    this._onBackdropClick = (event) => {
      if (event.target === this.overlay) this.close();
    };
    this.closeButton.addEventListener("click", this._onCloseClick);
    this.newGameButton.addEventListener("click", this._onNewGameClick);
    this.nextLevelButton?.addEventListener("click", this._onNextLevelClick);
    this.overlay.addEventListener("click", this._onBackdropClick);
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => this.close() });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  open(terminalResult, challenge = null, runSummary = null) {
    if (!terminalResult) return;
    const copy = CAMPAIGN_RESULT_COPY[terminalResult.type] ?? CAMPAIGN_RESULT_COPY.GOAL_NOT_MET;
    this.challenge = challenge;
    this.title.textContent = challenge?.level > 0 ? t("도전 {0}단계 · {1}", challenge.level, copy.title) : copy.title;
    this.summary.textContent = copy.summary;
    this.overlay.dataset.result = terminalResult.type;
    this.body.textContent = "";
    for (const [label, field, format] of CAMPAIGN_RESULT_LINES) {
      const dt = this.root.createElement("dt");
      dt.textContent = label;
      const dd = this.root.createElement("dd");
      dd.textContent = format(terminalResult[field]);
      if ((field === "debtG" && terminalResult.debtG > 0) ||
          (field === "arrearsG" && terminalResult.arrearsG > 0) ||
          (field === "terminalOperatingProfitG" && terminalResult.terminalOperatingProfitG < 0)) {
        dd.classList.add("status-danger");
      }
      this.body.append(dt, dd);
    }
    if (this.runSummary) {
      this.runSummary.textContent = "";
      const rows = runSummaryRows(runSummary);
      if (rows.length > 0) {
        const list = this.root.createElement("dl");
        list.className = "settlement-body";
        for (const [label, value] of rows) {
          const dt = this.root.createElement("dt");
          dt.textContent = label;
          const dd = this.root.createElement("dd");
          dd.textContent = value;
          list.append(dt, dd);
        }
        this.runSummary.append(list);
      }
      for (const text of runSummaryNotes(runSummary)) {
        const line = this.root.createElement("p");
        line.className = "campaign-result-challenge";
        line.textContent = text;
        this.runSummary.append(line);
      }
      this.runSummary.classList.toggle("hidden", rows.length === 0);
    }
    const note = challengeResultNote(terminalResult, challenge);
    if (this.challengeNote) {
      this.challengeNote.textContent = note ?? "";
      this.challengeNote.classList.toggle("hidden", !note);
    }
    const hasNext = challenge?.nextLevel !== null && challenge?.nextLevel !== undefined;
    if (this.nextLevelButton) {
      this.nextLevelButton.classList.toggle("hidden", !hasNext);
      this.nextLevelButton.textContent = hasNext ? t("도전 {0}단계 시작", challenge.nextLevel) : "";
    }
    this.newGameButton.textContent = challenge?.level > 0 ? t("이 단계 다시") : t("새 게임");
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.focusManager.activate({ initialFocus: hasNext ? this.nextLevelButton : this.newGameButton });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose();
  }
}

export class SettingsOverlay {
  constructor({ root, overlay, closeButton, audioSystem, keyBindings = null }) {
    for (const [field, value] of Object.entries({ root, overlay, closeButton, audioSystem })) {
      if (!value) throw new TypeError(`SettingsOverlay ${field}가 필요합니다.`);
    }
    this.root = root;
    this.overlay = overlay;
    this.closeButton = closeButton;
    this.audioSystem = audioSystem;
    this.isOpen = false;
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => this.close() });
    this._onClose = () => this.close();
    this._onBackdrop = (event) => { if (event.target === overlay) this.close(); };
    closeButton.addEventListener("click", this._onClose);
    overlay.addEventListener("click", this._onBackdrop);
    for (const bus of ["master", "sfx", "bgm"]) {
      const slider = root.querySelector(`#audio-${bus}-volume`);
      const output = root.querySelector(`#audio-${bus}-value`);
      const mute = root.querySelector(`#audio-${bus}-muted`);
      slider?.addEventListener("input", () => {
        const volume = Number(slider.value);
        this.audioSystem.setBusVolume(bus, volume);
        if (output) output.textContent = String(volume);
      });
      mute?.addEventListener("change", () => this.audioSystem.setBusMuted(bus, mute.checked));
    }
    this.keyBindings = keyBindings;
    this.capturingAction = null;
    this.keyList = root.querySelector("#key-binding-list");
    this.keyStatus = root.querySelector("#key-binding-status");
    this.keyResetButton = root.querySelector("#btn-key-reset");
    // 키를 기다리는 동안에는 다른 키 처리(Escape로 창 닫기, 게임 이동)가 먼저 가져가지 않게 capture로 받는다.
    this._onCaptureKey = (event) => this.#captureKey(event);
    this._onKeyReset = () => {
      if (!this.keyBindings) return;
      this.keyBindings.save(this.keyBindings.defaults);
      this.#renderKeyBindings(t("기본 키로 되돌렸어요."));
    };
    this.keyResetButton?.addEventListener("click", this._onKeyReset);
    overlay.setAttribute("aria-hidden", "true");
  }

  #renderKeyBindings(message = "") {
    if (!this.keyList || !this.keyBindings) return;
    const current = this.keyBindings.load();
    this.keyList.textContent = "";
    for (const { action, label } of this.keyBindings.actions) {
      const row = this.root.createElement("div");
      row.className = "key-binding-row";
      const name = this.root.createElement("span");
      name.textContent = label;
      const button = this.root.createElement("button");
      button.type = "button";
      button.className = "btn-secondary key-binding-button";
      button.dataset.keyAction = action;
      const waiting = this.capturingAction === action;
      button.textContent = waiting ? t("키를 누르세요") : this.keyBindings.label(current[action]);
      button.setAttribute("aria-pressed", waiting ? "true" : "false");
      button.addEventListener("click", () => this.#startCapture(action));
      const fixed = this.root.createElement("span");
      fixed.className = "key-binding-fixed";
      fixed.textContent = this.keyBindings.fixedLabel(action);
      row.append(name, button, fixed);
      this.keyList.append(row);
    }
    if (this.keyStatus) this.keyStatus.textContent = message;
  }

  #startCapture(action) {
    this.capturingAction = action;
    this.root.defaultView?.addEventListener("keydown", this._onCaptureKey, true);
    this.#renderKeyBindings(t("바꿀 키를 누르세요. Esc를 누르면 그대로 둡니다."));
    this.keyList?.querySelector(`[data-key-action="${action}"]`)?.focus({ preventScroll: true });
  }

  #stopCapture() {
    this.capturingAction = null;
    this.root.defaultView?.removeEventListener("keydown", this._onCaptureKey, true);
  }

  #captureKey(event) {
    if (!this.capturingAction) return;
    event.preventDefault();
    event.stopPropagation();
    const action = this.capturingAction;
    if (event.code === "Escape") {
      this.#stopCapture();
      this.#renderKeyBindings(t("바꾸지 않았어요."));
      this.keyList?.querySelector(`[data-key-action="${action}"]`)?.focus({ preventScroll: true });
      return;
    }
    const result = this.keyBindings.rebind(this.keyBindings.load(), action, event.code);
    if (!result.ok) {
      this.#renderKeyBindings(t("{0} 키는 쓸 수 없어요. 다른 키를 누르세요.", this.keyBindings.label(event.code)));
      return;
    }
    this.#stopCapture();
    this.keyBindings.save(result.bindings);
    const swapped = result.swappedWith
      ? t(" {0}과 키를 서로 바꿨어요.", this.keyBindings.actions.find((entry) => entry.action === result.swappedWith).label)
      : "";
    this.#renderKeyBindings(t("저장했어요.{0}", swapped));
    this.keyList?.querySelector(`[data-key-action="${action}"]`)?.focus({ preventScroll: true });
  }

  open(opener = this.root.activeElement) {
    for (const bus of ["master", "sfx", "bgm"]) {
      const settings = this.audioSystem.getBusSettings(bus);
      const slider = this.root.querySelector(`#audio-${bus}-volume`);
      const output = this.root.querySelector(`#audio-${bus}-value`);
      const mute = this.root.querySelector(`#audio-${bus}-muted`);
      if (slider) slider.value = String(settings.volume);
      if (output) output.textContent = String(settings.volume);
      if (mute) mute.checked = settings.muted;
    }
    this.#renderKeyBindings();
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.focusManager.activate({ initialFocus: this.closeButton, opener });
  }

  close() {
    if (!this.isOpen) return;
    this.#stopCapture();
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.focusManager.deactivate({ returnFocus: true });
  }

  destroy() {
    this.close();
    this.closeButton.removeEventListener("click", this._onClose);
    this.overlay.removeEventListener("click", this._onBackdrop);
    this.keyResetButton?.removeEventListener("click", this._onKeyReset);
    this.focusManager.destroy();
  }
}
import { FocusManager } from "./focus-manager.js";
