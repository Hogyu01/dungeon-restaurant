import { isRushTime } from "../domain/demand.js";
import {
  getRunUpgradeCard,
  ownedCardActivity,
  projectRunUpgrades,
  RUN_UPGRADE_CATALOG,
  RUN_UPGRADE_SET_BONUSES,
  tagSetProgress,
} from "../domain/run-upgrades.js";
import { ownedSynergyGroups, routeCategoriesWanted, synergiesForPick } from "../domain/run-synergy.js";
import { catchUpForCampaign } from "../domain/catch-up.js";
import { FAST_FORWARD_TIME_SCALE } from "../domain/service-flow.js";
import { followUpIncidentPicks, getPerk, lastingIncidentPicks, projectIncident, readRunSeason } from "../domain/roguelite.js";
// r12-growth: 결과 화면의 "이번 판의 식당"
import { DECOR_CATALOG, growthDisplayName, RENOWN_TIERS } from "../domain/tavern-decor.js";
import { ART_PATH, GROWTH_ICON_ART, RENOWN_ICON_ART } from "../render/world-decor.js";
import { t } from "./i18n.js";
import { guestTicketName } from "./guest-chatter.js";
import { flyToHud, prefersReducedMotion, restartClass, setStatCounter, tallyRows } from "./juice.js";
import {
  CARD_ICON_PATH,
  EFFECT_ICON_PATH,
  GOLD_ICON_PATH,
  INCIDENT_ICON_PATH,
  RARITY_LABEL,
  TAG_ICON_PATH,
  TAG_LABEL,
  cardEffectFields,
  chip,
  effectChipSpecs,
  iconImage,
  REWARD_CHEST_OPEN_PATH,
  seasonIconPath,
  setMoneyText,
} from "./ui-icons.js";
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

function projectObjective(snapshot, { activeOrderCount, dishCount, serviceFlow = null }) {
  switch (snapshot?.runtimePhase) {
    case "PLANNING":
      // 빚은 준비 단계에서만 갚을 수 있어 14일차 장사로 번 돈은 승패에 못 쓴다. 마지막 날 아침에 먼저 알려 준다.
      if ((snapshot.campaign?.day ?? 0) >= 14 && (snapshot.economy?.debtG ?? 0) > 0) {
        return t("마지막 날: 장사 전에 길드 게시판에서 빚 {0}G를 갚아야 승리해요", snapshot.economy.debtG);
      }
      return snapshot.menu?.locked
        ? t("준비가 끝났습니다. 영업을 시작하세요")
        : t("길드 게시판에서 오늘 메뉴를 구성하세요");
    case "SERVICE":
      if (serviceFlow?.closeReason === "SOLD_OUT") return t("준비한 음식이 다 팔렸어요. 문을 닫으면 바로 정산해요");
      if (serviceFlow?.closeReason === "ALL_SERVED") return t("오늘 손님이 모두 다녀갔어요. 문을 닫으면 바로 정산해요");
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

function projectNextAction(snapshot, { activeOrderCount, dishCount, serviceFlow = null, fastForward = false }) {
  switch (snapshot?.runtimePhase) {
    case "PLANNING":
      return snapshot.menu?.locked ? t("길드 게시판에서 영업을 시작하세요") : t("길드 게시판에서 재료와 메뉴를 준비하세요");
    case "SERVICE":
      if (serviceFlow?.closeReason === "SOLD_OUT" && serviceFlow.remainingArrivals > 0) {
        return t("위 '문 닫고 정산'을 누르세요. 아직 안 온 손님 {0}명은 오지 않아요", serviceFlow.remainingArrivals);
      }
      if (serviceFlow?.closeReason) return t("위 '문 닫고 정산'을 누르면 남은 시간을 건너뛰어요");
      if (fastForward) return t("빨리 감는 중이에요. 손님이 들어오면 보통 속도로 돌아가요");
      if (serviceFlow?.canFastForward) {
        return t("다음 손님은 {0}초 뒤에 와요. 위 '빨리 감기'로 기다림을 줄여요",
          Math.max(1, Math.ceil(serviceFlow.nextArrivalInMs / 1000)));
      }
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
    const plan = planByGuestId.get(guestId);
    const name = guestByArchetype.get(plan?.archetypeId)?.displayName;
    return guestTicketName(plan, name ? t(name) : t("손님"));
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
    // r13-ui: 낮은 창에서는 쪽지 글이 한 줄로 잘리므로 전체 문장을 툴팁으로 남긴다.
    const fullText = `${ticket.name} — ${ticket.detail}`;
    if (item.title !== fullText) item.title = fullText;
    item.classList.toggle("hud-order-failure", ticket.className === "hud-order-failure");
    if (item !== cursor) list.insertBefore(item, cursor);
    else cursor = cursor.nextElementSibling;
  }
  for (const stale of existing.values()) stale.remove();
  list.dataset.ticketsReady = "true";
  // ── r13-ui: 쪽지는 처음 몇 장만 펼치고 나머지는 "+N건 더" 한 줄로 접는다. 쪽지가 패널을 다 차지하면
  // 장부와 "오늘 적용 중"이 화면 밖으로 밀렸다(1366x768에서는 쪽지 네 장이면 끝). 실패 반응 쪽지는 늘 보인다. ──
  const folded = [];
  let shown = 0;
  for (const item of list.children) {
    const fold = !item.classList.contains("hud-order-failure") && shown >= ORDER_TICKETS_SHOWN && wanted.length > ORDER_TICKETS_SHOWN + 1;
    if (!fold) shown += 1;
    item.classList.toggle("is-folded", fold);
    if (fold) folded.push(item.title);
  }
  const moreText = folded.length > 0 ? t("+{0}건 더", folded.length) : "";
  if ((list.dataset.more ?? "") !== moreText) {
    if (moreText) list.dataset.more = moreText;
    else delete list.dataset.more;
  }
  const moreTitle = folded.join("\n");
  if ((list.title ?? "") !== moreTitle) list.title = moreTitle;
  // ── r13-ui end ──
}

const ORDER_TICKETS_SHOWN = 4; // r13-ui
/** r13-ui: 문서마다 날이 넘어가기 전 마지막 HUD 스냅샷(결산 창이 열린 동안 HUD가 그날을 보여 주게). */
const lastSnapshotOfDay = new WeakMap();

// 현금·부채·평판이 바뀌면 숫자를 굴려 올리고 좋아졌는지 나빠졌는지 색으로 튀게 한다(규칙은 건드리지
// 않는 연출, juice.js). 판매 동전이 날아오는 중이면 닿을 때까지 예전 값을 보여 준다.
const debtBetter = (next, previous) => next < previous;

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
  serviceFlow = null,
  fastForward = false,
}) {
  const dayEl = root.querySelector("#hud-day");
  const cashEl = root.querySelector("#hud-cash");
  const debtEl = root.querySelector("#hud-debt");
  const reputationEl = root.querySelector("#hud-reputation");
  const pauseButton = root.querySelector("#btn-pause");
  // ── r13-ui: 결산 창이 열려 있는 동안은 아직 다음 날이 아니다. 결산하는 날과 "정산" 단계를 보여 주고,
  // 한국어에서도 "Day"가 영어로 남지 않게 "{0}/{1}일차"로 쓴다. ──
  // 장부·주문·"오늘 적용 중"은 날이 넘어가기 직전의 상태(그날 마지막으로 본 스냅샷)로 붙잡아 둔다.
  const settlingDay = Number(root.documentElement?.dataset?.settlingDay ?? 0);
  if (snapshot && Number.isSafeInteger(settlingDay) && settlingDay > 0 && settlingDay < day) {
    day = settlingDay;
    const held = lastSnapshotOfDay.get(root);
    const base = held?.campaign?.day === settlingDay ? held : snapshot;
    snapshot = { ...base, runtimePhase: "SETTLEMENT", campaign: { ...base.campaign, day: settlingDay } };
    serviceFlow = null;
    fastForward = false;
  } else if (snapshot && root && typeof root === "object") {
    lastSnapshotOfDay.set(root, snapshot);
  }
  if (dayEl) dayEl.textContent = challengeLevel > 0 ? t("{0}/{1}일차 · 도전 {2}", day, totalDays, challengeLevel) : t("{0}/{1}일차", day, totalDays);
  // ── r13-ui end ──
  setStatCounter(cashEl, cashG, (value) => t("현금 {0}G", value));
  setStatCounter(debtEl, debtG, (value) => t("부채 {0}G", value), { better: debtBetter });
  setStatCounter(reputationEl, reputation, (value) => t("평판 {0}/100", value));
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
    // r13-ui: 빨리 감는 동안은 영업 배지 앞에 "▶▶"를 붙인다(정지 화면에서도 읽힌다).
    phaseEl.textContent = `${fastForward && phase === "SERVICE" ? "▶▶ " : ""}${phaseBadgeText(phase, serviceClock)}`;
    phaseEl.dataset.phase = phase;
    phaseEl.dataset.rush = serviceClock && isRushTime(serviceClock.durationMs - serviceClock.remainingMs,
      serviceClock.durationMs) ? "true" : "false";
  }
  setText(root, "#hud-menu-count", menuCount);
  setText(root, "#hud-guest-count", guestCount);
  setText(root, "#hud-order-count", activeOrderCount);
  setText(root, "#hud-dish-count", dishCount);
  setText(root, "#hud-objective", projectObjective(snapshot, { activeOrderCount, dishCount, serviceFlow }));
  setText(root, "#hud-next-action", projectNextAction(snapshot, { activeOrderCount, dishCount, serviceFlow, fastForward }));
  updateServiceFlowButton(root, serviceFlowButtonState(serviceFlow, { fastForward }));
  if (phaseEl) phaseEl.dataset.fast = fastForward ? "true" : "false";
  updateStageFastBadge(root, fastForward);
  updatePhaseRail(root, phase, { activeOrderCount, dishCount });
  updateOrderTickets(root, snapshot, guestCatalog);
  updateLedger(root, snapshot);
  updateRunPresentation(root, snapshot);
}

/**
 * 상단 영업 흐름 버튼: 손님을 기다리는 동안 빨리 감기(누르면 켜고 끔), 더 팔 것도 기다릴 손님도 없으면
 * 문 닫고 정산. 할 수 있는 게 없으면 null(버튼을 숨긴다). serviceFlow는 js/domain/service-flow.js 값.
 */
export function serviceFlowButtonState(serviceFlow, { fastForward = false } = {}) {
  if (!serviceFlow) return null;
  if (serviceFlow.closeReason) return { action: "close", label: t("문 닫고 정산"), pressed: false };
  if (fastForward) return { action: "normal", label: t("빨리 감는 중"), pressed: true };
  if (serviceFlow.canFastForward) return { action: "fast", label: t("빨리 감기"), pressed: false };
  return null;
}

/**
 * 빨리 감는 동안 월드 틀 왼쪽 위에 "▶▶ ×4" 표를 걸고 틀 가장자리를 푸르게 물들인다. 움직임 없이도
 * 읽히는 정지 표시라서 느린 렌더러(프레임이 드문 화면)에서도 지금 빨리 감는 중인 걸 바로 알 수 있다.
 * 화살표가 흐르는 움직임은 CSS가 맡고, "동작 줄이기"면 멈춘다. 표시 전용이다.
 */
function updateStageFastBadge(root, fastForward) {
  const frame = root.querySelector(".stage-frame");
  if (!frame) return;
  const value = fastForward ? "true" : "false";
  if (frame.dataset.fast === value) return;
  frame.dataset.fast = value;
  let badge = frame.querySelector(".stage-fast-badge");
  if (!badge && fastForward) {
    badge = root.createElement("div");
    badge.className = "stage-fast-badge";
    badge.setAttribute("aria-hidden", "true");
    const arrows = root.createElement("span");
    arrows.className = "stage-fast-arrows";
    for (let index = 0; index < 3; index += 1) {
      const arrow = root.createElement("i");
      arrow.style.setProperty("--arrow-index", String(index));
      arrows.append(arrow);
    }
    const scale = root.createElement("b");
    scale.textContent = `×${FAST_FORWARD_TIME_SCALE}`;
    // r13-ui: 느린 렌더러에서는 세상이 빨라지는 게 잘 안 보인다. 글자 이름표와 틀 위쪽의 흐르는 띠를 더한다.
    const label = root.createElement("span");
    label.className = "stage-fast-label";
    label.textContent = t("빨리 감기");
    badge.append(arrows, label, scale);
    const stripe = root.createElement("div");
    stripe.className = "stage-fast-stripe";
    stripe.setAttribute("aria-hidden", "true");
    frame.append(stripe, badge);
  }
  if (badge && fastForward) restartClass(badge, "is-on");
  else badge?.classList.remove("is-on");
}

function updateServiceFlowButton(root, state) {
  const button = root.querySelector("#btn-service-flow");
  if (!button) return;
  const hidden = state === null;
  if (button.classList.contains("hidden") !== hidden) button.classList.toggle("hidden", hidden);
  if (hidden) {
    delete button.dataset.action;
    return;
  }
  if (button.dataset.action !== state.action) button.dataset.action = state.action;
  if (button.textContent !== state.label) button.textContent = state.label;
  const pressed = state.pressed ? "true" : "false";
  if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
}

const LEDGER_SPEND_CATEGORIES = new Set(["MARKET", "CONTRACT_PREPAID", "CONTRACT_BALANCE"]);

/**
 * 오른쪽 패널 "오늘의 장부": 오늘 들어온 돈과 본전(오늘 산 재료값·의뢰비 + 오늘 밤 고정비),
 * 준비한 접시 중 판 접시, 오늘 평판 변화와 놓친 손님. 상태를 읽기만 한다.
 */
export function projectLedger(snapshot) {
  const day = snapshot?.campaign?.day ?? null;
  const revenueG = snapshot?.sales?.day === day ? snapshot.sales.revenueG ?? 0 : 0;
  const soldQuantity = snapshot?.sales?.day === day ? snapshot.sales.soldQuantity ?? 0 : 0;
  let spentG = 0;
  for (const entry of snapshot?.economy?.ledger ?? []) {
    if (entry.day === day && LEDGER_SPEND_CATEGORIES.has(entry.category)) spentG += entry.amountG ?? 0;
  }
  const fixedCostG = Number.isSafeInteger(snapshot?.contracts?.fixedCostG) ? snapshot.contracts.fixedCostG : 0;
  const breakEvenG = spentG + fixedCostG;
  const slots = snapshot?.saleSlots?.day === day ? snapshot.saleSlots.slots ?? [] : [];
  const entries = snapshot?.menu?.locked ? snapshot.menu.confirmedEntries : snapshot?.menu?.draftEntries;
  const plannedFromMenu = (entries ?? []).filter((entry) => entry.enabled)
    .reduce((sum, entry) => sum + (entry.plannedQuantity ?? 0), 0);
  const plannedQuantity = Math.max(slots.length > 0 ? slots.length : plannedFromMenu, soldQuantity);
  const reputationDelta = (snapshot?.campaign?.reputationHistory ?? [])
    .filter((entry) => entry.day === day)
    .reduce((sum, entry) => sum + (entry.appliedDelta ?? 0), 0);
  const missedGuests = snapshot?.service?.unmetDemandCount ?? 0;
  return { revenueG, spentG, fixedCostG, breakEvenG, profitG: revenueG - breakEvenG, soldQuantity, plannedQuantity, reputationDelta, missedGuests };
}

function setBar(element, ratio) {
  if (!element) return;
  const width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
  if (element.style.width !== width) element.style.width = width;
}

const signed = (value) => (value > 0 ? `+${value}` : String(value));

function updateLedger(root, snapshot) {
  const section = root.querySelector("#hud-ledger");
  if (!section) return;
  const ledger = projectLedger(snapshot);
  setMoneyText(root.querySelector("#hud-ledger-revenue"), `${ledger.revenueG}G`);
  setBar(root.querySelector("#hud-ledger-revenue-bar"), ledger.breakEvenG > 0 ? ledger.revenueG / ledger.breakEvenG : (ledger.revenueG > 0 ? 1 : 0));
  setMoneyText(root.querySelector("#hud-ledger-revenue-note"), ledger.profitG >= 0 && ledger.revenueG > 0
    ? t("본전 {0}G 넘김", ledger.breakEvenG)
    : t("본전까지 {0}G", Math.max(0, ledger.breakEvenG - ledger.revenueG)));
  setText(root, "#hud-ledger-sold", ledger.plannedQuantity > 0 ? `${ledger.soldQuantity}/${ledger.plannedQuantity}` : String(ledger.soldQuantity));
  setBar(root.querySelector("#hud-ledger-sold-bar"), ledger.plannedQuantity > 0 ? ledger.soldQuantity / ledger.plannedQuantity : 0);
  setText(root, "#hud-ledger-sold-note", ledger.plannedQuantity > 0
    ? t("남은 접시 {0}", Math.max(0, ledger.plannedQuantity - ledger.soldQuantity))
    : t("메뉴 확정 전"));
  const reputationEl = root.querySelector("#hud-ledger-reputation");
  if (reputationEl) {
    setText(root, "#hud-ledger-reputation", signed(ledger.reputationDelta));
    reputationEl.dataset.tone = ledger.reputationDelta > 0 ? "good" : ledger.reputationDelta < 0 ? "bad" : "neutral";
  }
  setText(root, "#hud-ledger-reputation-note", ledger.missedGuests > 0 ? t("놓친 손님 {0}명", ledger.missedGuests) : t("놓친 손님 없음"));
  const summary = root.querySelector("#hud-ledger-summary");
  if (summary) {
    setMoneyText(summary, t("손익 {0}G", signed(ledger.profitG)));
    summary.dataset.tone = ledger.profitG > 0 ? "good" : ledger.profitG < 0 ? "bad" : "neutral";
  }
  section.dataset.state = ledger.breakEvenG > 0 && ledger.profitG >= 0 && ledger.revenueG > 0 ? "profit" : "short";
}

// 유물 막대와 "오늘 적용 중" 칸은 카드·사건이 바뀔 때만 다시 그린다(HUD는 매 프레임 갱신된다).
const runPresentationCache = new WeakMap();

function safeRunProjection(snapshot) {
  try {
    const economy = snapshot.economy ?? {};
    const known = {
      debtG: economy.debtG,
      arrearsG: economy.arrearsG ?? 0,
      catchUpActive: catchUpForCampaign(snapshot.campaign, snapshot.extensions).active,
    };
    return {
      upgrades: projectRunUpgrades(snapshot),
      incident: projectIncident(snapshot),
      activity: ownedCardActivity(snapshot.extensions, snapshot.campaign?.day ?? null, known),
      sets: tagSetProgress(snapshot.extensions),
    };
  } catch {
    return null;
  }
}

// r12: 이번 철·어제 갈림길의 뒤끝(표시 전용). 깨진 기록이면 아무것도 보이지 않는다.
function safeRunSeason(extensions) {
  try {
    return readRunSeason(extensions);
  } catch {
    return null;
  }
}

function safeFollowUps(extensions, day) {
  try {
    return followUpIncidentPicks(extensions, day);
  } catch {
    return [];
  }
}

function safeLastingPicks(extensions, day) {
  try {
    return lastingIncidentPicks(extensions, day);
  } catch {
    return [];
  }
}

const CARD_DESCRIPTION = new Map(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, card.description]));
function cardDescription(cardId) {
  return CARD_DESCRIPTION.get(cardId) ?? "";
}

/** 유물 막대 불빛: 오늘 조건이 켜졌나. */
export const RELIC_STATE_TEXT = Object.freeze({
  always: t("늘 적용"),
  on: t("오늘 켜짐"),
  plate: t("접시마다"),
  warn: t("오늘 벌점"),
  off: t("오늘 꺼짐"),
});
const HOOK_STATE_MARK = Object.freeze({ on: "●", plate: "◐", off: "○" });

/**
 * 유물 막대 툴팁: 이름, 오늘 상태, 효과 문장, 조건마다 켜짐(●)·접시마다(◐)·꺼짐(○).
 * 마우스를 올리거나 Tab으로 포커스하면 보인다(CSS :hover / :focus-visible).
 */
export function buildRelicTip(doc, card, activity) {
  const tip = span(doc, "hud-relic-tip");
  tip.setAttribute("aria-hidden", "true");
  const head = span(doc, "hud-relic-tip-head");
  head.append(span(doc, "hud-relic-tip-name", t(card.displayName)));
  const state = activity?.state ?? "always";
  head.append(span(doc, `hud-relic-tip-state is-${state}`, RELIC_STATE_TEXT[state]));
  tip.append(head);
  if (card.description) tip.append(span(doc, "hud-relic-tip-desc", t(card.description)));
  // 가진 다른 카드 중 이것과 맞물리는 카드(주제 하나당 한 줄, 두 줄까지).
  for (const combo of (card.combos ?? []).slice(0, 2)) {
    const names = combo.cardIds.slice(0, 3).map((cardId) => t(getRunUpgradeCard(cardId)?.displayName ?? cardId)).join(", ");
    const more = combo.cardIds.length > 3 ? ` +${combo.cardIds.length - 3}` : "";
    tip.append(span(doc, "hud-relic-tip-combo", t("{0} · 함께: {1}", t(combo.label), names + more)));
  }
  const hooks = activity?.hooks ?? [];
  if (hooks.length > 0) {
    const list = span(doc, "hud-relic-tip-hooks");
    for (const hook of hooks) {
      const row = span(doc, `hud-relic-tip-hook is-${hook.state}${hook.tone < 0 ? " is-bad" : ""}`);
      const times = hook.times > 1 ? ` ×${hook.times}` : "";
      row.textContent = `${HOOK_STATE_MARK[hook.state] ?? "○"} ${t(hook.label)}${times}`;
      list.append(row);
    }
    tip.append(list);
  }
  return tip;
}

function relicAriaLabel(card, activity) {
  const name = t(card.displayName);
  const state = RELIC_STATE_TEXT[activity?.state ?? "always"];
  const hooks = (activity?.hooks ?? []).map((hook) => `${t(hook.label)} ${RELIC_STATE_TEXT[hook.state] ?? ""}`.trim()).join(", ");
  return [name, state, card.description ? t(card.description) : "", hooks].filter(Boolean).join(" — ");
}

/** 보유 유물·카드 아이콘 하나. 오늘 조건이 켜졌으면 빛나고 꺼졌으면 흐려진다. 마우스·포커스로 툴팁이 열린다. */
function relicBarItem(doc, card, activity = null) {
  const item = doc.createElement("span");
  item.className = "hud-relic";
  item.setAttribute("role", "listitem");
  item.dataset.rarity = card.rarity ?? "common";
  item.dataset.cardId = card.cardId;
  item.dataset.state = activity?.state ?? "always";
  item.tabIndex = 0;
  const iconPath = CARD_ICON_PATH[card.cardId];
  if (iconPath) item.append(iconImage(doc, iconPath, { className: "hud-relic-icon" }));
  if (card.stacks > 1) {
    const count = doc.createElement("b");
    count.className = "hud-relic-count";
    count.textContent = `x${card.stacks}`;
    item.append(count);
  }
  if (["on", "warn"].includes(activity?.state)) item.append(span(doc, "hud-relic-lamp"));
  item.append(buildRelicTip(doc, card, activity));
  item.setAttribute("aria-label", relicAriaLabel(card, activity));
  return item;
}

/** 계열 진척 줄: "홀 ◆◆◆◆◆◇◇ 5/7 다음: 손님 +1명". 세트 단계 눈금은 테두리가 굵다. */
function setProgressRow(doc, entry) {
  const li = doc.createElement("li");
  li.className = `operations-run-set card-synergy--${entry.tag}`;
  li.dataset.reached = String(entry.reached.length);
  if (TAG_ICON_PATH[entry.tag]) li.append(iconImage(doc, TAG_ICON_PATH[entry.tag], { className: "operations-run-icon" }));
  li.append(span(doc, "operations-run-set-label", TAG_LABEL[entry.tag] ?? entry.tag));
  const pips = span(doc, "card-synergy-pips");
  const steps = new Set((SET_STEPS[entry.tag] ?? []).map((step) => step.points));
  for (let index = 0; index < entry.maxPoints; index += 1) {
    const pip = span(doc, `card-synergy-pip is-${index < entry.points ? "owned" : "empty"}`);
    if (steps.has(index + 1)) pip.classList.add("is-step");
    pips.append(pip);
  }
  li.append(pips);
  li.append(span(doc, "operations-run-set-count", entry.next ? `${entry.points}/${entry.next.points}` : String(entry.points)));
  const note = entry.next ? t("다음: {0}", setBonusEffectText(entry.next.description)) : t("세트 완성");
  li.append(span(doc, "operations-run-set-note", note));
  const reached = entry.reached.map((step) => setBonusEffectText(step.description)).join(", ");
  li.title = reached ? t("켜진 세트: {0}", reached) : note;
  return li;
}

const HUD_COMBOS_SHOWN = 2;

/** HUD 맞물림 줄: "조용한 날 [아이콘…] 구석자리 + 이웃의 냄비". */
function comboRow(doc, group) {
  const li = doc.createElement("li");
  li.className = "operations-run-combo";
  li.dataset.theme = group.themeId;
  li.append(span(doc, "operations-run-combo-theme", t(group.label)));
  const icons = span(doc, "operations-run-combo-icons");
  for (const cardId of group.cardIds.slice(0, 4)) {
    const path = CARD_ICON_PATH[cardId];
    if (path) icons.append(iconImage(doc, path, { className: "operations-run-combo-icon", alt: "" }));
  }
  li.append(icons);
  const names = group.cardIds.map((cardId) => t(getRunUpgradeCard(cardId)?.displayName ?? cardId));
  li.append(span(doc, "operations-run-combo-names", names.join(" + ")));
  li.title = t("{0} · 함께: {1}", t(group.label), names.join(", "));
  return li;
}

export function updateRunPresentation(root, snapshot) {
  const bar = root.querySelector("#hud-relics");
  const section = root.querySelector("#hud-run-section");
  if (!bar && !section) return;
  const economy = snapshot.economy ?? {};
  // 빚·연체가 바뀌면 빚 조건 유물의 불빛도 바뀐다. 평판 기록(놓친 손님)은 동네 인심을 바꾼다.
  const key = [snapshot.campaign?.day ?? "", snapshot.runtimePhase, economy.debtG, economy.arrearsG,
    snapshot.campaign?.reputationHistory?.length ?? 0].join("|");
  const cached = runPresentationCache.get(root);
  if (cached && cached.extensions === snapshot.extensions && cached.key === key) return;
  runPresentationCache.set(root, { extensions: snapshot.extensions, key });
  const projection = safeRunProjection(snapshot);
  const owned = projection?.upgrades.owned ?? [];
  const activityById = new Map((projection?.activity ?? []).map((entry) => [entry.cardId, entry]));
  if (bar) {
    // 툴팁을 보고 있던 아이콘은 다시 그린 뒤에도 포커스를 지킨다(키보드 사용자).
    const focusedId = root.activeElement?.closest?.("#hud-relics .hud-relic")?.dataset.cardId ?? null;
    bar.textContent = "";
    // 유물을 앞에(전설 → 희귀), 일반 카드는 뒤에.
    const order = { legendary: 0, rare: 1, common: 2 };
    const sorted = [...owned].sort((a, b) => (order[a.rarity] ?? 3) - (order[b.rarity] ?? 3));
    const ownedIds = sorted.map((card) => card.cardId);
    for (const card of sorted) {
      const combos = synergiesForPick(card.cardId, ownedIds);
      bar.append(relicBarItem(root, { ...card, description: cardDescription(card.cardId), combos }, activityById.get(card.cardId)));
    }
    bar.classList.toggle("hidden", sorted.length === 0);
    if (focusedId) bar.querySelector(`[data-card-id="${focusedId}"]`)?.focus({ preventScroll: true });
  }
  if (!section) return;
  const chipsEl = section.querySelector("#hud-run-chips");
  const notesEl = section.querySelector("#hud-run-notes");
  const setsEl = section.querySelector("#hud-run-sets");
  const summaryEl = section.querySelector("#hud-run-summary");
  chipsEl.textContent = "";
  notesEl.textContent = "";
  if (setsEl) setsEl.textContent = "";
  const specs = projection ? effectChipSpecs(projection.upgrades.effects ?? {}) : [];
  for (const spec of specs) chipsEl.append(chip(root, spec));
  // 계열 진척(점수가 있는 계열만): 세트 단계까지 몇 점 남았는지 한 줄씩.
  const sets = (projection?.sets ?? []).filter((entry) => entry.points > 0);
  if (setsEl) for (const entry of sets) setsEl.append(setProgressRow(root, entry));
  // 가진 카드끼리 맞물린 묶음(계열 점수 묶음은 위 계열 줄이 보여 주니 뺀다), 두 줄까지.
  const combos = ownedSynergyGroups(owned.map((card) => card.cardId))
    .filter((group) => !group.themeId.startsWith("family.")).slice(0, HUD_COMBOS_SHOWN);
  if (setsEl) for (const group of combos) setsEl.append(comboRow(root, group));
  const notes = [];
  const incident = projection?.incident;
  if (incident?.incident && incident.pickedOption) {
    notes.push({
      icon: INCIDENT_ICON_PATH[incident.incident.incidentId],
      text: t("오늘의 갈림길: {0} — {1}", t(incident.incident.displayName), t(incident.pickedOption.label)),
    });
  }
  // 판 끝까지 남는 갈림길 효과(오늘 고른 것은 위 줄에 이미 나온다).
  const today = snapshot.campaign?.day ?? null;
  // ── r12: 이번 철(판 내내)과 어제 갈림길의 뒤끝(오늘 하루) ──
  const season = safeRunSeason(snapshot.extensions);
  // r13-ui: 철 설명은 한 문장(세 줄짜리 글 벽)이었다. 이름 한 줄 + 효과를 "·"로 끊은 작은 줄로 나눈다.
  if (season) {
    notes.push({
      icon: seasonIconPath(season),
      text: t("이번 철 · {0}", t(season.displayName)),
      detail: t(season.description).replace(/[.。]\s*$/, "").split(/,\s*(?![^()]*\))/).join(" · "),
    });
  }
  for (const followUp of safeFollowUps(snapshot.extensions, today)) {
    if (!followUp.incident) continue;
    notes.push({
      icon: INCIDENT_ICON_PATH[followUp.incident.incidentId],
      text: t("어제 갈림길의 뒤끝: {0} — {1}", t(followUp.incident.displayName), t(followUp.option.label)),
    });
  }
  // ── r12 끝 ──
  for (const lasting of safeLastingPicks(snapshot.extensions, today)) {
    if (lasting.day === today || !lasting.incident) continue;
    notes.push({
      icon: INCIDENT_ICON_PATH[lasting.incident.incidentId],
      text: t("계속되는 갈림길: {0} — {1}", t(lasting.incident.displayName), t(lasting.option.label)),
    });
  }
  for (const note of notes) {
    const li = root.createElement("li");
    if (note.icon) li.append(iconImage(root, note.icon, { className: "operations-run-icon" }));
    const text = root.createElement("span");
    text.textContent = note.text;
    if (note.detail) { // r13-ui
      text.className = "operations-run-note-body";
      text.textContent = "";
      text.append(Object.assign(root.createElement("b"), { textContent: note.text }),
        Object.assign(root.createElement("small"), { textContent: note.detail }));
    }
    li.append(text);
    notesEl.append(li);
  }
  if (summaryEl) {
    const activity = projection?.activity ?? [];
    const conditional = activity.filter((entry) => entry.state !== "always");
    const lit = conditional.filter((entry) => entry.state === "on").length;
    const cards = owned.reduce((sum, card) => sum + card.stacks, 0);
    summaryEl.textContent = owned.length === 0 ? "" : conditional.length > 0
      ? t("카드 {0}장 · 조건 {1}/{2} 켜짐", cards, lit, conditional.length)
      : t("카드 {0}장", cards);
  }
  section.classList.toggle("hidden", specs.length === 0 && notes.length === 0 && sets.length === 0 && combos.length === 0);
}

// ---------------------------------------------------------------- r11-craft: 하루 마감 장면 (begin)
// 결산표가 뜨기 전 짧은 마감 장면(표시 전용): 걸린 간판이 내려와 "영업 중"에서 "영업 끝"으로 뒤집히고,
// 방 불빛이 어두워지는 동안 오늘 번 동전이 장부로 떨어져 매출이 적힌다. 그다음 결산표가 내려앉고 줄 집계가 돈다.
// 아무 키나 클릭으로 바로 건너뛰고(그 입력은 결산표를 누르지 않는다), "동작 줄이기"면 장면 없이 바로 결산표다.
const DAY_CLOSE_BEAT_MS = 1700;
// r13-craft: 마감 장면 소리(기존 효과음을 다시 쓴다, 효과음 음량·음소거 설정을 따른다). craft.css의 시간에 맞춘다:
// 간판이 뒤집히기 시작할 때 한 번, 동전마다 장부에 닿을 때(0.66s + i*0.09s에 떨어지기 시작해 0.34s 뒤 닿는다).
const DAY_CLOSE_SIGN_SOUND_MS = 480;
const DAY_CLOSE_COIN_LAND_MS = 1000;
const DAY_CLOSE_COIN_STEP_MS = 90;

function buildDayCloseBeat(doc, result) {
  const beat = span(doc, "day-close-beat");
  beat.setAttribute("aria-hidden", "true");
  const sign = span(doc, "day-close-sign");
  const plank = span(doc, "day-close-plank");
  plank.append(
    span(doc, "day-close-face day-close-face--open", t("영업 중")),
    span(doc, "day-close-face day-close-face--closed", t("영업 끝")),
  );
  sign.append(span(doc, "day-close-chains"), plank);
  const revenue = Math.max(0, Number(result?.revenueG) || 0);
  const ledger = span(doc, "day-close-ledger");
  const coins = span(doc, "day-close-coins");
  const coinCount = revenue > 0 ? Math.min(6, 2 + Math.floor(revenue / 60)) : 0;
  for (let index = 0; index < coinCount; index += 1) {
    const coin = iconImage(doc, GOLD_ICON_PATH, { className: "day-close-coin", alt: "" });
    coin.style.setProperty("--i", String(index));
    coin.style.setProperty("--x", `${Math.round((index - (coinCount - 1) / 2) * 16)}px`);
    coins.append(coin);
  }
  const book = span(doc, "day-close-book");
  book.append(span(doc, "day-close-page"), span(doc, "day-close-page"));
  const sum = span(doc, "day-close-sum");
  setMoneyText(sum, `+${revenue}G`);
  const plates = span(doc, "day-close-plates", t("오늘 판 접시 {0}", Math.max(0, Number(result?.soldQuantity) || 0)));
  ledger.append(coins, book, sum, plates);
  beat.append(sign, ledger);
  return beat;
}
// ---------------------------------------------------------------- r11-craft: 하루 마감 장면 (end)

export class SettlementOverlay {
  constructor({ root, overlay, body, closeButton, onClose = () => undefined, playSound = null }) {
    for (const [field, value] of Object.entries({ root, overlay, body, closeButton })) {
      if (!value) throw new TypeError(`SettlementOverlay ${field} 요소가 필요합니다.`);
    }
    // r13-craft: 마감 장면 소리. playSound("day-close.sign" | "day-close.coin")(없으면 조용하다).
    this.playSound = typeof playSound === "function" ? playSound : null;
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
    this._beat?.end();
    this._tally?.finish();
    this.body.textContent = "";
    const rows = [];
    for (const [label, field] of SETTLEMENT_LINES) {
      const dt = this.root.createElement("dt");
      dt.textContent = label;
      const dd = this.root.createElement("dd");
      const value = result[field];
      const text = typeof value === "number" ? `${value}${field.endsWith("G") ? "G" : ""}` : String(value);
      setMoneyText(dd, text);
      if (field === "netCashChangeG" && value < 0) dd.classList.add("status-danger");
      if (field === "operatingProfitG" && value < 0) dd.classList.add("status-danger");
      if (field === "netCashChangeG") {
        dt.classList.add("is-net");
        if (value > 0) dd.classList.add("status-good");
      }
      this.body.append(dt, dd);
      // 하루의 결론(현금 변동)은 다른 줄이 다 채워진 뒤 마지막에 강조해서 내려앉는다.
      rows.push({ dt, dd, text, net: field === "netCashChangeG" });
    }
    const dt = this.root.createElement("dt");
    dt.textContent = t("일차"); // r13-ui: 한국어 결산표에 "Day"가 영어로 남아 있었다.
    const dd = this.root.createElement("dd");
    dd.textContent = `${result.day}/${totalDays}`;
    this.body.prepend(dd);
    this.body.prepend(dt);
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    // r13-ui: HUD는 결산 창이 닫힐 때까지 결산하는 날을 보여 준다(updateCampaignHud).
    if (Number.isSafeInteger(result.day)) this.root.documentElement.dataset.settlingDay = String(result.day);
    this.isOpen = true;
    this.#publishModalContextChange(true);
    this.focusManager.activate({ initialFocus: this.closeButton });
    // r11-craft: 마감 장면을 먼저 보여 주고, 끝나면(또는 건너뛰면) 결산표 줄 집계를 시작한다.
    this._tally = null;
    this._beatDone = this.#playDayCloseBeat(result, () => {
      this._tally = tallyRows(this.body, rows);
    });
  }

  /** 마감 장면과 줄 집계 연출이 끝나면 resolve된다(연출이 없으면 바로). */
  get settled() {
    return (this._beatDone ?? Promise.resolve()).then(() => this._tally?.done);
  }

  /** 마감 장면이 진행 중인지(QA·캡처용). */
  get closingBeat() {
    return Boolean(this._beat);
  }

  /** QA 캡처 전용: 마감 장면을 atMs 지점에 멈춰 둔다(장면이 없으면 false). */
  holdDayCloseBeat(atMs) {
    if (!this._beat) return false;
    this.root.defaultView?.clearTimeout(this._beat.timer);
    for (const timer of this._beat.sounds ?? []) this.root.defaultView?.clearTimeout(timer);
    for (const animation of this.overlay.getAnimations?.({ subtree: true }) ?? []) {
      animation.pause();
      animation.currentTime = Math.max(0, atMs);
    }
    return true;
  }

  // r11-craft: 하루 마감 장면. onDone은 장면이 끝나거나 건너뛰거나 창이 닫힐 때 한 번 불린다.
  #playDayCloseBeat(result, onDone) {
    this._beat?.end();
    const win = this.root.defaultView;
    if (!win || prefersReducedMotion(win)) {
      onDone();
      return Promise.resolve();
    }
    const beatNode = buildDayCloseBeat(this.root, result);
    this.overlay.append(beatNode);
    this.overlay.classList.add("is-closing");
    const panel = this.overlay.querySelector(".credits-panel");
    return new Promise((resolve) => {
      const skip = (event) => {
        // 건너뛰기 입력은 보이지 않는 결산표 단추로 가지 않는다(누른 뒤 따라오는 click도 삼킨다).
        event.preventDefault();
        event.stopPropagation();
        if (event.type === "pointerdown") {
          const swallow = (click) => {
            click.preventDefault();
            click.stopPropagation();
          };
          this.overlay.addEventListener("click", swallow, { capture: true, once: true });
          win.setTimeout(() => this.overlay.removeEventListener("click", swallow, true), 600);
        }
        end();
      };
      const end = () => {
        if (this._beat?.end !== end) return;
        win.clearTimeout(this._beat.timer);
        for (const timer of this._beat.sounds ?? []) win.clearTimeout(timer);
        win.removeEventListener("keydown", skip, true);
        this.overlay.removeEventListener("pointerdown", skip, true);
        this._beat = null;
        beatNode.remove();
        this.overlay.classList.remove("is-closing");
        if (panel) restartClass(panel, "is-after-close-beat");
        onDone();
        resolve();
      };
      // r13-craft: 간판 뒤집힘과 동전 떨어짐에 소리를 맞춘다(건너뛰면 남은 소리도 멈춘다).
      const sounds = [];
      if (this.playSound) {
        const play = (name, atMs) => sounds.push(win.setTimeout(() => this.playSound?.(name), atMs));
        play("day-close.sign", DAY_CLOSE_SIGN_SOUND_MS);
        const coinCount = beatNode.querySelectorAll(".day-close-coin").length;
        for (let index = 0; index < coinCount; index += 1) {
          play("day-close.coin", DAY_CLOSE_COIN_LAND_MS + index * DAY_CLOSE_COIN_STEP_MS);
        }
      }
      this._beat = { end, timer: win.setTimeout(end, DAY_CLOSE_BEAT_MS), sounds };
      win.addEventListener("keydown", skip, true);
      this.overlay.addEventListener("pointerdown", skip, true);
    });
  }

  close() {
    if (!this.isOpen) return;
    this._beat?.end();
    this._tally?.finish();
    this._tally = null;
    this.isOpen = false;
    delete this.root.documentElement.dataset.settlingDay; // r13-ui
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

/** 카드 아래 한 줄: 희귀도·계열, 그리고 보유/최대 장수. */
export function upgradeCardMeta(offer) {
  const tags = (offer.tags ?? []).map((tag) => TAG_LABEL[tag] ?? tag).join("·");
  const kind = [RARITY_LABEL[offer.rarity] ?? "", tags].filter(Boolean).join(" · ");
  const stack = upgradeCardStackText(offer);
  return kind ? `${kind} — ${stack}` : stack;
}

// 고른 카드: "획득!" 띠와 빛이 잠깐 머문 뒤(PICK_HOLD_MS) 그림이 HUD로 날아가고, PICK_CLOSE_MS에 창이 닫힌다.
const PICK_HOLD_MS = 420;
const PICK_CLOSE_MS = 820;
// style.css의 card-deal과 같은 값: 카드 한 장 0.5초, 장마다 0.14초 늦게, 첫 장은 0.08초 뒤.
const DEAL_MS = 500;
const DEAL_STAGGER_MS = 140;
const DEAL_LEAD_MS = 80;
// 보물 상자·연회 전리품: 상자가 떨어져 흔들리다 빛과 함께 열린 뒤(reward.css의 reward-reveal) 카드가 나온다.
const REVEAL_LEAD_MS = 1050;
// 카드가 다 놓인 뒤 잠깐 숨을 고른 다음에야 고를 수 있다(급히 누른 클릭이 첫 카드로 가지 않게).
const PICK_READY_HOLD_MS = 250;

/** 카드 창의 출처별 제목·설명·연출 아이콘(map-icons.png 칸 번호, null이면 상자 연출 없음). */
const REWARD_SOURCE_VIEW = Object.freeze({
  daily: { icon: null, title: t("오늘의 업그레이드"), subtitle: t("한 장을 골라요. 고른 카드는 남은 날 동안 계속 쌓여요.") },
  treasure: {
    icon: 9,
    title: t("보물 상자"),
    subtitle: t("유물을 하나 고를 수 있어요. 같은 계열(홀·주방·장부)을 모으면 세트 보너스가 붙어요."),
  },
  elite: {
    icon: 8,
    title: t("연회 전리품"),
    subtitle: t("어제 원정대 연회를 치러 낸 보답이에요. 유물을 하나 고를 수 있어요."),
  },
});

function waitMs(win, ms) {
  return new Promise((resolve) => (win ? win.setTimeout(resolve, ms) : setTimeout(resolve, ms)));
}

/** 보물 상자(연회 깃발)가 떨어져 흔들리다 빛을 내며 열리는 연출. 표시 전용(클릭을 막지 않는다). */
export function buildRewardReveal(doc, icon) {
  const wrap = span(doc, "reward-reveal");
  wrap.setAttribute("aria-hidden", "true");
  const sprite = span(doc, "reward-reveal-icon route-detail-icon");
  sprite.style.setProperty("--icon", String(icon));
  wrap.append(span(doc, "reward-reveal-rays"), span(doc, "reward-reveal-glow"), sprite);
  // 보물 상자는 섬광과 함께 뚜껑이 열린 그림으로 바뀐다(연회 깃발은 그대로).
  if (icon === REWARD_SOURCE_VIEW.treasure.icon) {
    wrap.append(iconImage(doc, REWARD_CHEST_OPEN_PATH, { className: "reward-reveal-open", alt: "" }));
  }
  wrap.append(span(doc, "reward-reveal-flash"));
  return wrap;
}

/** 카드 아래 한 줄: 몇 장 가졌는지, 몇 장까지인지. 유물은 한 판에 1장. */
export function upgradeCardStackText(offer) {
  if (offer.rarity && offer.rarity !== "common") return t("유물 · 한 판에 1장");
  return offer.stacks > 0 ? t("보유 {0}장 · 최대 {1}장", offer.stacks, offer.maxStacks) : t("최대 {0}장", offer.maxStacks);
}

function span(doc, className, text = null) {
  const node = doc.createElement("span");
  node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

/** 계열 태그(홀·주방·장부): 아이콘 + 이름. */
export function tagBadges(doc, tags = []) {
  const wrap = span(doc, "card-tags");
  for (const tag of tags) {
    const badge = span(doc, `card-tag card-tag--${tag}`);
    if (TAG_ICON_PATH[tag]) badge.append(iconImage(doc, TAG_ICON_PATH[tag], { className: "card-tag-icon" }));
    badge.append(span(doc, "card-tag-label", TAG_LABEL[tag] ?? tag));
    wrap.append(badge);
  }
  return wrap;
}

const SET_STEPS = Object.freeze(Object.fromEntries(["hall", "kitchen", "ledger"].map((tag) => [
  tag,
  RUN_UPGRADE_SET_BONUSES.filter((bonus) => bonus.tag === tag).sort((a, b) => a.points - b.points),
])));

/**
 * 이 카드를 고르면 계열 점수가 어떻게 바뀌는지(전설은 2점), 그 점수로 어떤 세트가 완성되는지,
 * 같은 계열의 보유 카드는 무엇인지. 표시 전용 계산이다(규칙은 run-upgrades.js가 정한다).
 */
export function upgradeSynergy(offer, { tagPoints = {}, owned = [] } = {}) {
  const gain = offer.rarity === "legendary" ? 2 : 1;
  return (offer.tags ?? []).map((tag) => {
    const before = tagPoints[tag] ?? 0;
    const after = before + gain;
    const steps = SET_STEPS[tag] ?? [];
    const completes = steps.filter((step) => before < step.points && after >= step.points);
    const next = steps.find((step) => step.points > after) ?? null;
    // 눈금은 다음 단계까지 보여 준다(이미 다 모았으면 마지막 단계까지).
    const goal = next?.points ?? steps.at(-1)?.points ?? after;
    const kin = owned.filter((card) => card.cardId !== offer.cardId &&
      (getRunUpgradeCard(card.cardId)?.tags ?? []).includes(tag));
    return { tag, before, after, gain, goal, completes, next, kin };
  });
}

const SYNERGY_KIN_SHOWN = 5;

/** "주방 세트: 타이밍 구간 +0.04초" → "타이밍 구간 +0.04초". 계열 이름은 줄 머리에 이미 있다. */
function setBonusEffectText(description) {
  const text = t(description);
  const split = text.indexOf(": ");
  return split >= 0 ? text.slice(split + 2) : text;
}

/** 카드 아래 계열 줄: "주방 ◆◆◆◇ 3/4", 같은 계열 보유 카드 아이콘, 완성되는 세트 또는 남은 점수. */
export function buildSynergyBlock(doc, offer, context) {
  const wrap = span(doc, "card-synergy");
  for (const entry of upgradeSynergy(offer, context)) {
    const row = span(doc, `card-synergy-row card-synergy--${entry.tag}`);
    row.dataset.complete = entry.completes.length > 0 ? "true" : "false";
    const head = span(doc, "card-synergy-head");
    if (TAG_ICON_PATH[entry.tag]) head.append(iconImage(doc, TAG_ICON_PATH[entry.tag], { className: "card-synergy-icon" }));
    head.append(span(doc, "card-synergy-label", TAG_LABEL[entry.tag] ?? entry.tag));
    const pips = span(doc, "card-synergy-pips");
    const stepPoints = new Set((SET_STEPS[entry.tag] ?? []).map((step) => step.points));
    for (let index = 0; index < Math.max(entry.goal, entry.after); index += 1) {
      const state = index < entry.before ? "owned" : index < entry.after ? "gain" : "empty";
      const pip = span(doc, `card-synergy-pip is-${state}`);
      // 세트 단계가 걸린 눈금(4점·7점)은 테두리를 굵게 한다.
      if (stepPoints.has(index + 1)) pip.classList.add("is-step");
      pips.append(pip);
    }
    head.append(pips, span(doc, "card-synergy-count", entry.after >= entry.goal ? String(entry.after) : `${entry.after}/${entry.goal}`));
    row.append(head);
    if (entry.kin.length > 0) {
      const kin = span(doc, "card-synergy-kin");
      kin.append(span(doc, "card-synergy-kin-label", t("보유")));
      for (const card of entry.kin.slice(0, SYNERGY_KIN_SHOWN)) {
        const holder = span(doc, "card-synergy-kin-card");
        holder.dataset.rarity = card.rarity ?? "common";
        const path = CARD_ICON_PATH[card.cardId];
        if (path) holder.append(iconImage(doc, path, { className: "card-synergy-kin-icon", alt: t(card.displayName) }));
        holder.title = t(card.displayName);
        kin.append(holder);
      }
      if (entry.kin.length > SYNERGY_KIN_SHOWN) kin.append(span(doc, "card-synergy-kin-more", `+${entry.kin.length - SYNERGY_KIN_SHOWN}`));
      row.append(kin);
    }
    const bonus = entry.completes.at(-1);
    const note = bonus
      ? t("세트 완성! {0}", setBonusEffectText(bonus.description))
      : entry.next
        ? t("{0}점 더 모으면 {1}", entry.next.points - entry.after, setBonusEffectText(entry.next.description))
        : t("이 계열 세트를 모두 모았어요");
    row.append(span(doc, "card-synergy-note", note));
    wrap.append(row);
  }
  const combo = buildComboBlock(doc, offer, context);
  if (combo) wrap.append(combo);
  return wrap;
}

/** 경로 묶음 → 지도 아이콘(map-icons.png 순서)과 이름. 카드 아래 "앞길"과 지도 길 요약이 같이 쓴다. */
export const ROUTE_CATEGORY_VIEW = Object.freeze({
  treasure: { icon: 9, label: t("보물") },
  market: { icon: 2, label: t("장날") },
  calm: { icon: 7, label: t("조용한 날") },
  busy: { icon: 5, label: t("북적이는 날") },
  rumour: { icon: 3, label: t("소문") },
  elite: { icon: 8, label: t("연회") },
});

const COMBO_THEMES_SHOWN = 2;
const COMBO_CARDS_SHOWN = 3;

/**
 * "함께 맞물림": 가진 카드 중 이 카드와 같은 날 켜지거나 서로 돕는 카드(주제별 한 줄, 이름까지),
 * 그리고 길에 걸린 카드면 앞으로 그런 칸을 최대 몇 번 지날 수 있는지. 계산은 run-synergy.js.
 */
export function buildComboBlock(doc, offer, { owned = [], routeAhead = null } = {}) {
  const ownedIds = owned.map((card) => card.cardId);
  const synergies = synergiesForPick(offer.cardId, ownedIds).slice(0, COMBO_THEMES_SHOWN);
  const categories = routeAhead ? routeCategoriesWanted(offer.cardId).filter((category) => ROUTE_CATEGORY_VIEW[category]) : [];
  if (synergies.length === 0 && categories.length === 0) return null;
  const block = span(doc, "card-combo");
  for (const synergy of synergies) {
    const row = span(doc, "card-combo-row");
    row.dataset.theme = synergy.themeId;
    row.append(span(doc, "card-combo-theme", t(synergy.label)));
    const names = [];
    for (const cardId of synergy.cardIds.slice(0, COMBO_CARDS_SHOWN)) {
      const card = getRunUpgradeCard(cardId);
      const path = CARD_ICON_PATH[cardId];
      const holder = span(doc, "card-combo-card");
      holder.dataset.rarity = card?.rarity ?? "common";
      if (path) holder.append(iconImage(doc, path, { className: "card-combo-icon", alt: "" }));
      row.append(holder);
      names.push(t(card?.displayName ?? cardId));
    }
    const more = synergy.cardIds.length - COMBO_CARDS_SHOWN;
    row.append(span(doc, "card-combo-names", more > 0 ? `${names.join(", ")} +${more}` : names.join(", ")));
    row.title = t("함께: {0}", synergy.cardIds.map((cardId) => t(getRunUpgradeCard(cardId)?.displayName ?? cardId)).join(", "));
    block.append(row);
  }
  if (categories.length > 0) {
    const row = span(doc, "card-combo-row card-combo-route");
    row.append(span(doc, "card-combo-theme", t("앞길")));
    for (const category of categories) {
      const view = ROUTE_CATEGORY_VIEW[category];
      const item = span(doc, "card-combo-ahead");
      const icon = span(doc, "route-detail-icon");
      icon.style.setProperty("--icon", String(view.icon));
      icon.setAttribute("aria-hidden", "true");
      item.append(icon, span(doc, "card-combo-ahead-text", t("{0} 최대 {1}칸", view.label, routeAhead[category] ?? 0)));
      row.append(item);
    }
    block.append(row);
  }
  return block;
}

/**
 * 카드 한 장: 희귀도 띠, 그림, 이름, 계열, 효과 칩, 설명, 보유 장수.
 * 희귀도(data-rarity)에 따라 테두리 색이 다르다(일반 양피지, 희귀 청동·파랑, 전설 금·주황).
 */
export function buildUpgradeCard(doc, offer, synergyContext = null) {
  const rarity = offer.rarity ?? "common";
  const isRelic = rarity !== "common";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "upgrade-card";
  button.dataset.cardId = offer.cardId;
  button.dataset.rarity = rarity;
  button.dataset.kind = isRelic ? "relic" : "card";
  const ribbon = span(doc, "upgrade-card-ribbon", isRelic ? t("{0} 유물", RARITY_LABEL[rarity] ?? rarity) : t("일반 카드"));
  const art = span(doc, "upgrade-card-art");
  const iconPath = CARD_ICON_PATH[offer.cardId];
  if (iconPath) art.append(iconImage(doc, iconPath, { className: "upgrade-card-icon" }));
  const name = span(doc, "upgrade-card-name", t(offer.displayName));
  const chips = span(doc, "upgrade-card-chips");
  for (const spec of effectChipSpecs(cardEffectFields(offer))) chips.append(chip(doc, spec));
  // 조건부 효과: "축제·연회 날 · 인내심 +5초"처럼 조건 이름을 앞에 붙이고 색을 달리한다.
  for (const hook of offer.hooks ?? []) {
    for (const spec of effectChipSpecs(cardEffectFields({ effects: hook.effects }))) {
      chips.append(chip(doc, { ...spec, text: t("{0}: {1}", t(hook.label), spec.text), className: "fx-chip--cond" }));
    }
  }
  const description = span(doc, "upgrade-card-desc", t(offer.description));
  const stack = span(doc, "upgrade-card-stack", upgradeCardStackText(offer));
  button.append(ribbon, art, name, tagBadges(doc, offer.tags ?? []), chips, description);
  if (synergyContext) button.append(buildSynergyBlock(doc, offer, synergyContext));
  button.append(stack);
  return button;
}

/**
 * 카드는 한 장씩 뒤집히며 들어온다(CSS card-deal). 마지막 카드가 다 들어오면 resolve된다.
 * 동작 줄이기를 켰거나 애니메이션 이벤트가 오지 않아도 정해진 시간 뒤에는 끝난다.
 */
export function watchCardDeal(root, buttons, leadMs = DEAL_LEAD_MS) {
  const win = root?.defaultView;
  const last = buttons.at(-1);
  if (!last || !win || prefersReducedMotion(win)) return Promise.resolve();
  const limitMs = DEAL_STAGGER_MS * (buttons.length - 1) + leadMs + DEAL_MS + 200;
  return new Promise((resolve) => {
    const timer = win.setTimeout(resolve, limitMs);
    last.addEventListener("animationend", (event) => {
      if (event.animationName !== "card-deal") return;
      win.clearTimeout(timer);
      resolve();
    });
  });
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
    this.dealing = false;
    this._openToken = 0;
    // Escape로는 닫히지 않는다. 카드를 골라야 다음으로 넘어간다.
    this.focusManager = new FocusManager({ root, container: overlay, onEscape: () => undefined });
    this.overlay.setAttribute("aria-hidden", "true");
  }

  open(projection) {
    if (!projection?.pendingPick || projection.offers.length === 0) return false;
    this.cards.textContent = "";
    this.status.textContent = "";
    const source = REWARD_SOURCE_VIEW[projection.rewardSource]
      ? projection.rewardSource
      : (projection.treasureDay ? "treasure" : "daily");
    const view = REWARD_SOURCE_VIEW[source];
    if (this.title) this.title.textContent = view.title;
    if (this.subtitle) this.subtitle.textContent = view.subtitle;
    // data-treasure는 유물 날 전부(보물 상자·연회 전리품): 첫 유물 안내와 금빛 제목이 이것을 본다.
    this.overlay.dataset.treasure = source === "daily" ? "false" : "true";
    this.overlay.dataset.source = source;
    const win = this.root.defaultView;
    const reveal = view.icon !== null && !prefersReducedMotion(win);
    const leadMs = reveal ? REVEAL_LEAD_MS : DEAL_LEAD_MS;
    this.overlay.style.setProperty("--deal-lead", `${leadMs / 1000}s`);
    const synergyContext = { tagPoints: projection.tagPoints ?? {}, owned: projection.owned ?? [], routeAhead: projection.routeAhead ?? null };
    const buttons = projection.offers.map((offer, index) => {
      const button = buildUpgradeCard(this.root, offer, synergyContext);
      button.style.setProperty("--deal-index", String(index));
      button.addEventListener("click", () => this.#pick(offer.cardId, buttons, button));
      return button;
    });
    this.cards.append(...buttons);
    if (reveal) this.cards.append(buildRewardReveal(this.root, view.icon));
    // 카드가 다 놓이고 잠깐 숨을 고를 때까지는 고르지 못한다(Slay the Spire 보상 화면처럼).
    const token = ++this._openToken;
    const reduced = prefersReducedMotion(win);
    this.dealing = !reduced;
    if (this.dealing) this.overlay.dataset.dealing = "true";
    this._dealt = watchCardDeal(this.root, buttons, leadMs)
      .then(() => (reduced ? undefined : waitMs(win, PICK_READY_HOLD_MS)))
      .then(() => {
        if (token !== this._openToken) return;
        this.dealing = false;
        delete this.overlay.dataset.dealing;
      });
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.root.documentElement.dataset.modalOpen = "open";
    this.isOpen = true;
    this.#publishModalContextChange(true);
    this.focusManager.activate({ initialFocus: buttons[0] });
    return true;
  }

  /** 카드가 다 들어오면 resolve된다(스토어 캡처가 다 놓인 화면을 찍게 기다린다). */
  get settled() {
    return this._dealt ?? Promise.resolve();
  }

  /**
   * 고른 카드의 그림이 HUD 유물 막대의 제자리로 날아가 들어간다(Slay the Spire의 유물 획득처럼).
   * 표시 전용이고 클릭을 막지 않는다. HUD가 새 카드를 그린 다음 프레임에 자리를 잰다.
   */
  #flyChosenToHud(cardId, chosen) {
    const source = chosen?.querySelector(".upgrade-card-icon");
    const win = this.root.defaultView;
    if (!source || !win || prefersReducedMotion(win)) return;
    source.classList.add("is-taken");
    const launch = () => {
      const bar = this.root.querySelector("#hud-relics");
      const item = bar?.querySelector(`[data-card-id="${cardId}"]`);
      const itemRect = item?.getBoundingClientRect();
      let target = null;
      if (itemRect && itemRect.width > 0) {
        target = { x: itemRect.left + itemRect.width / 2, y: itemRect.top + itemRect.height / 2, size: 32 };
      } else {
        // 막대가 아직 그려지지 않았으면 막대가 나타날 자리(지도 버튼 왼쪽)로 보낸다.
        const rect = this.root.querySelector("#btn-route-map")?.getBoundingClientRect();
        if (rect && rect.width > 0) target = { x: rect.left - 26, y: rect.top + rect.height / 2, size: 32 };
      }
      if (!target) return;
      item?.classList.add("is-incoming");
      flyToHud(this.root, { source, target }).then(() => {
        const landed = this.root.querySelector(`#hud-relics [data-card-id="${cardId}"]`);
        landed?.classList.remove("is-incoming");
        if (landed) restartClass(landed, "is-new");
      });
    };
    if (typeof win.requestAnimationFrame === "function") win.requestAnimationFrame(() => win.requestAnimationFrame(launch));
    else launch();
  }

  /** 고른 카드는 띠가 "획득!"으로 바뀌고 빛나며, 나머지는 물러난다. */
  #markPicked(buttons, chosen) {
    for (const button of buttons) {
      button.disabled = true;
      button.classList.toggle("is-picked", button === chosen);
      button.classList.toggle("is-dismissed", Boolean(chosen) && button !== chosen);
    }
    const ribbon = chosen?.querySelector(".upgrade-card-ribbon");
    if (ribbon && ribbon.dataset.label === undefined) {
      ribbon.dataset.label = ribbon.textContent;
      ribbon.textContent = t("획득!");
    }
  }

  #unmarkPicked(buttons) {
    for (const button of buttons) {
      button.disabled = false;
      button.classList.remove("is-picked", "is-dismissed");
      const ribbon = button.querySelector(".upgrade-card-ribbon");
      if (ribbon?.dataset.label !== undefined) {
        ribbon.textContent = ribbon.dataset.label;
        delete ribbon.dataset.label;
      }
    }
  }

  /** 스토어 캡처 전용: 카드를 실제로 고르지 않고 "고른 순간" 모습만 보여 준다(저장은 그대로). */
  previewPicked(cardId) {
    const buttons = [...this.cards.querySelectorAll(".upgrade-card")];
    const chosen = buttons.find((button) => button.dataset.cardId === cardId) ?? buttons[0];
    if (chosen) this.#markPicked(buttons, chosen);
    return chosen?.dataset.cardId ?? null;
  }

  async #pick(cardId, buttons, chosen = null) {
    if (this.busy || this.dealing) return;
    this.busy = true;
    this.#markPicked(buttons, chosen);
    let result;
    try {
      result = await this.onPick(cardId);
    } catch (error) {
      result = { ok: false, code: error?.code ?? "UNKNOWN" };
    }
    if (result?.ok) {
      // 고른 카드가 "획득!" 띠와 함께 잠깐 빛나고 나머지가 물러난 뒤, 그림이 HUD로 날아가고 창이 닫힌다(규칙과 무관한 연출).
      const win = this.root.defaultView;
      const reduced = prefersReducedMotion(win);
      if (!reduced) await waitMs(win, PICK_HOLD_MS);
      this.#flyChosenToHud(cardId, chosen);
      if (!reduced) await waitMs(win, PICK_CLOSE_MS - PICK_HOLD_MS);
      this.busy = false;
      this.close();
      return;
    }
    this.busy = false;
    this.#unmarkPicked(buttons);
    const message = result?.diagnostics?.find((entry) => typeof entry?.details?.message === "string")?.details?.message;
    this.status.textContent = message ?? t("카드를 고르지 못했어요. ({0})", result?.code ?? "UNKNOWN");
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this._openToken += 1;
    this.dealing = false;
    delete this.overlay.dataset.dealing;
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

/** 설명 끝 괄호 속 사연("(용병들이 소란을 피움)")만 따로 보여 준다. 숫자는 칩이 맡는다. */
function incidentFlavor(description) {
  const match = /\(([^)]+)\)\s*$/.exec(description ?? "");
  return match ? match[1] : "";
}

/** 갈림길 선택지 한 장: 이름, 효과 칩(손님 +3, 인내심 -5초), 짧은 사연. */
export function buildIncidentOption(doc, option) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "upgrade-card incident-option";
  button.dataset.optionId = option.optionId;
  const name = span(doc, "upgrade-card-name", t(option.label));
  const chips = span(doc, "upgrade-card-chips");
  const specs = effectChipSpecs(option.effects ?? {}, { reputationDelta: option.reputationDelta ?? 0 });
  const lasting = effectChipSpecs(option.lastingEffects ?? {});
  const nextDay = effectChipSpecs(option.nextDayEffects ?? {}); // r12 다음 날 뒤끝
  if (specs.length === 0 && lasting.length === 0 && nextDay.length === 0) chips.append(chip(doc, { text: t("변화 없음"), tone: "neutral" }));
  for (const spec of specs) chips.append(chip(doc, spec));
  // r12: 다음 날 하루만 붙는 뒤끝은 "내일" 이름표 아래에 모은다("판 내내"와 같은 모양).
  if (nextDay.length > 0) {
    const group = span(doc, "fx-chip-group fx-chip-group--next-day");
    const row = span(doc, "fx-chip-group-row");
    for (const spec of nextDay) row.append(chip(doc, { ...spec, className: "fx-chip--next-day", title: t("내일 {0}", spec.text) }));
    group.append(span(doc, "fx-chip-group-label", t("내일")), row);
    chips.append(group);
  }
  // 판 끝까지 남는 효과는 "판 내내" 이름표 아래에 따로 모은다. 칩마다 앞에 붙이면 좁은 카드에서 두 줄로 꺾인다.
  if (lasting.length > 0) {
    const group = span(doc, "fx-chip-group fx-chip-group--lasting");
    const row = span(doc, "fx-chip-group-row");
    for (const spec of lasting) {
      row.append(chip(doc, { ...spec, className: "fx-chip--lasting", title: t("판 내내 {0}", spec.text) }));
    }
    group.append(span(doc, "fx-chip-group-label", t("판 내내")), row);
    chips.append(group);
  }
  button.append(name, chips);
  const flavor = incidentFlavor(t(option.description));
  if (flavor) button.append(span(doc, "upgrade-card-desc incident-flavor", flavor));
  // 칩만으로 읽히지 않는 경우를 위해 원래 문장을 툴팁으로 남긴다.
  button.title = t(option.description);
  return button;
}

/**
 * 갈림길 사건: 카드를 고른 뒤 하루 한 번, 둘 중 하나를 고른다. 효과는 오늘 하루만, 평판은 바로.
 * 반드시 하나를 골라야 닫힌다(Escape로 닫히지 않음). onPick(optionId)는 실제 command 결과를 돌려준다.
 */
export class IncidentOverlay {
  constructor({ root, overlay, title, description, options, status, onPick, onClose = () => undefined, art = null }) {
    for (const [field, value] of Object.entries({ root, overlay, title, description, options, status })) {
      if (!value) throw new TypeError(`IncidentOverlay ${field} 요소가 필요합니다.`);
    }
    if (typeof onPick !== "function") throw new TypeError("IncidentOverlay에는 onPick 함수가 필요합니다.");
    Object.assign(this, { root, overlay, title, description, options, status, onPick, onClose, art });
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
    if (this.art) {
      const iconPath = INCIDENT_ICON_PATH[incident.incidentId];
      this.art.classList.toggle("hidden", !iconPath);
      if (iconPath) this.art.src = iconPath;
    }
    const buttons = incident.options.map((option, index) => {
      const button = buildIncidentOption(this.root, option);
      button.style.setProperty("--deal-index", String(index));
      button.addEventListener("click", () => this.#pick(incident.incidentId, option.optionId, buttons));
      return button;
    });
    this.options.append(...buttons);
    this._dealt = watchCardDeal(this.root, buttons);
    // 판 끝까지 남는 선택지가 있으면 안내 문장도 바꾼다.
    const hint = this.overlay.querySelector(".incident-hint");
    if (hint) {
      const lastingHint = incident.options.some((option) => option.lastingEffects);
      const nextDayHint = incident.options.some((option) => option.nextDayEffects); // r12
      hint.textContent = lastingHint && nextDayHint
        ? t("'판 내내' 효과는 판이 끝날 때까지, '내일' 효과는 다음 날 하루만 남아요.")
        : lastingHint
          ? t("'판 내내' 효과는 판이 끝날 때까지 남고, 나머지는 오늘 하루만 적용돼요.")
          : nextDayHint
            ? t("'내일' 효과는 다음 날 하루만, 나머지는 오늘 하루만 적용돼요.")
            : t("고른 효과는 오늘 하루만 적용돼요.");
    }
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

  /** 선택지 카드가 다 들어오면 resolve된다. */
  get settled() {
    return this._dealt ?? Promise.resolve();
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
        setMoneyText(item, t("{0} 의뢰는 실패했어요. 선금 {1}G는 돌아오지 않아요.", reveal.riskLabel, reveal.prepaidLostG));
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
    // 창을 닫기 전에 받은 재료 아이콘의 화면 위치를 적어 둔다. 닫은 뒤 보관고로 날아가는 연출에 쓴다.
    const delivered = [...this.list.querySelectorAll(".reveal-item-in .reveal-icon")]
      .map((icon) => {
        const rect = icon.getBoundingClientRect?.();
        const src = icon.getAttribute("src");
        return rect && rect.width > 0 && src ? { src, from: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } } : null;
      })
      .filter(Boolean);
    this.isOpen = false;
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.root.documentElement.dataset.modalOpen = "closed";
    this.#publishModalContextChange(false);
    this.focusManager.deactivate({ returnFocus: false });
    this.onClose({ delivered });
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
  // 점수는 크게, 내역(기본 점수 × 도전 배율)은 옆에 작게. 행 = [이름, 전체 글, { main, detail }].
  const scoreMain = t("{0}점", scoreResult.score);
  const scoreDetail = scoreResult.multiplierPercent !== 100
    ? t("기본 {0} × {1}%", scoreResult.baseScore, scoreResult.multiplierPercent)
    : "";
  const renownMain = `+${scoreResult.renown}`;
  const renownDetail = t("누적 {0}", summary.renownTotal ?? scoreResult.renown);
  return [
    [t("점수"), scoreDetail ? `${scoreMain} (${scoreDetail})` : scoreMain, { main: scoreMain, detail: scoreDetail }],
    [t("얻은 명성"), `${renownMain} (${renownDetail})`, { main: renownMain, detail: renownDetail }],
  ];
}

/** 판이 끝날 때의 카드·유물 묶음: 가진 카드, 서로 맞물린 묶음, 켜진 계열 세트(결과 창의 "이번 판의 덱"). */
export function runBuildFromSnapshot(snapshot) {
  try {
    const owned = projectRunUpgrades(snapshot).owned ?? [];
    if (owned.length === 0) return null;
    return {
      owned: owned.map((card) => ({ cardId: card.cardId, rarity: card.rarity, stacks: card.stacks })),
      groups: ownedSynergyGroups(owned.map((card) => card.cardId)),
      sets: tagSetProgress(snapshot.extensions).filter((entry) => entry.reached.length > 0)
        .map((entry) => ({ tag: entry.tag, points: entry.points, steps: entry.reached.length })),
    };
  } catch {
    return null;
  }
}

const RESULT_BUILD_ICONS_SHOWN = 16;
const RESULT_BUILD_GROUPS_SHOWN = 3;
const RESULT_BUILD_GROUP_CARDS_SHOWN = 4;
const RESULT_BUILD_GROUP_NAMES_SHOWN = 3;

/**
 * 결과 창 "이번 판의 덱": 가진 유물·카드 아이콘 한 줄(유물 먼저), 켜진 계열 세트, 서로 맞물린 묶음 몇 줄.
 * 묶음 줄은 주제 이름 + 아이콘 + 이름(Slay the Spire 결과 화면의 덱 요약처럼 한눈에).
 */
export function buildRunBuildBlock(doc, build) {
  if (!build?.owned?.length) return null;
  const block = doc.createElement("section");
  block.className = "result-build";
  const head = span(doc, "result-build-head");
  const cards = build.owned.reduce((sum, card) => sum + (card.stacks ?? 1), 0);
  head.append(span(doc, "result-build-title", t("이번 판의 덱")), span(doc, "result-build-count", t("카드 {0}장", cards)));
  for (const set of build.sets ?? []) {
    const badge = span(doc, `result-build-set card-tag card-tag--${set.tag}`);
    if (TAG_ICON_PATH[set.tag]) badge.append(iconImage(doc, TAG_ICON_PATH[set.tag], { className: "card-tag-icon" }));
    badge.append(span(doc, "card-tag-label", t("{0} 세트 {1}단계", TAG_LABEL[set.tag] ?? set.tag, set.steps)));
    head.append(badge);
  }
  block.append(head);
  const order = { legendary: 0, rare: 1, common: 2 };
  const sorted = [...build.owned].sort((a, b) => (order[a.rarity] ?? 3) - (order[b.rarity] ?? 3));
  const icons = span(doc, "result-build-icons");
  icons.setAttribute("role", "list");
  for (const card of sorted.slice(0, RESULT_BUILD_ICONS_SHOWN)) {
    const item = span(doc, "result-build-card");
    item.setAttribute("role", "listitem");
    item.dataset.rarity = card.rarity ?? "common";
    const name = t(getRunUpgradeCard(card.cardId)?.displayName ?? card.cardId);
    item.title = name;
    item.setAttribute("aria-label", card.stacks > 1 ? `${name} x${card.stacks}` : name);
    const path = CARD_ICON_PATH[card.cardId];
    if (path) item.append(iconImage(doc, path, { className: "result-build-icon", alt: "" }));
    if (card.stacks > 1) item.append(span(doc, "result-build-stacks", `x${card.stacks}`));
    icons.append(item);
  }
  const hidden = sorted.length - RESULT_BUILD_ICONS_SHOWN;
  if (hidden > 0) icons.append(span(doc, "result-build-more", `+${hidden}`));
  block.append(icons);
  const groups = (build.groups ?? []).slice(0, RESULT_BUILD_GROUPS_SHOWN);
  if (groups.length > 0) {
    const list = doc.createElement("ul");
    list.className = "result-build-combos";
    for (const group of groups) {
      const li = doc.createElement("li");
      li.className = "result-build-combo";
      li.dataset.theme = group.themeId;
      li.append(span(doc, "result-build-theme", t(group.label)));
      const shown = group.cardIds.slice(0, RESULT_BUILD_GROUP_CARDS_SHOWN);
      for (const cardId of shown) {
        const path = CARD_ICON_PATH[cardId];
        if (path) li.append(iconImage(doc, path, { className: "result-build-combo-icon", alt: "" }));
      }
      const named = group.cardIds.slice(0, RESULT_BUILD_GROUP_NAMES_SHOWN);
      const names = named.map((cardId) => t(getRunUpgradeCard(cardId)?.displayName ?? cardId)).join(" + ");
      const more = group.cardIds.length - named.length;
      li.title = group.cardIds.map((cardId) => t(getRunUpgradeCard(cardId)?.displayName ?? cardId)).join(", ");
      li.append(span(doc, "result-build-names", more > 0 ? `${names} +${more}` : names));
      list.append(li);
    }
    block.append(list);
  } else {
    block.append(span(doc, "result-build-empty", t("서로 맞물린 카드는 없었어요.")));
  }
  return block;
}

// 시작 특전 그림(tools/draw-ui-icons.py, r11).
const PERK_ICON_PATH = Object.freeze({
  "perk.nest_egg": "assets/ui-icons/perk-nest-egg.png",
  "perk.regulars": "assets/ui-icons/perk-regulars.png",
  "perk.heirloom_spices": "assets/ui-icons/perk-heirloom-spices.png",
});
const UNLOCK_ICONS_SHOWN = 3;
const UNLOCK_STAGGER_MS = 180;
const UNLOCK_POP_MS = 650;

/**
 * 결과 창 "새로 열렸어요": 이번 판으로 열린 명성 단계마다 한 칸. 유물 그림(최대 3개)과 희귀도 테두리,
 * 특전은 특전 그림. 줄 집계가 끝나면(.is-revealed) 한 칸씩 튀어나오며 빛난다(Slay the Spire의 해금 화면처럼).
 */
export function buildUnlockReveal(doc, steps) {
  if (!steps?.length) return null;
  const block = doc.createElement("section");
  block.className = "unlock-reveal";
  block.append(span(doc, "unlock-reveal-title", t("새로 열렸어요")));
  const list = span(doc, "unlock-tiles");
  list.setAttribute("role", "list");
  steps.forEach((step, index) => {
    const relics = (step.relicIds ?? []).map((cardId) => getRunUpgradeCard(cardId)).filter(Boolean);
    const perk = step.perkId ? getPerk(step.perkId) : null;
    const tile = span(doc, "unlock-tile");
    tile.setAttribute("role", "listitem");
    tile.style.setProperty("--unlock-index", String(index));
    tile.dataset.rarity = relics.some((card) => card.rarity === "legendary") ? "legendary" : relics.length > 0 ? "rare" : "perk";
    const icons = span(doc, "unlock-tile-icons");
    for (const card of relics.slice(0, UNLOCK_ICONS_SHOWN)) {
      const path = CARD_ICON_PATH[card.cardId];
      if (path) icons.append(iconImage(doc, path, { className: "unlock-tile-icon", alt: "" }));
    }
    if (relics.length > UNLOCK_ICONS_SHOWN) icons.append(span(doc, "unlock-tile-more", `+${relics.length - UNLOCK_ICONS_SHOWN}`));
    if (relics.length === 0 && perk && PERK_ICON_PATH[perk.perkId]) {
      icons.append(iconImage(doc, PERK_ICON_PATH[perk.perkId], { className: "unlock-tile-icon", alt: "" }));
    }
    tile.title = relics.length > 0
      ? relics.map((card) => t(card.displayName)).join(", ")
      : (perk ? `${t(perk.displayName)} — ${t(perk.description)}` : t(step.title));
    tile.append(icons, span(doc, "unlock-tile-name", t(step.title)));
    list.append(tile);
  });
  block.append(list);
  return block;
}

export function runSummaryNotes(summary) {
  if (!summary) return [];
  const notes = [];
  for (const step of summary.newlyReached ?? []) notes.push(t("새로 열렸어요: {0}", t(step.title)));
  if (summary.nextStep) notes.push(t("다음 해금: {0} (명성 {1} 남음)", t(summary.nextStep.title), summary.nextStep.remaining));
  if (summary.seedText) notes.push(t("시드 {0}", summary.seedText));
  return notes;
}

// ------------------------------------------------------------------ r12-growth: 이번 판의 식당
/**
 * 판 결과 화면에 보여 줄 식당의 성장: 다다른 평판 단계, 들인 시설·장식(그림 칸), 방 전체 그림.
 * ids는 hub.growthIdsFor(snapshot), roomImage는 hub.captureRoomImage()가 준다. 표시 전용.
 */
export function tavernGrowthSummary(snapshot, ids, roomImage = null) {
  const owned = Array.isArray(ids) ? ids : [];
  const facilities = Array.isArray(snapshot?.facilities?.definitions) ? snapshot.facilities.definitions : [];
  const items = owned
    .filter((id) => !String(id).startsWith("renown."))
    .map((id) => ({ id, name: t(growthDisplayName(id, snapshot?.facilities) ?? id), src: ART_PATH[GROWTH_ICON_ART[id]] ?? null }));
  const tiers = RENOWN_TIERS.filter((tier) => owned.includes(tier.tierId));
  const top = tiers.at(-1) ?? null;
  return {
    roomImage,
    tierName: top ? t(top.displayName) : t("막 문을 연 가게"),
    tierStep: tiers.length,
    tierSrc: top ? ART_PATH[RENOWN_ICON_ART[top.tierId]] ?? null : null,
    items,
    total: facilities.length + DECOR_CATALOG.length,
  };
}

function buildTavernGrowthBlock(doc, tavern) {
  if (!tavern) return null;
  const block = doc.createElement("section");
  block.id = "campaign-result-tavern";
  block.className = "result-tavern";
  const head = span(doc, "result-build-head");
  head.append(span(doc, "result-build-title", t("이번 판의 식당")));
  const tier = span(doc, "result-tavern-tier");
  tier.dataset.step = String(tavern.tierStep ?? 0);
  tier.append(span(doc, "result-tavern-stars", "★".repeat(tavern.tierStep ?? 0) + "☆".repeat(Math.max(0, RENOWN_TIERS.length - (tavern.tierStep ?? 0)))));
  tier.append(span(doc, "result-tavern-tier-name", tavern.tierName));
  head.append(tier);
  block.append(head);
  const body = span(doc, "result-tavern-body");
  if (tavern.roomImage) {
    const frame = span(doc, "result-tavern-room");
    const image = doc.createElement("img");
    image.className = "result-tavern-room-img";
    image.src = tavern.roomImage;
    image.alt = t("이번 판에 꾸민 식당");
    frame.append(image);
    body.append(frame);
  }
  const row = span(doc, "result-tavern-items");
  row.append(span(doc, "result-tavern-count", t("들인 것 {0}/{1}", tavern.items.length, tavern.total)));
  const icons = span(doc, "result-build-icons");
  icons.setAttribute("role", "list");
  for (const item of tavern.items) {
    const tile = span(doc, "result-build-card result-tavern-item");
    tile.setAttribute("role", "listitem");
    tile.title = item.name;
    tile.setAttribute("aria-label", item.name);
    if (item.src) tile.append(iconImage(doc, item.src, { className: "result-build-icon", alt: "" }));
    icons.append(tile);
  }
  if (tavern.items.length === 0) icons.append(span(doc, "result-tavern-empty", t("이번 판에는 아무것도 들이지 않았어요")));
  row.append(icons);
  body.append(row);
  block.append(body);
  return block;
}
// ------------------------------------------------------------------ r12-growth end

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
    this._tally?.finish();
    this.body.textContent = "";
    const tally = [];
    for (const [label, field, format] of CAMPAIGN_RESULT_LINES) {
      const dt = this.root.createElement("dt");
      dt.textContent = label;
      const dd = this.root.createElement("dd");
      const text = format(terminalResult[field]);
      setMoneyText(dd, text);
      tally.push({ dt, dd, text });
      if ((field === "debtG" && terminalResult.debtG > 0) ||
          (field === "arrearsG" && terminalResult.arrearsG > 0) ||
          (field === "terminalOperatingProfitG" && terminalResult.terminalOperatingProfitG < 0)) {
        dd.classList.add("status-danger");
      }
      this.body.append(dt, dd);
    }
    // r12-growth: 장부 아래 "이번 판의 식당"(방 그림, 평판 단계, 들인 것).
    this.overlay.querySelector("#campaign-result-tavern")?.remove();
    const tavernBlock = buildTavernGrowthBlock(this.root, runSummary?.tavern ?? null);
    if (tavernBlock) this.body.after(tavernBlock);
    this.overlay.classList.toggle("has-tavern", Boolean(tavernBlock));
    let unlocks = null;
    if (this.runSummary) {
      this.runSummary.textContent = "";
      const rows = runSummaryRows(runSummary);
      if (rows.length > 0) {
        const list = this.root.createElement("dl");
        list.className = "settlement-body";
        for (const [label, value, parts] of rows) {
          const dt = this.root.createElement("dt");
          dt.textContent = label;
          const dd = this.root.createElement("dd");
          if (parts) {
            const main = this.root.createElement("span");
            main.className = "result-score";
            main.textContent = parts.main;
            dd.append(main);
            // 점수는 모든 줄이 채워진 뒤 마지막에 크게 내려앉는다. 명성은 그 앞에 들어온다.
            tally.push({ dt, dd, target: main, text: parts.main, money: false, net: tally.every((row) => !row.net) });
            if (parts.detail) {
              const detail = this.root.createElement("span");
              detail.className = "result-detail";
              detail.textContent = parts.detail;
              dd.append(detail);
            }
          } else {
            dd.textContent = value;
          }
          list.append(dt, dd);
        }
        this.runSummary.append(list);
      }
      const build = buildRunBuildBlock(this.root, runSummary?.build);
      if (build) this.runSummary.append(build);
      // 새로 열린 단계는 그림 칸으로, 나머지(다음 해금·시드)는 글 한 줄씩.
      const unlockCount = runSummary?.newlyReached?.length ?? 0;
      unlocks = buildUnlockReveal(this.root, runSummary?.newlyReached);
      if (unlocks) this.runSummary.append(unlocks);
      runSummaryNotes(runSummary).slice(unlockCount).forEach((text) => {
        const line = this.root.createElement("p");
        line.className = "campaign-result-challenge";
        line.textContent = text;
        this.runSummary.append(line);
      });
      this.runSummary.classList.toggle("hidden", rows.length === 0);
    }
    const note = challengeResultNote(terminalResult, challenge);
    if (this.challengeNote) {
      this.challengeNote.textContent = note ?? "";
      this.challengeNote.classList.toggle("hidden", !note);
      // 방금 열린 도전 단계는 금빛 띠로 튀어나온다.
      this.challengeNote.classList.toggle("is-new-level", Boolean(note) && challenge?.newlyUnlocked === challenge?.nextLevel &&
        challenge?.nextLevel !== null && challenge?.nextLevel !== undefined);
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
    this._tally = tallyRows(this.overlay.querySelector(".credits-panel") ?? this.body, tally);
    // 해금 칸은 점수까지 다 집계된 뒤에 나온다. 그 연출이 끝날 때까지 settled가 기다린다.
    const win = this.root.defaultView;
    const tallyDone = this._tally.done;
    this._settled = tallyDone.then(() => {
      if (!unlocks) return undefined;
      unlocks.classList.add("is-revealed");
      if (prefersReducedMotion(win)) return undefined;
      const count = unlocks.querySelectorAll(".unlock-tile").length;
      return waitMs(win, UNLOCK_STAGGER_MS * Math.max(0, count - 1) + UNLOCK_POP_MS);
    });
  }

  /** 줄 집계와 해금 칸 연출이 끝나면 resolve된다(연출이 없으면 바로). */
  get settled() {
    return this._settled ?? this._tally?.done ?? Promise.resolve();
  }

  close() {
    if (!this.isOpen) return;
    this._tally?.finish();
    this._tally = null;
    this._settled = null;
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
