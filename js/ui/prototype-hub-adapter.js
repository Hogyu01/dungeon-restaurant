import { createRuntimeComposition } from "../app/runtime-composition.js";
import { freezeDeep } from "../core/result.js";
import { projectExpectedGuestCount } from "../domain/demand.js";
import { DIRECT_SERVICE_DEFAULTS, todayCravingForState } from "../domain/direct-service.js";
import { CRAVING_RULES } from "../domain/guest-kinds.js";
import { projectEconomy } from "../domain/economy.js";
import { ACTIVE_ORDER_STATE, ORDER_GUEST_STATE } from "../domain/orders.js";
import { aggregateRunUpgradeEffects, projectRunUpgrades } from "../domain/run-upgrades.js";
import { MARKET_DEAL_RULES, marketDealIngredientId, projectIncident, readRunSeason } from "../domain/roguelite.js";
import { growthDisplayName, tavernGrowthIds } from "../domain/tavern-decor.js";
import { getRouteNodeType } from "../domain/route-map.js";
import { effectiveMarketUnitPriceG, marketPriceBonusBpFor } from "../domain/market.js";
import { qualityGradeInfo, rareChancePercent } from "../domain/quality-grade.js";
import { SALE_SLOT_STATE } from "../domain/sale-slots.js";
import { COOK_JUDGMENT, COOK_TRIGGER, TIMING_COOK_STATE } from "../domain/timing-cook.js";
import { RECIPE_TEXTURE_PATH } from "../render/carried-overlay.js";
import { daylightFor } from "../render/daylight.js";
import { RUNTIME_PHASE } from "../domain/timer-state.js";
import { timerZeroStableId } from "../domain/timer-system.js";
import { navigationPointToWorld } from "../world/map-schema.js";
import { deriveCameraTransform } from "../world/camera.js";
import {
  DYNAMIC_SERVICE_TARGET_KIND,
  createGuestOrderTarget,
  normalizeDynamicServiceTarget,
  resolveDynamicServiceTarget,
} from "../world/dynamic-target-resolver.js";
import {
  CanvasRectAdapter,
  InputTransform,
} from "../world/input-transform.js";
import { WORLD_INTERACTION_ROUTE, WorldInteractionRouter } from "../world/interaction-router.js";
import {
  PLAYER_MOVEMENT_STEP_MILLI_PX,
  PlayerController,
} from "../world/player-controller.js";
import { CANVAS_LOGICAL_SIZE } from "../world/viewport-contract.js";
import { ART_PATH, GROWTH_ICON_ART } from "../render/world-decor.js";
import { InputRouter } from "./input-router.js";
import { centerOf, flyIcons, holdStockCount } from "./craft-fx.js";
import { updateCampaignHud } from "./management-ui.js";
import { CATCH_UP_RULES, catchUpForCampaign } from "../domain/catch-up.js";
import { challengeSaleRules } from "../domain/challenge.js";
import { PanelManager, STATIC_PANEL_DEFINITIONS } from "./panel-manager.js";
import { currentLocale, t } from "./i18n.js";
import { guestChatterLines, guestTicketName } from "./guest-chatter.js";
import {
  EFFECT_ICON_PATH,
  REPUTATION_ICON_PATH,
  appendMoneyText,
  chip,
  effectChipSpecs,
  iconImage,
  INGREDIENT_ICON_PATH,
  seasonIconPath,
  setMoneyText,
  successTone,
} from "./ui-icons.js";

export const CONTRACT_RISK_LABEL = Object.freeze({
  LOW: t("가까운 층"),
  MEDIUM: t("깊은 층"),
  HIGH: t("위험한 층"),
});

// 재료 그림은 ui-icons.js로 옮겼다(r12: 이번 철 표시도 같은 그림을 쓴다). 예전 import 경로는 그대로 둔다.
export { INGREDIENT_ICON_PATH };

// PlayerController.step()는 호출 1회당 고정 PLAYER_MOVEMENT_STEP_MILLI_PX만큼만 이동하는 결정론적
// 단위라 QA collision 테스트가 이를 그대로 사용한다. 실사용 RAF는 화면 주사율(60Hz/120Hz/144Hz)이나
// headless 환경에 따라 호출 빈도가 달라지므로, 여기서 60Hz 기준 accumulator로 감싸 실제 이동 속도를
// 주사율과 무관하게 고정한다 — PlayerController 자체의 결정론적 계약은 바꾸지 않는다.
const MOVEMENT_STEP_MS = 1000 / 60;
const MAX_MOVEMENT_CATCH_UP_STEPS = 5;

export const PROTOTYPE_WORLD_CONTRACT = Object.freeze({
  tileSize: 32,
  widthTiles: 15,
  heightTiles: 15,
  width: 480,
  height: 480,
});

export const PROTOTYPE_ZONES = Object.freeze([
  Object.freeze({
    id: "board",
    label: t("길드 게시판"),
    x: 20,
    y: 20,
    w: 100,
    h: 80,
    color: "#4a6fa5",
    body: t("(3단계에서 구현 예정)"),
  }),
  Object.freeze({
    id: "stove",
    label: t("조리대"),
    x: 360,
    y: 20,
    w: 100,
    h: 80,
    color: "#c9752f",
    body: t("(5단계에서 구현 예정)"),
  }),
  Object.freeze({
    id: "counter",
    label: t("카운터"),
    x: 190,
    y: 380,
    w: 100,
    h: 80,
    color: "#5a9e6f",
    body: t("(6단계에서 구현 예정)"),
  }),
]);

const SEMANTIC_COLORS = Object.freeze({
  board: "#4a6fa5",
  stove: "#c9752f",
  counter: "#5a9e6f",
  storage: "#775a9e",
});

function prototypeRuntimeMapDefinition() {
  const area = PROTOTYPE_WORLD_CONTRACT.widthTiles * PROTOTYPE_WORLD_CONTRACT.heightTiles;
  return freezeDeep({
    schemaVersion: 1,
    mapId: "map.prototype_runtime",
    width: PROTOTYPE_WORLD_CONTRACT.widthTiles,
    height: PROTOTYPE_WORLD_CONTRACT.heightTiles,
    tileSize: PROTOTYPE_WORLD_CONTRACT.tileSize,
    layers: {
      ground: Array(area).fill("tile.prototype.floor"),
      collision: Array(area).fill(0),
      below: Array(area).fill(null),
      above: Array(area).fill(null),
    },
    objects: [],
    zones: PROTOTYPE_ZONES.map((zone) => ({
      zoneId: `zone.prototype-runtime.${zone.id}`,
      semantic: zone.id,
      rect: { x: zone.x, y: zone.y, width: zone.w, height: zone.h },
      approachTileIds: [`approach.prototype-runtime.${zone.id}`],
    })),
    navigation: {
      playerStart: {
        pointId: "point.prototype-runtime.player-start",
        tileX: 7,
        tileY: 7,
        offsetX: 16,
        offsetY: 16,
      },
      spawnPoint: { pointId: "point.prototype-runtime.spawn", tileX: 1, tileY: 13, offsetX: 16, offsetY: 16 },
      exitPoint: { pointId: "point.prototype-runtime.exit", tileX: 2, tileY: 13, offsetX: 16, offsetY: 16 },
      approachPoints: [],
      seatPoints: [],
      tableServiceTargets: [],
      transitions: [],
    },
    expansionRegions: [],
  });
}

export const PROTOTYPE_RUNTIME_MAP_DEFINITION = prototypeRuntimeMapDefinition();

// 작업 설비 창이 비켜 설 칸의 여유(world logical px). 화로·선반 그림은 구역보다 한 칸 위로 솟고
// 그 위에 조리 막대가 뜬다. 주인장 그림은 발에서 위로 1.5칸.
const STATION_KEEP_ABOVE_PX = 44;
const STATION_KEEP_SIDE_PX = 12;
const STATION_KEEP_COOK_HALF_WIDTH_PX = 18;
const STATION_KEEP_COOK_HEIGHT_PX = 52;
const STATION_KEEP_BELOW_FOOT_PX = 6;

function presentationForZone(zone) {
  const prototype = PROTOTYPE_ZONES.find((candidate) => candidate.id === zone.semantic);
  const definition = STATIC_PANEL_DEFINITIONS[zone.semantic] ?? {
    label: zone.semantic,
    body: t("{0} 상호작용", zone.semantic),
  };
  return Object.freeze({
    id: zone.semantic,
    zoneId: zone.zoneId,
    semantic: zone.semantic,
    label: prototype?.label ?? definition.label,
    body: prototype?.body ?? definition.body,
    x: zone.rect.x,
    y: zone.rect.y,
    w: zone.rect.width,
    h: zone.rect.height,
    color: prototype?.color ?? SEMANTIC_COLORS[zone.semantic] ?? "#666666",
  });
}

function lowerDirection(direction) {
  return direction.toLowerCase();
}

function invokeSynchronous(callback, value, field) {
  const outcome = callback(value);
  if (outcome && typeof outcome.then === "function") {
    throw new TypeError(`${field} callback은 Promise를 반환할 수 없습니다.`);
  }
  return outcome;
}

/**
 * Task 33 — board panel을 실제 재료별 수량 입력·Recipe별 메뉴 체크박스가 있는 화면으로
 * 그린다(이전엔 버튼 하나로 첫 Recipe만 자동 구매/등록했다). 실제 domain command만 쓴다.
 */
const BOARD_ERROR_MESSAGE = Object.freeze({
  MARKET_PURCHASE_REQUIRES_PLANNING: t("준비 단계에서만 재료를 구매할 수 있습니다."),
  INSUFFICIENT_MARKET_STOCK: t("선택한 수량만큼 시장 재고가 남아 있지 않습니다."),
  MARKET_PURCHASE_LIMIT_EXCEEDED: t("오늘 구매할 수 있는 수량을 초과했습니다."),
  INSUFFICIENT_AVAILABLE_CASH: t("사용 가능한 현금이 부족합니다."),
  MENU_CONFIRM_LOCKED: t("현재는 메뉴를 변경할 수 없습니다."),
  MENU_EDIT_LOCKED: t("현재는 메뉴를 변경할 수 없습니다."),
  INVENTORY_SHORTAGE: t("메뉴 수량에 필요한 재료가 부족합니다. 시장에서 재료를 더 구매해주세요."),
  SERVICE_START_PLAN_REQUIRED: t("메뉴 수량을 정하고 메뉴 확정을 먼저 눌러주세요."),
  SERVICE_START_UNCONFIRMED_MENU_EDITS: t("변경한 메뉴를 다시 확정해주세요."),
  SERVICE_START_ENABLED_RECIPE_REQUIRED: t("판매 수량이 1개 이상인 메뉴가 필요합니다."),
  SERVICE_START_AVAILABLE_SLOT_REQUIRED: t("확정된 판매 메뉴가 없습니다."),
  ARREARS_DEBT_PRINCIPAL_BLOCKED: t("연체를 먼저 갚아야 빚을 갚을 수 있습니다."),
  DEBT_PAYMENT_EXCEEDS_PRINCIPAL: t("남은 빚보다 많이 갚을 수 없습니다."),
  NO_DEBT_PRINCIPAL: t("갚을 빚이 없습니다."),
  NO_ARREARS: t("갚을 연체가 없습니다."),
  DECOR_REPUTATION_LOCKED: t("평판이 더 필요합니다."),
  DECOR_ALREADY_OWNED: t("이미 들여놓은 장식입니다."),
  DECOR_REQUIRES_PLANNING: t("준비 단계에서만 장식을 살 수 있습니다."),
});

// 게시판 행 끝에 붙는 "지금 못 하는 이유". 전에는 FACILITY_STAGE_LOCKED 같은 코드가 그대로 보였다.
const DISABLED_REASON_LABEL = Object.freeze({
  FACILITY_PURCHASE_REQUIRES_PLANNING: t("준비 단계에서만 구매"),
  FACILITY_ALREADY_PURCHASED: t("구매 완료"),
  FACILITY_STAGE_LOCKED: t("평판이 더 필요해요"),
  INSUFFICIENT_AVAILABLE_CASH: t("현금 부족"),
  CONTRACT_ALREADY_ACCEPTED_FOR_DAY: t("의뢰는 하루 1건만 맡길 수 있어요"),
  CONTRACT_ARRIVAL_AFTER_CAMPAIGN: t("영업 종료 뒤 도착"),
  DECOR_REQUIRES_PLANNING: t("준비 단계에서만 구매"),
  DECOR_ALREADY_OWNED: t("구매 완료"),
  DECOR_REPUTATION_LOCKED: t("평판이 더 필요해요"),
});

function disabledReasonLabel(code) {
  if (!code) return "";
  return ` · ${DISABLED_REASON_LABEL[code] ?? t("지금은 불가")}`;
}

const FACILITY_EFFECT_FIELD = Object.freeze({
  TIMING_WINDOW_BONUS_MS: "timingWindowBonusMs",
  PATIENCE_BONUS_MS: "patienceBonusMs",
});

/** 시설 효과 칩: 타이밍 +0.12초, 인내심 +5초, 시장 구매 한도 +N. */
function facilityEffectSpecs(effect) {
  if (!effect) return [];
  if (effect.type === "MARKET_PURCHASE_LIMIT_BONUS_QUANTITY") {
    return [{ icon: EFFECT_ICON_PATH.variety, text: t("시장 구매 한도 +{0}", effect.value), tone: "good" }];
  }
  const field = FACILITY_EFFECT_FIELD[effect.type];
  return field ? effectChipSpecs({ [field]: effect.value }) : [];
}

// 방금 산 시설·장식 id. 게시판을 다시 그릴 때 그 줄만 한 번 톡 튀어 오른다.
let freshGrowthId = null;

/** 시설·장식 줄 맨 앞 아이콘: 방에 놓이는 그림을 그대로 작게. */
function growthIcon(root, el, growthId) {
  const art = GROWTH_ICON_ART[growthId];
  const frame = el("span", { className: "growth-icon" });
  if (art && ART_PATH[art]) frame.append(iconImage(root, ART_PATH[art], { className: "growth-icon-img" }));
  return frame;
}

/** 아늑함 칩. 하트는 손님 감정 시트(emotes.png) 첫 칸을 CSS로 잘라 쓴다. */
function comfortChip(root, comfort) {
  const node = chip(root, { text: t("아늑함 +{0}", comfort), tone: "good", className: "comfort-chip" });
  const heart = root.createElement("span");
  heart.className = "comfort-heart";
  heart.setAttribute("aria-hidden", "true");
  node.prepend(heart);
  return node;
}

/**
 * 시설·장식 한 줄: 아이콘, 이름, 효과 칩, 값(동전), 평판 조건 막대. 의뢰 줄과 같은 꼴이다.
 * 전에는 "화로 온도계 · 90G · 평판 30/36 · 평판이 더 필요해요" 한 줄 글이었다.
 */
function growthRow({ root, el, growthId, name, costG, effectChips, condition, owned, purchaseEnabled, disabledReason, lockedCode, purchaseButton, description = "" }) {
  const current = Number.isInteger(condition.current) ? condition.current : 0;
  const threshold = Math.max(0, condition.threshold ?? 0);
  const met = condition.met || owned;
  const head = el("div", { className: "facility-head" }, [
    el("strong", { className: "facility-name", textContent: name }),
    ...effectChips,
    chip(root, { text: `${costG}G`, tone: "neutral", className: "facility-cost" }),
  ]);
  let requirement;
  if (threshold > 0) {
    const fill = el("span", { className: "req-bar-fill" });
    fill.style.width = `${Math.min(100, Math.round((current / threshold) * 100))}%`;
    requirement = el("div", { className: `facility-req${met ? " is-met" : ""}` }, [
      iconImage(root, REPUTATION_ICON_PATH, { className: "facility-req-icon" }),
      el("span", { className: "facility-req-label", textContent: t("평판 {0}/{1}", Math.min(current, threshold), threshold) }),
      el("span", { className: "req-bar" }, [fill]),
    ]);
  } else {
    requirement = el("div", { className: "facility-req is-met is-free" }, [
      iconImage(root, REPUTATION_ICON_PATH, { className: "facility-req-icon" }),
      el("span", { className: "facility-req-label", textContent: t("평판 조건 없음") }),
    ]);
  }
  let statusText = "";
  if (owned) statusText = t("설치했어요");
  else if (disabledReason === lockedCode) statusText = t("평판 {0} 더 필요해요", Math.max(0, threshold - current));
  else if (disabledReason) statusText = disabledReasonLabel(disabledReason).replace(/^ · /, "");
  else statusText = t("지금 살 수 있어요");
  const main = el("div", { className: "facility-main" }, [head]);
  if (description) main.append(el("span", { className: "facility-desc", textContent: description }));
  main.append(requirement);
  main.append(el("small", { className: `facility-status${purchaseEnabled ? " is-ready" : ""}`, textContent: statusText }));
  const row = el("li", { className: "facility-card" }, [growthIcon(root, el, growthId), main, purchaseButton]);
  row.dataset.state = owned ? "owned" : purchaseEnabled ? "ready" : met ? "cash" : "locked";
  row.dataset.growthId = growthId;
  if (freshGrowthId === growthId) row.classList.add("is-fresh");
  return row;
}

function facilityRow({ root, el, stage, purchaseButton }) {
  return growthRow({
    root, el, purchaseButton,
    growthId: stage.facilityId,
    name: t(stage.displayName),
    costG: stage.costG,
    effectChips: facilityEffectSpecs(stage.effect).map((spec) => chip(root, spec)),
    condition: stage.condition,
    owned: stage.purchased,
    purchaseEnabled: stage.purchaseEnabled,
    disabledReason: stage.disabledReason,
    lockedCode: "FACILITY_STAGE_LOCKED",
  });
}

function decorRow({ root, el, item, patienceMsPerPoint, purchaseButton }) {
  return growthRow({
    root, el, purchaseButton,
    growthId: item.decorId,
    name: t(item.displayName),
    costG: item.costG,
    effectChips: [
      comfortChip(root, item.comfort),
      ...effectChipSpecs({ patienceBonusMs: item.comfort * patienceMsPerPoint }).map((spec) => chip(root, spec)),
    ],
    condition: item.condition,
    owned: item.owned,
    purchaseEnabled: item.purchaseEnabled,
    disabledReason: item.disabledReason,
    lockedCode: "DECOR_REPUTATION_LOCKED",
    description: t(item.description),
  });
}

/** 아늑함 막대: 칸 MAX개 중 찬 칸, 그리고 지금 손님 인내심에 더해지는 초. */
function comfortMeter(root, el, projection) {
  const pips = el("span", { className: "comfort-pips" });
  for (let index = 0; index < projection.maxComfort; index += 1) {
    pips.append(el("span", { className: `comfort-pip${index < projection.comfort ? " is-on" : ""}` }));
  }
  const heart = el("span", { className: "comfort-heart comfort-heart--big" });
  heart.setAttribute("aria-hidden", "true");
  const seconds = projection.patienceBonusMs / 1000;
  return el("div", { className: "comfort-meter" }, [
    heart,
    el("strong", { className: "comfort-label", textContent: t("아늑함 {0}/{1}", projection.comfort, projection.maxComfort) }),
    pips,
    el("span", { className: "comfort-effect", textContent: projection.comfort > 0 ? t("손님 인내심 +{0}초", Number.isInteger(seconds) ? seconds : seconds.toFixed(1)) : t("장식을 들이면 손님이 더 오래 기다려요") }),
  ]);
}

function boardResultMessage(result, fallback) {
  if (result?.ok) return fallback;
  if (result?.code === "INSUFFICIENT_AVAILABLE_CASH") {
    const details = result.diagnostics?.find((diagnostic) =>
      Number.isSafeInteger(diagnostic?.details?.amountG) &&
      Number.isSafeInteger(diagnostic?.details?.availableCashG),
    )?.details;
    if (details) return t("구매 가능 {0}G / 필요 {1}G입니다. 계약 예약금은 구매에 쓸 수 없습니다.", details.availableCashG, details.amountG);
  }
  const diagnosticMessage = result?.diagnostics?.find(
    (diagnostic) => typeof diagnostic?.details?.message === "string",
  )?.details?.message;
  return (currentLocale() === "ko" ? diagnosticMessage : null) ?? BOARD_ERROR_MESSAGE[result?.code] ?? t("처리할 수 없습니다. ({0})", result?.code ?? "UNKNOWN");
}

function renderBoardPanel(app, bodyEl, root, initialMessage = "") {
  bodyEl.textContent = "";
  const composition = createRuntimeComposition(app);
  const el = (tag, props = {}, children = []) => {
    const node = root.createElement(tag);
    Object.assign(node, props);
    for (const child of children) node.append(child);
    return node;
  };

  // 돈이 들어간 문장: "412G"를 숫자 + 동전으로 그린다(textContent는 그대로).
  const moneyEl = (tag, props, text) => {
    const node = el(tag, props);
    appendMoneyText(root, node, text);
    return node;
  };

  const section = (titleText) => {
    const heading = el("h3", { className: "panel-section-title", textContent: titleText });
    bodyEl.append(heading);
  };
  const status = el("p", { className: "panel-action-result" });
  setMoneyText(status, initialMessage);
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const setStatus = (text) => { setMoneyText(status, text); };

  const rerender = (message = "") => renderBoardPanel(app, bodyEl, root, message);
  bodyEl.append(status);

  // --- 시장: 재료별 수량 입력 ---
  section(t("시장 — 재료 구매"));
  const snapshot = app.store.getSnapshot();
  const planningPhase = snapshot.runtimePhase === "PLANNING";
  const availableCashG = snapshot.economy.cashG - snapshot.economy.contractReserveG;
  const ingredient = (ingredientId) =>
    app.ingredientCatalog?.find((entry) => entry.ingredientId === ingredientId) ?? null;
  const ingredientName = (ingredientId) => t(ingredient(ingredientId)?.displayName ?? ingredientId);
  const cashGuide = moneyEl("p", { className: "panel-service-guide market-cash-guide" },
    snapshot.economy.contractReserveG > 0
      ? t("보유 {0}G · 계약 예약 {1}G · 구매 가능 {2}G", snapshot.economy.cashG, snapshot.economy.contractReserveG, availableCashG)
      : t("구매 가능 현금 {0}G", availableCashG));
  bodyEl.append(cashGuide);
  // ── r11 마지막 날 상환: 재료를 다 사 버리면 빚 갚을 돈이 없다. 장 보기 전에 남길 돈을 알려 준다. ──
  const lastDayDebt = lastDayDebtPlan(snapshot);
  if (lastDayDebt) {
    const keepLine = moneyEl("p", { className: "panel-service-guide last-day-guide" },
      t("마지막 날: 빚 {0}G는 장사 전에 갚아야 승리해요. 재료를 사고도 {1}G(빚 + 오늘 고정비)는 남겨 두세요",
        lastDayDebt.debtG, lastDayDebt.debtG + lastDayDebt.fixedCostG));
    keepLine.dataset.tone = "warning";
    bodyEl.append(keepLine);
  }
  // ── r11 마지막 날 상환 끝 ──

  // 오늘 장사 규칙 요약: 평판·카드가 실제로 무엇을 바꿨는지 보이게 한다.
  const upgradeEffects = aggregateRunUpgradeEffects(snapshot.extensions, { day: snapshot.campaign?.day ?? null });
  const runUpgradeProjection = projectRunUpgrades(snapshot);
  const ownedCards = runUpgradeProjection.owned;
  let expectedGuests = null;
  try {
    expectedGuests = projectExpectedGuestCount({
      campaign: snapshot.campaign,
      events: snapshot.events,
      upgradeGuestBonus: upgradeEffects.guestCountBonus,
    });
  } catch {
    expectedGuests = null;
  }
  const varietyLimit = DIRECT_SERVICE_DEFAULTS.varietyReputationSalesPerRecipe + upgradeEffects.varietyLimitBonus;
  bodyEl.append(moneyEl("p", { className: "panel-service-guide day-rules-guide" },
    t("{0}같은 요리는 하루 {1}번까지만 제값을 받고 평판이 올라요", expectedGuests === null ? "" : t("오늘 손님 약 {0}명 · ", expectedGuests), varietyLimit) +
      `${Number.isSafeInteger(snapshot.contracts?.fixedCostG) ? t(" · 오늘 고정비 {0}G", snapshot.contracts.fixedCostG) : ""}`));
  if (ownedCards.length > 0) {
    bodyEl.append(el("p", {
      className: "panel-service-guide owned-cards-guide",
      textContent: t("보유 카드: {0}", ownedCards.map((card) => card.stacks > 1 ? `${t(card.displayName)} x${card.stacks}` : t(card.displayName)).join(", ")),
    }));
  }
  for (const bonus of runUpgradeProjection.setBonuses ?? []) {
    bodyEl.append(el("p", {
      className: "panel-service-guide set-bonus-guide",
      textContent: t("세트 보너스: {0}", t(bonus.description)),
    }));
  }
  // 오늘 판의 길에서 고른 칸(하루만 적용).
  const todayRoutePick = (snapshot.extensions?.roguelite?.routePicks ?? [])
    .find((entry) => entry?.day === snapshot.campaign?.day);
  const routeType = todayRoutePick ? getRouteNodeType(todayRoutePick.type) : null;
  if (routeType) {
    bodyEl.append(el("p", {
      className: "panel-service-guide route-guide",
      textContent: t("오늘의 길: {0} — {1}", t(routeType.displayName), t(routeType.description)),
    }));
  }
  // 동네 인심: 어제 손님이 그냥 갔으면 조용한 날에 인내심·첫 접시 값이 붙는다(catch-up.js).
  const catchUp = catchUpForCampaign(snapshot.campaign, snapshot.extensions);
  if (catchUp.active || catchUp.waiting) {
    const line = el("p", { className: `panel-service-guide catch-up-guide${catchUp.active ? "" : " is-waiting"}` });
    line.append(el("span", {
      textContent: catchUp.active
        ? t("동네 인심: 어제 손님 {0}명이 그냥 가서 오늘은 이웃이 도와줘요", catchUp.walkoutsYesterday)
        : t("동네 인심 쉼: 오늘은 북적이는 길이라 이웃 도움이 없어요 (어제 놓친 손님 {0}명)", catchUp.walkoutsYesterday),
    }));
    if (catchUp.active) {
      for (const spec of effectChipSpecs({ patienceBonusMs: catchUp.patienceBonusMs })) line.append(chip(root, spec));
      if (catchUp.priceBonusBp > 0) {
        line.append(chip(root, { icon: EFFECT_ICON_PATH.price, tone: "good",
          text: t("첫 {0}접시 값 +{1}%", catchUp.plateLimit, catchUp.priceBonusBp / 100) }));
      }
    }
    bodyEl.append(line);
  }
  // 도전 단계의 판매 규칙(길드 몫, 까다로운 손님)을 장 보기 전에 다시 알려 준다.
  const saleRules = challengeSaleRules(app.challengeLevel ?? 0);
  if (saleRules.guildLevyFromPlate !== null || saleRules.nonPerfectPriceDeltaBp !== 0) {
    const line = el("p", { className: "panel-service-guide challenge-sale-guide" });
    line.append(el("span", { textContent: t("도전 규칙") }));
    if (saleRules.guildLevyFromPlate !== null) {
      line.append(chip(root, { icon: EFFECT_ICON_PATH.price, tone: "bad",
        text: saleRules.guildLevyToPlate == null
          ? t("{0}번째 접시부터 길드 몫 {1}%", saleRules.guildLevyFromPlate, saleRules.guildLevyBp / 100)
          : t("{0}~{1}번째 접시 길드 몫 {2}%", saleRules.guildLevyFromPlate, saleRules.guildLevyToPlate, saleRules.guildLevyBp / 100) }));
    }
    if (saleRules.nonPerfectPriceDeltaBp !== 0) {
      line.append(chip(root, { icon: EFFECT_ICON_PATH.timing, tone: "bad",
        text: t("완벽하지 않은 요리 값 {0}%", saleRules.nonPerfectPriceDeltaBp / 100) }));
    }
    bodyEl.append(line);
  }
  // 오늘 고른 갈림길 사건(하루만 적용).
  const incidentView = projectIncident(snapshot);
  if (incidentView.incident && incidentView.pickedOption) {
    bodyEl.append(el("p", {
      className: "panel-service-guide incident-guide",
      textContent: t("오늘의 갈림길: {0} — {1}", t(incidentView.incident.displayName), t(incidentView.pickedOption.label)),
    }));
  }
  // r12: 이번 철과 오늘 장날 특가를 장 보기 전에 보여 준다(재료값은 아래 줄 값에 이미 들어가 있다).
  const runSeason = readRunSeason(snapshot.extensions);
  appendSeasonGuide(root, el, bodyEl, runSeason);
  const todayDealId = todayRouteDealId(snapshot);
  if (todayDealId) {
    const dealLine = el("p", { className: "panel-service-guide season-guide market-deal-guide" });
    dealLine.dataset.dealIngredient = todayDealId;
    if (INGREDIENT_ICON_PATH[todayDealId]) dealLine.append(iconImage(root, INGREDIENT_ICON_PATH[todayDealId], { className: "season-guide-icon" }));
    dealLine.append(el("strong", { textContent: t("장날 특가") }));
    dealLine.append(chip(root, { icon: EFFECT_ICON_PATH.market, tone: "good",
      text: t("{0} {1}%", ingredientName(todayDealId), MARKET_DEAL_RULES.discountBp / 100) }));
    bodyEl.append(dealLine);
  }
  bodyEl.append(stockStrip({ root, el, snapshot, ingredientName }));
  const offerList = el("ul", { className: "panel-list" });
  for (const offer of snapshot.market?.offers ?? []) {
    const soldOut = offer.availableQuantity <= 0;
    const qtyInput = el("input", {
      type: "number", min: "1", max: String(Math.max(1, offer.availableQuantity)), value: "1",
      className: "panel-qty-input", disabled: soldOut || !planningPhase,
    });
    const buyButton = el("button", {
      type: "button",
      textContent: soldOut ? t("품절") : t("구매"),
      disabled: soldOut || !planningPhase,
    });
    buyButton.dataset.boardAction = "market-buy";
    buyButton.addEventListener("click", async () => {
      buyButton.disabled = true;
      const quantity = Math.max(1, Math.min(offer.availableQuantity, Number(qtyInput.value) || 1));
      // 산 재료가 이 줄의 아이콘에서 보관고 칸으로 날아간다(다시 그리기 전에 출발점을 적어 둔다).
      const from = centerOf(icon);
      const before = String(unreservedIngredientCounts(app.store.getSnapshot().inventory).get(offer.ingredientId) ?? 0);
      const result = await composition.buyMarketOffer({ offerId: offer.offerId, quantity });
      rerender(boardResultMessage(result, t("구매 완료: {0} x{1}", ingredientName(offer.ingredientId), quantity)));
      if (result.ok) flyPurchaseToStock({ root, bodyEl, ingredientId: offer.ingredientId, quantity, from, before });
    });
    const definition = ingredient(offer.ingredientId);
    const icon = el("img", {
      className: "market-offer-icon",
      src: INGREDIENT_ICON_PATH[offer.ingredientId] ?? "",
      alt: "",
    });
    const grade = qualityGradeInfo(offer.quality);
    const gradeBadge = el("b", { className: "quality-grade", textContent: t(grade.label) });
    gradeBadge.style.color = grade.color;
    const details = el("div", { className: "market-offer-details" }, [
      el("strong", { textContent: ingredientName(offer.ingredientId) }),
      el("span", {}, [
        root.createTextNode(t("{0} · 품질 {1} ", (definition?.flavorProfile ? t(definition.flavorProfile) : t("특제")), offer.quality)),
        gradeBadge,
      ]),
      moneyEl("small", {}, marketPriceLabel(offer, marketPriceBonusBpFor(snapshot.extensions, snapshot.campaign?.day ?? null, offer.ingredientId))),
    ]);
    const controls = el("div", { className: "market-offer-controls" }, [qtyInput, buyButton]);
    const row = el("li", { className: "market-offer-card" }, [icon, details, controls]);
    // r12: 이번 철 재료·오늘 특가 재료 줄에 작은 표를 붙인다.
    if (runSeason?.ingredientId === offer.ingredientId) {
      row.classList.add("is-season");
      details.append(el("em", { className: "season-tag", textContent: t("이번 철 재료") }));
    }
    if (todayDealId === offer.ingredientId) {
      row.classList.add("is-deal");
      details.append(el("em", { className: "season-tag season-tag--deal", textContent: t("장날 특가") }));
    }
    offerList.append(row);
  }
  if ((snapshot.market?.offers ?? []).length === 0) offerList.append(el("li", { textContent: t("오늘은 더 구매할 재료가 없습니다.") }));
  bodyEl.append(offerList);

  // --- Contracts ---
  section(t("모험가 의뢰 · 내일 가져올 식재료"));
  bodyEl.append(el("p", {
    className: "panel-service-guide",
    textContent: t("선금을 내면 모험가가 내일 아침 재료를 가져와요. 등급은 봇짐을 풀어 봐야 알아요. 실패하면 선금만 잃어요."),
  }));
  const contractProjection = app.contractSystem.project(snapshot);
  const contractList = el("ul", { className: "panel-list" });
  for (const offer of contractProjection.offers) {
    const riskCheck = el("input", {
      type: "checkbox",
      checked: !offer.fixedCostRiskConfirmationRequired,
      disabled: !offer.fixedCostRiskConfirmationRequired || !offer.acceptanceEnabled,
      ariaLabel: t("고정비 부족 위험 확인"),
    });
    const acceptedToday = snapshot.contracts?.acceptedContractIdForDay === offer.contractId;
    const acceptButton = el("button", {
      type: "button",
      textContent: acceptedToday ? t("수락함") : offer.acceptanceEnabled ? t("수락") : t("수락 불가"),
      disabled: !planningPhase || !offer.acceptanceEnabled || offer.fixedCostRiskConfirmationRequired,
    });
    if (offer.fixedCostRiskConfirmationRequired) {
      riskCheck.addEventListener("change", () => { acceptButton.disabled = !riskCheck.checked; });
    }
    acceptButton.addEventListener("click", async () => {
      acceptButton.disabled = true;
      const result = await composition.acceptContract({
        offerId: offer.offerId,
        fixedCostRiskConfirmed: riskCheck.checked,
      });
      rerender(boardResultMessage(result, t("계약을 수락했습니다. 입고일을 확인하세요.")));
    });
    const bestRareChance = Math.max(0, ...(offer.lines ?? []).map((line) => rareChancePercent(line.qualityDistribution)));
    // 한 줄 글 대신 훑어볼 수 있게: 제목 + 성공률 칩, 재료 아이콘과 수량, 값·선금·도착일 칩.
    const head = el("div", { className: "contract-head" }, [
      el("strong", { className: "contract-title", textContent: t("{0} 의뢰", CONTRACT_RISK_LABEL[offer.risk] ?? offer.risk) }),
      chip(root, { text: t("성공 {0}%", offer.successRate), tone: successTone(offer.successRate), className: "contract-success" }),
      chip(root, { icon: EFFECT_ICON_PATH.rare, text: t("희귀 {0}%", bestRareChance), tone: "info" }),
    ]);
    const goods = el("div", { className: "contract-goods" });
    for (const line of offer.lines ?? []) {
      const good = el("span", { className: "contract-good" });
      if (INGREDIENT_ICON_PATH[line.ingredientId]) {
        good.append(iconImage(root, INGREDIENT_ICON_PATH[line.ingredientId], { className: "contract-good-icon" }));
      }
      good.append(el("span", { className: "contract-good-name", textContent: ingredientName(line.ingredientId) }));
      good.append(el("b", { className: "contract-good-qty", textContent: `x${line.quantity}` }));
      goods.append(good);
    }
    const terms = el("div", { className: "contract-terms" }, [
      chip(root, { text: t("총 {0}G", offer.totalPriceG), tone: "neutral", className: "contract-price" }),
      chip(root, { text: t("시장가 -{0}%", offer.discountPercent), tone: "good", title: t("시장보다 {0}% 쌈", offer.discountPercent) }),
      chip(root, { text: t("선금 {0}G", offer.prepaidG), tone: "neutral" }),
      chip(root, { icon: EFFECT_ICON_PATH.arrival, text: t("{0}일차 도착", offer.arrivalDay) /* r13-ui: 한국어에 "Day"가 남아 있었다 */, tone: "neutral" }),
    ]);
    const statusText = acceptedToday ? t("수락한 의뢰") : offer.disabledReason ? disabledReasonLabel(offer.disabledReason).replace(/^ · /, "") : "";
    const main = el("div", { className: "contract-main" }, [head, goods, terms]);
    if (statusText) main.append(el("small", { className: "contract-status", textContent: statusText }));
    const row = el("li", { className: "contract-card" }, [
      main,
      el("div", { className: "contract-actions" }, [
        ...(offer.fixedCostRiskConfirmationRequired
          ? [el("label", { className: "panel-confirm-label" }, [riskCheck, root.createTextNode(t(" 위험 확인"))])]
          : []),
        acceptButton,
      ]),
    ]);
    row.dataset.risk = offer.risk;
    if (acceptedToday) row.dataset.accepted = "true";
    contractList.append(row);
  }
  if (contractProjection.offers.length === 0) {
    contractList.append(el("li", { textContent: t("오늘 제안된 계약이 없습니다.") }));
  }
  bodyEl.append(contractList);

  // --- Facilities ---
  section(t("시설 · 영구 업그레이드"));
  const facilityProjection = app.facilitySystem.project(snapshot);
  const facilityList = el("ul", { className: "panel-list" });
  for (const stage of facilityProjection.stages) {
    const purchaseButton = el("button", {
      type: "button",
      textContent: stage.purchased ? t("구매 완료") : t("구매"),
      disabled: !planningPhase || !stage.purchaseEnabled,
    });
    purchaseButton.addEventListener("click", async () => {
      purchaseButton.disabled = true;
      const result = await composition.purchaseFacility({ facilityId: stage.facilityId });
      if (result?.ok) freshGrowthId = stage.facilityId;
      rerender(boardResultMessage(result, t("{0} 시설을 구매했습니다.", t(stage.displayName))));
    });
    facilityList.append(facilityRow({ root, el, stage, purchaseButton }));
  }
  bodyEl.append(facilityList);

  // --- 장식 · 아늑함 ---
  // 산 장식은 홀에 놓이고, 아늑함 1마다 손님 인내심이 조금 늘어난다(js/domain/tavern-decor.js).
  if (app.tavernDecorSystem) {
    section(t("장식 · 아늑함"));
    const decorProjection = app.tavernDecorSystem.project(snapshot);
    bodyEl.append(comfortMeter(root, el, decorProjection));
    const decorList = el("ul", { className: "panel-list" });
    for (const item of decorProjection.items) {
      const purchaseButton = el("button", {
        type: "button",
        textContent: item.owned ? t("구매 완료") : t("구매"),
        disabled: !planningPhase || !item.purchaseEnabled,
      });
      purchaseButton.dataset.boardAction = `decor:${item.decorId}`;
      purchaseButton.addEventListener("click", async () => {
        purchaseButton.disabled = true;
        const result = await composition.purchaseDecor({ decorId: item.decorId });
        if (result?.ok) freshGrowthId = item.decorId;
        rerender(boardResultMessage(result, t("{0} 구매 완료. 창을 닫으면 홀에 놓여요.", t(item.displayName))));
      });
      decorList.append(decorRow({ root, el, item, patienceMsPerPoint: decorProjection.patienceMsPerPoint, purchaseButton }));
    }
    bodyEl.append(decorList);
  }
  freshGrowthId = null;

  // --- 빚·연체 상환 ---
  // 승리 조건이 "14일차 결산에서 빚 0G"인데, 상환 명령은 있어도 화면에서 부를 방법이 없어
  // 어떻게 해도 승리할 수 없었다. 준비 단계에서 가용 현금으로 원금·연체를 갚는다.
  section(t("빚 · 연체 상환"));
  const economyView = projectEconomy(snapshot.economy, snapshot.runtimePhase);
  const debtList = el("ul", { className: "panel-list" });
  const paymentRow = ({ label, control, action, actionKey, doneText }) => {
    const maximumG = control.maximumG;
    const amountInput = el("input", {
      type: "number", min: "1", max: String(Math.max(1, maximumG)), value: String(Math.max(1, maximumG)),
      className: "panel-qty-input", disabled: !control.enabled,
    });
    const payButton = el("button", { type: "button", textContent: t("갚기"), disabled: !control.enabled });
    payButton.dataset.boardAction = actionKey;
    payButton.addEventListener("click", async () => {
      payButton.disabled = true;
      const amountG = Math.max(1, Math.min(maximumG, Math.floor(Number(amountInput.value) || 0)));
      const result = await action({ amountG });
      rerender(boardResultMessage(result, doneText(amountG)));
    });
    debtList.append(el("li", {}, [moneyEl("span", {}, label), amountInput, payButton]));
  };
  if (snapshot.economy.arrearsG > 0) {
    paymentRow({
      label: t("연체 {0}G · 이틀 연속 연체되거나 80G를 넘기면 파산합니다", snapshot.economy.arrearsG),
      control: economyView.controls.arrearsPayment,
      action: (input) => composition.payArrears(input),
      actionKey: "arrears-pay",
      doneText: (amountG) => t("연체 {0}G를 갚았습니다.", amountG),
    });
  }
  // 빚은 준비 단계에서만 갚는다. 14일차 장사로 번 돈은 결산 뒤라 못 쓰니, 마지막 날 아침에 그 사실을 알려 준다
  // (밸런스 시뮬레이터도 마지막 준비에 고정비만 남기고 다 갚는다고 본다, tools/balance-sim.mjs).
  const lastPrepDay = (snapshot.campaign?.day ?? 0) >= 14;
  const arrearsNote = snapshot.economy.arrearsG > 0 ? t(" · 연체를 먼저 갚아야 합니다") : "";
  paymentRow({
    label: snapshot.economy.debtG <= 0
      ? t("빚을 모두 갚았습니다.")
      : lastPrepDay
        ? t("빚 {0}G · 오늘이 갚을 마지막 기회예요. 장사로 번 돈은 결산 뒤라 못 갚아요{1}", snapshot.economy.debtG, arrearsNote)
        : t("빚 {0}G · 14일차 결산까지 0G로 만들어야 승리합니다{1}", snapshot.economy.debtG, arrearsNote),
    control: economyView.controls.debtPrincipalPayment,
    action: (input) => composition.repayDebt(input),
    actionKey: "debt-repay",
    doneText: (amountG) => t("빚 {0}G를 갚았습니다.", amountG),
  });
  bodyEl.append(debtList);

  // --- 메뉴: Recipe별 체크박스 + 수량 ---
  section(t("메뉴 · 오늘 팔 요리"));
  // ── r11 오늘의 입맛: 날마다 손님들이 찾는 요리 하나(guest-kinds.js). 메뉴를 고르기 전에 한 줄로 보여 준다. ──
  const cravingId = todayCravingForState(snapshot.campaign, snapshot.recipes);
  if (cravingId) {
    const cravingRecipe = snapshot.recipes?.definitions?.find((def) => def.recipeId === cravingId);
    const cravingLine = el("p", { className: "panel-service-guide craving-guide" });
    cravingLine.dataset.craving = cravingId;
    if (RECIPE_TEXTURE_PATH[cravingId]) cravingLine.append(iconImage(root, RECIPE_TEXTURE_PATH[cravingId], { className: "craving-guide-icon" }));
    cravingLine.append(el("span", { textContent: t("오늘의 입맛: {0}", t(cravingRecipe?.displayName ?? cravingId)) }));
    cravingLine.append(chip(root, { icon: EFFECT_ICON_PATH.price, tone: "good", text: t("값 +{0}%", CRAVING_RULES.priceBonusBp / 100) }));
    cravingLine.append(chip(root, { icon: EFFECT_ICON_PATH.variety, tone: "good", text: t("제값 한도 {0}", `+${CRAVING_RULES.varietyLimitBonus}`) }));
    bodyEl.append(cravingLine);
  }
  // ── r11 오늘의 입맛 끝 ──
  const menuSeason = readRunSeason(snapshot.extensions);
  appendSeasonGuide(root, el, bodyEl, menuSeason); // r12 이번 철
  const draftByRecipeId = new Map((snapshot.menu?.draftEntries ?? []).map((entry) => [entry.recipeId, entry]));
  const recipeList = el("ul", { className: "panel-list" });
  const menuLocked = snapshot.menu?.locked === true;
  const menuControls = [];
  // 처음엔 재고가 비어 있다. 줄마다 지금 재료로 몇 인분이 되는지 보여 줘야 시장에서 뭘 살지 안다.
  const ownedByIngredient = unreservedIngredientCounts(snapshot.inventory);
  // 재료를 사면 패널이 다시 그려진다. 확정 전에 입력한 수량이 0으로 돌아가지 않게 그날 입력을 붙잡아 둔다.
  const menuEdits = menuEditsFor(bodyEl, snapshot.campaign?.day ?? 0);
  const confirmedByRecipeId = new Map((snapshot.menu?.confirmedEntries ?? [])
    .filter((entry) => entry.enabled && entry.plannedQuantity > 0)
    .map((entry) => [entry.recipeId, entry.plannedQuantity]));
  // 방금 메뉴를 확정했으면 확정된 줄에 차례로 도장이 찍히고 영업 시작 버튼이 빛난다(표시 전용, 한 번만).
  const stampMenu = menuStampPanels.has(bodyEl);
  menuStampPanels.delete(bodyEl);
  let stampIndex = 0;
  for (const recipeId of snapshot.recipes?.unlockedRecipeIds ?? []) {
    const recipe = snapshot.recipes.definitions.find((def) => def.recipeId === recipeId);
    const draft = draftByRecipeId.get(recipeId);
    const edit = menuEdits.get(recipeId);
    const checkbox = el("input", {
      type: "checkbox",
      checked: edit ? edit.enabled : Boolean(draft?.enabled),
      disabled: menuLocked || !planningPhase,
    });
    const qtyInput = el("input", {
      type: "number", min: "0", max: "20", value: String(edit ? edit.quantity : (draft?.plannedQuantity ?? 0)),
      className: "panel-qty-input", disabled: menuLocked || !planningPhase,
    });
    const remember = () => menuEdits.set(recipeId, {
      enabled: checkbox.checked, quantity: Math.max(0, Number(qtyInput.value) || 0),
    });
    checkbox.addEventListener("change", remember);
    qtyInput.addEventListener("input", remember);
    menuControls.push({ recipeId, recipe, checkbox, qtyInput });
    const requirements = (recipe?.ingredientRequirements ?? [])
      .map((requirement) => `${ingredientName(requirement.ingredientId)} x${requirement.quantity}`)
      .join(", ");
    const row = el("li", {}, [
      checkbox,
      moneyEl("span", {}, t("{0} · {1}G · 필요: {2}", t(recipe?.displayName ?? recipeId), recipe?.basePriceG ?? "?", requirements)
          + ` · ${stockLabel(confirmedByRecipeId.get(recipeId) ?? 0, servingsFromStock(recipe, ownedByIngredient))}`),
      qtyInput,
    ]);
    if (recipeId === cravingId) row.classList.add("is-craving"); // r11 오늘의 입맛 줄 표시
    // r12: 이번 철 재료가 든 요리 줄에는 그 재료 그림을 붙인다.
    if (menuSeason && (recipe?.ingredientRequirements ?? []).some((requirement) => requirement.ingredientId === menuSeason.ingredientId)) {
      row.classList.add("is-season");
      const seasonIcon = seasonIconPath(menuSeason);
      if (seasonIcon) checkbox.after(iconImage(root, seasonIcon, { className: "season-row-icon", alt: t("이번 철 재료") }));
    }
    if (confirmedByRecipeId.has(recipeId)) {
      row.classList.add("is-menu-confirmed");
      const seal = el("i", { className: "menu-seal" });
      seal.setAttribute("aria-hidden", "true");
      qtyInput.before(seal);
      if (stampMenu) {
        row.classList.add("is-menu-stamped");
        row.style.setProperty("--stamp-index", String(stampIndex));
        stampIndex += 1;
      }
    }
    recipeList.append(row);
  }
  bodyEl.append(recipeList);

  const confirmButton = el("button", { type: "button", textContent: menuLocked ? t("메뉴 확정됨") : t("메뉴 확정") });
  confirmButton.dataset.boardAction = "menu-confirm";
  confirmButton.disabled = menuLocked || !planningPhase;
  confirmButton.addEventListener("click", async () => {
    confirmButton.disabled = true;
    const activeControls = menuControls.filter(
      ({ checkbox, qtyInput }) => checkbox.checked && Math.max(0, Number(qtyInput.value) || 0) > 0,
    );
    if (activeControls.length === 0) {
      setStatus(t("판매할 메뉴의 수량을 1개 이상 입력해주세요."));
      confirmButton.disabled = false;
      return;
    }
    const shortages = ingredientShortages(activeControls.map(({ recipe, qtyInput }) => ({
      recipe, quantity: Math.max(0, Number(qtyInput.value) || 0),
    })), ownedByIngredient);
    if (shortages.length > 0) {
      setStatus(t("재료가 모자라요: {0}. 위 시장에서 사 주세요.", shortages.map(({ ingredientId, missing }) =>
        t("{0} {1}개", ingredientName(ingredientId), missing)).join(", ")));
      confirmButton.disabled = false;
      return;
    }
    for (const control of menuControls) {
      const edited = await composition.confirmMenuEntry({
        recipeId: control.recipeId,
        enabled: control.checkbox.checked,
        priceG: control.recipe.basePriceG,
        plannedQuantity: control.checkbox.checked
          ? Math.max(0, Number(control.qtyInput.value) || 0)
          : 0,
      });
      if (!edited.ok) {
        setStatus(boardResultMessage(edited, ""));
        confirmButton.disabled = false;
        return;
      }
    }
    const result = await composition.confirmMenuPlan();
    if (result.ok) {
      menuEdits.clear();
      menuStampPanels.add(bodyEl);
    }
    rerender(boardResultMessage(result, t("메뉴가 확정됐습니다. 이제 영업을 시작할 수 있습니다.")));
  });
  bodyEl.append(confirmButton);

  // --- Service 시작 ---
  section(t("영업"));
  const positiveConfirmedEntries = (snapshot.menu?.confirmedEntries ?? []).filter(
    (entry) => entry.enabled && entry.plannedQuantity > 0,
  );
  const serviceInProgress = ["SERVICE", "PAUSED"].includes(snapshot.runtimePhase);
  const menuPlanReady = planningPhase && !menuLocked &&
    typeof snapshot.menu?.activePlanId === "string" &&
    snapshot.menu?.planRevision > 0 &&
    positiveConfirmedEntries.length > 0 &&
    JSON.stringify(snapshot.menu?.draftEntries) === JSON.stringify(snapshot.menu?.confirmedEntries);
  const serviceGuide = el("p", {
    className: "panel-service-guide",
    textContent: serviceInProgress
      ? t("현재 영업이 진행 중입니다.")
      : menuPlanReady
      ? t("메뉴 {0}종의 준비가 끝났습니다.", positiveConfirmedEntries.length)
      : t("메뉴 수량을 입력하고 메뉴 확정을 완료하면 영업을 시작할 수 있습니다."),
  });
  const startButton = el("button", {
    type: "button",
    textContent: serviceInProgress ? t("영업 진행 중") : t("영업 시작"),
    disabled: !menuPlanReady,
  });
  startButton.dataset.boardAction = "service-start";
  if (stampMenu && menuPlanReady) {
    startButton.classList.add("is-ready-glow");
    startButton.style.setProperty("--stamp-index", String(stampIndex));
  }
  // ── r11 마지막 날 상환: 빚이 남은 채 14일차 영업을 시작하려 하면 "갚고 시작" 버튼을 먼저 내민다. ──
  const finalDebt = !serviceInProgress && menuPlanReady ? lastDayDebtPlan(snapshot) : null;
  let repayAndStart = null;
  let finalDebtGuide = null;
  if (finalDebt) {
    const repayG = Math.min(finalDebt.repayableG, economyView.controls.debtPrincipalPayment.enabled
      ? economyView.controls.debtPrincipalPayment.maximumG : 0);
    const shortG = finalDebt.debtG - repayG;
    finalDebtGuide = moneyEl("p", { className: "panel-service-guide last-day-guide is-final-call" },
      shortG <= 0
        ? t("빚 {0}G가 남았어요. 지금 갚지 않으면 오늘 얼마를 벌어도 승리할 수 없어요", finalDebt.debtG)
        : t("빚 {0}G 중 {1}G만 갚을 수 있어요. {2}G가 모자라 이번 판은 승리할 수 없지만, 갚은 만큼 명성 점수가 올라요",
          finalDebt.debtG, repayG, shortG));
    finalDebtGuide.dataset.tone = "warning";
    if (repayG > 0) {
      repayAndStart = moneyEl("button", { type: "button", className: "btn-primary final-repay-start" },
        t("빚 {0}G 갚고 영업 시작", repayG));
      repayAndStart.dataset.boardAction = "final-repay-start";
      repayAndStart.addEventListener("click", async () => {
        repayAndStart.disabled = true;
        startButton.disabled = true;
        const repaid = await composition.repayDebt({ amountG: repayG });
        if (!repaid.ok) {
          rerender(boardResultMessage(repaid, ""));
          return;
        }
        const started = await composition.startService();
        if (started.ok) {
          app.hub?.closePanel();
          app.hub?.render();
          return;
        }
        rerender(boardResultMessage(started, t("빚 {0}G를 갚았습니다.", repayG)));
      });
      startButton.textContent = t("갚지 않고 시작");
    }
  }
  // ── r11 마지막 날 상환 끝 ──
  startButton.addEventListener("click", async () => {
    startButton.disabled = true;
    const result = await composition.startService();
    if (result.ok) {
      app.hub?.closePanel();
      app.hub?.render();
      return;
    }
    setStatus(boardResultMessage(result, ""));
    startButton.disabled = false;
  });
  bodyEl.append(serviceGuide);
  if (!serviceInProgress && menuPlanReady) {
    const plannedServings = positiveConfirmedEntries.reduce(
      (total, entry) => total + entry.plannedQuantity,
      0,
    );
    const expectedGuestCount = app.serviceConfiguration?.defaultGuestCount ?? 6;
    const capacityGuide = el("p", {
      className: "panel-service-guide",
      textContent: plannedServings < expectedGuestCount
        ? t("오늘 예정 손님 {0}명 · 준비 {1}인분 · {2}명은 품절로 떠납니다", expectedGuestCount, plannedServings, expectedGuestCount - plannedServings)
        : t("오늘 예정 손님 {0}명 · 준비 {1}인분", expectedGuestCount, plannedServings),
    });
    if (plannedServings < expectedGuestCount) capacityGuide.dataset.tone = "warning";
    bodyEl.append(capacityGuide);
  }
  if (finalDebtGuide) bodyEl.append(finalDebtGuide); // r11 마지막 날 상환
  if (repayAndStart) bodyEl.append(repayAndStart);
  bodyEl.append(startButton);

}

/**
 * r11 마지막 날 상환: 14일차(마지막 날) 준비 단계에 빚이 남았으면 { debtG, fixedCostG, repayableG }.
 * repayableG는 오늘 고정비를 남기고 갚을 수 있는 돈(밸런스 시뮬레이터의 마지막 상환과 같은 계산).
 */
function lastDayDebtPlan(snapshot) {
  const debtG = snapshot.economy?.debtG ?? 0;
  if ((snapshot.campaign?.day ?? 0) < 14 || debtG <= 0 || snapshot.runtimePhase !== "PLANNING") return null;
  const fixedCostG = Number.isSafeInteger(snapshot.contracts?.fixedCostG) ? snapshot.contracts.fixedCostG : 0;
  const freeCashG = (snapshot.economy?.cashG ?? 0) - (snapshot.economy?.contractReserveG ?? 0) - fixedCostG;
  return { debtG, fixedCostG, repayableG: Math.max(0, Math.min(debtG, freeCashG)) };
}

/**
 * 시장 위 "보관고" 줄: 오늘 파는 재료와 가진 재료를 아이콘 + 남은 수(메뉴에 아직 안 잡힌 수)로 보여 준다.
 * 재료를 사면 아이콘이 이 칸으로 날아와 수가 올라간다.
 */
function stockStrip({ root, el, snapshot, ingredientName }) {
  const free = unreservedIngredientCounts(snapshot.inventory);
  const ids = [...new Set([
    ...(snapshot.market?.offers ?? []).map((offer) => offer.ingredientId),
    ...[...free.keys()].filter((ingredientId) => (free.get(ingredientId) ?? 0) > 0),
  ])];
  const strip = el("div", { className: "stock-strip" });
  strip.dataset.stockStrip = "market";
  strip.append(el("span", { className: "stock-strip-label", textContent: t("보관고") }));
  for (const ingredientId of ids) {
    const count = free.get(ingredientId) ?? 0;
    const chipEl = el("span", { className: `stock-chip${count === 0 ? " is-empty" : ""}`, title: ingredientName(ingredientId) });
    chipEl.dataset.stockIngredient = ingredientId;
    if (INGREDIENT_ICON_PATH[ingredientId]) chipEl.append(iconImage(root, INGREDIENT_ICON_PATH[ingredientId], { className: "stock-chip-icon" }));
    chipEl.append(el("b", { className: "stock-chip-count", textContent: String(count) }));
    strip.append(chipEl);
  }
  return strip;
}

/** 구매 연출: 산 수량만큼(최대 4개) 재료 아이콘이 보관고 칸으로 날아가고, 닿으면 수가 바뀌며 튄다. */
function flyPurchaseToStock({ root, bodyEl, ingredientId, quantity, from, before }) {
  const chipEl = [...bodyEl.querySelectorAll("[data-stock-ingredient]")]
    .find((candidate) => candidate.dataset.stockIngredient === ingredientId);
  if (!chipEl) return;
  const land = holdStockCount(chipEl, chipEl.querySelector(".stock-chip-count"), before);
  flyIcons({
    root,
    src: INGREDIENT_ICON_PATH[ingredientId],
    from,
    to: centerOf(chipEl.querySelector(".stock-chip-icon") ?? chipEl),
    count: quantity,
    size: 30,
    lift: 60,
    onLand: land,
  });
}

/** 보관고 패널: 가진 재료를 아이콘·수량으로, 메뉴에 잡힌(예약) 수와 남은 수를 나눠 보여 준다. */
function renderStoragePanel(app, bodyEl, root) {
  bodyEl.textContent = "";
  const snapshot = app.store.getSnapshot();
  const el = (tag, props = {}, children = []) => {
    const node = root.createElement(tag);
    Object.assign(node, props);
    for (const child of children) node.append(child);
    return node;
  };
  const ingredientName = (ingredientId) =>
    t(app.ingredientCatalog?.find((entry) => entry.ingredientId === ingredientId)?.displayName ?? ingredientId);
  const totals = new Map();
  const bestQuality = new Map();
  for (const lot of snapshot.inventory?.lots ?? []) {
    if (!(lot.quantity > 0)) continue;
    totals.set(lot.ingredientId, (totals.get(lot.ingredientId) ?? 0) + lot.quantity);
    bestQuality.set(lot.ingredientId, Math.max(bestQuality.get(lot.ingredientId) ?? 0, lot.quality ?? 0));
  }
  const free = unreservedIngredientCounts(snapshot.inventory);
  const units = [...totals.values()].reduce((sum, value) => sum + value, 0);
  bodyEl.append(el("h3", { className: "panel-section-title", textContent: t("보관 중인 재료") }));
  const guide = el("p", {
    className: "panel-service-guide",
    textContent: units === 0
      ? t("보관고가 비어 있어요. 준비 단계에 길드 게시판 시장에서 재료를 사면 여기로 들어와요.")
      : t("재료 {0}개 · 메뉴에 잡아 둔 재료는 조리할 때 꺼내 써요.", units),
  });
  if (units > 0 && units <= LOW_STOCK_UNITS) {
    guide.dataset.tone = "warning";
    guide.textContent = t("재료가 거의 떨어졌어요 ({0}개). 준비 단계에 길드 게시판 시장에서 사 두세요.", units);
  }
  bodyEl.append(guide);
  const grid = el("ul", { className: "storage-stock" });
  grid.dataset.storageStock = "true";
  for (const [ingredientId, total] of totals) {
    const left = free.get(ingredientId) ?? 0;
    const reserved = Math.max(0, total - left);
    const grade = qualityGradeInfo(bestQuality.get(ingredientId) ?? 0);
    const gradeBadge = el("b", { className: "quality-grade", textContent: t(grade.label) });
    gradeBadge.style.color = grade.color;
    const card = el("li", { className: "storage-stock-card" }, [
      iconImage(root, INGREDIENT_ICON_PATH[ingredientId] ?? "", { className: "storage-stock-icon" }),
      el("div", { className: "storage-stock-text" }, [
        el("strong", { textContent: ingredientName(ingredientId) }),
        el("span", { textContent: reserved > 0 ? t("메뉴 예약 {0} · 남음 {1}", reserved, left) : t("남음 {0}", left) }),
        gradeBadge,
      ]),
      el("b", { className: "storage-stock-count", textContent: `x${total}` }),
    ]);
    card.dataset.stockIngredient = ingredientId;
    grid.append(card);
  }
  bodyEl.append(grid);
  const carried = snapshot.service?.carriedDishId
    ? snapshot.inventory?.completedDishes?.find((dish) => dish.dishId === snapshot.service.carriedDishId) ?? null
    : null;
  const carriedLine = el("p", {
    className: "panel-service-guide storage-carried",
    textContent: carried ? t("들고 있는 요리: {0}", recipeName(app, carried.recipeId)) : t("들고 있는 요리: 없음"),
  });
  carriedLine.dataset.storageCarried = carried ? carried.recipeId : "none";
  bodyEl.append(carriedLine);
}

/** stove panel: ACTIVE order가 있으면 그 slot을, 없으면 첫 AVAILABLE slot을 조리한다. */
function stoveActions(app) {
  const composition = createRuntimeComposition(app);
  return [
    {
      label: t("조리 시작"),
      onClick: () => {
        const snapshot = app.store.getSnapshot();
        const activeOrder = snapshot.service.orders.find(
          (order) => order.state === ACTIVE_ORDER_STATE.ACTIVE,
        );
        const slot = activeOrder
          ? snapshot.saleSlots.slots.find((candidate) => candidate.saleSlotId === activeOrder.saleSlotId)
          : snapshot.saleSlots.slots.find((candidate) => candidate.state === SALE_SLOT_STATE.AVAILABLE);
        if (!slot) return Promise.resolve({ ok: false, code: "NO_COOKABLE_SLOT" });
        return composition.startCook({
          recipeId: slot.recipeId,
          saleSlotId: slot.saleSlotId,
          sourceOrderId: activeOrder ? activeOrder.orderId : null,
          trigger: COOK_TRIGGER.PLAYER,
        });
      },
    },
    {
      label: t("조리 완료"),
      onClick: () => {
        const timingCook = app.store.getSnapshot().service.timingCook;
        if (!timingCook) return Promise.resolve({ ok: false, code: "NO_RUNNING_COOK" });
        return composition.completeCook({ inputAtMs: timingCook.targetAtMs });
      },
    },
  ];
}

/** counter panel: 첫 ACTIVE order에 carried dish를 서빙한다. */
function counterActions(app) {
  const composition = createRuntimeComposition(app);
  return [
    {
      label: t("서빙"),
      onClick: () => {
        const activeOrder = app.store.getSnapshot().service.orders.find(
          (order) => order.state === ACTIVE_ORDER_STATE.ACTIVE,
        );
        if (!activeOrder) return Promise.resolve({ ok: false, code: "NO_ACTIVE_ORDER" });
        return composition.serveOrder({ targetOrderId: activeOrder.orderId });
      },
    },
  ];
}

function renderServiceStatus(root, bodyEl) {
  const status = root.createElement("p");
  status.className = "panel-action-result";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  bodyEl.append(status);
  return (message) => { status.textContent = message; };
}

function recipeName(app, recipeId) {
  return t(app.recipeCatalog?.find((recipe) => recipe.recipeId === recipeId)?.displayName ?? recipeId);
}

function cookStartFailureMessage(code) {
  const messageByCode = {
    CARRIED_DISH_ALREADY_EXISTS: t("완성된 요리를 들고 있습니다. 카운터에서 먼저 서빙하세요."),
    COOK_ALREADY_RUNNING: t("이미 조리 중인 요리가 있습니다."),
    SALE_SLOT_NOT_COOKABLE: t("이 주문은 더 이상 조리할 수 없습니다. 손님에게 다시 주문을 받으세요."),
    SOURCE_ORDER_NOT_ACTIVE: t("손님 주문이 만료되었습니다. 다시 주문을 받아야 합니다."),
    SOURCE_ORDER_LINK_MISMATCH: t("주문 정보가 갱신되었습니다. 화로를 닫았다가 다시 여세요."),
    INSUFFICIENT_RESERVED_INGREDIENTS: t("예약 재료가 부족합니다. 영업을 마친 뒤 메뉴를 다시 확정하세요."),
  };
  return messageByCode[code] ?? t("조리를 시작하지 못했습니다. ({0})", code ?? "UNKNOWN");
}

// Players saw raw guest ids like "0000000000" here; name the guest the way the order list does.
function guestLabel(app, guestId) {
  const snapshot = app.store.getSnapshot();
  const plan = (snapshot.service?.plans ?? []).find((candidate) => candidate.guestId === guestId);
  const name = (app.guestCatalog ?? []).find((guest) => guest.guestArchetypeId === plan?.archetypeId)?.displayName;
  return guestTicketName(plan, name ? t(name) : t("손님"));
}

/**
 * 조리 타이밍 막대의 구간(0~1 비율). 막대 전체는 조리 시작부터 저절로 타 버리는 시각까지다.
 * 판정은 domain judgeTimingCook과 같은 기준(목표 시각 ± successWindowMs / normalWindowMs)으로 그린다.
 * 표시 전용이다.
 */
export function cookTimingZones(timingCook) {
  const span = Math.max(1, timingCook.failureAtMs - timingCook.startedAtMs);
  const at = (ms) => Math.max(0, Math.min(1, (ms - timingCook.startedAtMs) / span));
  return {
    normalStart: at(timingCook.targetAtMs - timingCook.normalWindowMs),
    successStart: at(timingCook.targetAtMs - timingCook.successWindowMs),
    target: at(timingCook.targetAtMs),
    successEnd: at(timingCook.targetAtMs + timingCook.successWindowMs),
    normalEnd: at(timingCook.targetAtMs + timingCook.normalWindowMs),
  };
}

/** 지금 꺼내면 어떤 판정이 나올지(막대 바늘 색·버튼 강조용). raw: 덜 익음, normal, perfect, burnt. */
export function cookTimingPhase(timingCook, nowMs) {
  const error = nowMs - timingCook.targetAtMs;
  if (Math.abs(error) <= timingCook.successWindowMs) return "perfect";
  if (Math.abs(error) <= timingCook.normalWindowMs) return "normal";
  return error < 0 ? "raw" : "burnt";
}

const COOK_RESULT_COPY = Object.freeze({
  [COOK_JUDGMENT.SUCCESS]: { tone: "perfect", title: t("완벽해요!") },
  [COOK_JUDGMENT.NORMAL]: { tone: "normal", title: t("잘 익었어요") },
  [COOK_JUDGMENT.FAILURE]: { tone: "burnt", title: t("타 버렸어요") },
});
// 보관고 재료가 이만큼(개) 이하이면 월드의 보관고 위에 부족 표시를 띄운다(표시 전용 기준).
export const LOW_STOCK_UNITS = 3;

/** r11-craft: 영업 중이면 아직 손님에게 팔 수 있는(주문이 안 붙은) 접시 수, 영업 중이 아니면 null. 표시 전용. */
export function servicePlatesLeft(snapshot) {
  if (snapshot?.runtimePhase !== "SERVICE" && snapshot?.runtimePhase !== "PAUSED") return null;
  const slots = snapshot?.saleSlots?.slots ?? [];
  if (slots.length === 0) return null;
  return slots.filter((slot) => slot.state === SALE_SLOT_STATE.AVAILABLE).length;
}
const shownCookResults = new WeakMap();
const shownCookPots = new WeakMap();
const PLAY_ONCE_MS = 900;

/**
 * 패널은 조리를 시작·완료한 직후 주문 목록이 바뀌어 한 번 더 그려진다. 다시 그려도 연출이 처음부터
 * 다시 돌지 않게, 처음 보여 준 시각부터 흐른 만큼 CSS 애니메이션을 앞당기고(--fx-elapsed) 다 끝났으면 멈춰 둔다.
 */
function playOnce(memory, bodyEl, key, node, root) {
  const now = root.defaultView?.performance?.now?.() ?? Date.now();
  const seen = memory.get(bodyEl);
  if (seen?.key === key) {
    const elapsed = now - seen.at;
    if (elapsed >= PLAY_ONCE_MS) node.classList.add("is-settled");
    else node.style.setProperty("--fx-elapsed", `${Math.round(elapsed)}ms`);
    return;
  }
  memory.set(bodyEl, { key, at: now });
}
// 저절로 타 버린 결과는 이만큼(시뮬레이션 ms) 지나면 더 보여 주지 않는다.
const COOK_RESULT_SHOW_MS = 6_000;

function recipeDefinition(app, recipeId) {
  return app.recipeCatalog?.find((recipe) => recipe.recipeId === recipeId) ?? null;
}

/** 요리에 들어가는 재료 아이콘 [{ingredientId, src}] — 재료 수량만큼(최대 5개). */
function potIngredients(app, recipeId) {
  const icons = [];
  for (const requirement of recipeDefinition(app, recipeId)?.ingredientRequirements ?? []) {
    for (let index = 0; index < requirement.quantity && icons.length < 5; index += 1) {
      const src = INGREDIENT_ICON_PATH[requirement.ingredientId];
      if (src) icons.push({ ingredientId: requirement.ingredientId, src });
    }
  }
  return icons;
}

/**
 * 냄비 장면: 재료가 하나씩 냄비로 떨어지고(CSS, 짧게) 김이 오른다. 오른쪽에는 만들 요리.
 * 그림 파일을 새로 쓰지 않고 기존 재료·요리 아이콘과 CSS로만 그린다.
 */
function renderCookPot(app, root, recipeId) {
  const scene = root.createElement("div");
  scene.className = "cook-pot-scene";
  scene.setAttribute("aria-hidden", "true");
  const pot = root.createElement("div");
  pot.className = "cook-pot";
  const drops = root.createElement("div");
  drops.className = "cook-pot-drops";
  // 왼쪽: 들어갈 재료. 하나씩 냄비로 떨어지면 왼쪽 아이콘은 흐려진다(들어갔다는 표시).
  const inputs = root.createElement("div");
  inputs.className = "cook-pot-inputs";
  potIngredients(app, recipeId).forEach((ingredient, index, list) => {
    const img = iconImage(root, ingredient.src, { className: "cook-pot-ingredient" });
    img.style.setProperty("--i", String(index));
    img.style.setProperty("--x", `${Math.round((index - (list.length - 1) / 2) * 15)}px`);
    drops.append(img);
    const input = iconImage(root, ingredient.src, { className: "cook-pot-input" });
    input.style.setProperty("--i", String(index));
    inputs.append(input);
  });
  const plus = root.createElement("span");
  plus.className = "cook-pot-arrow";
  plus.textContent = "→";
  scene.append(inputs, plus);
  const steam = root.createElement("div");
  steam.className = "cook-pot-steam";
  for (let index = 0; index < 3; index += 1) steam.append(root.createElement("span"));
  const body = root.createElement("div");
  body.className = "cook-pot-body";
  const flame = root.createElement("div");
  flame.className = "cook-pot-flame";
  pot.append(drops, steam, body, flame);
  scene.append(pot);
  const dishSrc = RECIPE_TEXTURE_PATH[recipeId];
  if (dishSrc) {
    const arrow = root.createElement("span");
    arrow.className = "cook-pot-arrow";
    arrow.textContent = "→";
    scene.append(arrow, iconImage(root, dishSrc, { className: "cook-pot-dish" }));
  }
  return scene;
}

/** 막대: 덜 익음 · 좋음 · 완벽 · 좋음 · 탐 구간과 움직이는 바늘. */
function renderCookTrack(root, timingCook) {
  const zones = cookTimingZones(timingCook);
  const track = root.createElement("div");
  track.className = "cook-timing-track";
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", t("조리 진행도"));
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(timingCook.failureAtMs - timingCook.startedAtMs));
  const band = (className, from, to) => {
    const node = root.createElement("span");
    node.className = `cook-zone ${className}`;
    node.style.left = `${(from * 100).toFixed(2)}%`;
    node.style.width = `${(Math.max(0, to - from) * 100).toFixed(2)}%`;
    track.append(node);
    return node;
  };
  band("cook-zone--normal", zones.normalStart, zones.normalEnd);
  band("cook-zone--perfect", zones.successStart, zones.successEnd);
  band("cook-zone--burnt", zones.normalEnd, 1);
  const fill = root.createElement("span");
  fill.className = "cook-timing-fill";
  const needle = root.createElement("span");
  needle.className = "cook-timing-needle";
  track.append(fill, needle);
  const labels = root.createElement("div");
  labels.className = "cook-timing-labels";
  labels.setAttribute("aria-hidden", "true");
  const label = (text, at, className) => {
    const node = root.createElement("span");
    node.className = className;
    node.textContent = text;
    node.style.left = `${(at * 100).toFixed(2)}%`;
    labels.append(node);
  };
  label(t("완벽"), zones.target, "cook-label cook-label--perfect");
  label(t("탐"), (zones.normalEnd + 1) / 2, "cook-label cook-label--burnt");
  return { track, labels, fill, needle };
}

/** 조리가 끝난 순간: 판정 글자와 요리(탔으면 그을린 요리와 연기)가 톡 튀어나온다. */
function renderCookResult(app, root, timingCook) {
  const copy = COOK_RESULT_COPY[timingCook.judgment];
  if (!copy) return null;
  const card = root.createElement("div");
  card.className = `cook-result cook-result--${copy.tone}`;
  card.dataset.judgment = timingCook.judgment;
  const dishSrc = RECIPE_TEXTURE_PATH[timingCook.recipeId];
  const art = root.createElement("div");
  art.className = "cook-result-art";
  art.setAttribute("aria-hidden", "true");
  if (dishSrc) art.append(iconImage(root, dishSrc, { className: "cook-result-dish" }));
  if (copy.tone === "burnt") {
    for (let index = 0; index < 3; index += 1) art.append(root.createElement("span"));
  } else if (copy.tone === "perfect") {
    art.append(iconImage(root, REPUTATION_ICON_PATH, { className: "cook-result-star" }));
  }
  const text = root.createElement("div");
  text.className = "cook-result-text";
  const title = root.createElement("strong");
  title.textContent = copy.title;
  const detail = root.createElement("small");
  detail.textContent = copy.tone === "burnt"
    ? t("{0} · 재료는 버려졌어요", recipeName(app, timingCook.recipeId))
    : t("{0} · 품질 {1}", recipeName(app, timingCook.recipeId), timingCook.outputQuality ?? timingCook.quality);
  text.append(title, detail);
  card.append(art, text);
  return card;
}

function renderStovePanel(app, bodyEl, root) {
  bodyEl.textContent = "";
  const composition = createRuntimeComposition(app);
  const setStatus = renderServiceStatus(root, bodyEl);
  const snapshot = app.store.getSnapshot();
  const timingCook = snapshot.service.timingCook;
  const running = timingCook?.state === TIMING_COOK_STATE.RUNNING_ESCROW;
  const heading = root.createElement("h3");
  heading.className = "panel-section-title";
  heading.textContent = running ? t("조리 타이밍") : t("대기 주문");
  bodyEl.append(heading);

  if (running) {
    const summary = root.createElement("p");
    summary.className = "panel-service-guide";
    summary.textContent = t("{0} 조리 중", recipeName(app, timingCook.recipeId));
    const { track, labels, fill, needle } = renderCookTrack(root, timingCook);
    const hint = root.createElement("p");
    hint.className = "panel-service-guide cook-timing-hint";
    const complete = root.createElement("button");
    complete.type = "button";
    complete.dataset.serviceAction = "cook-complete";
    complete.className = "cook-complete-button";
    complete.textContent = t("지금 꺼내기");
    const span = timingCook.failureAtMs - timingCook.startedAtMs;
    const updateProgress = () => {
      if (!track.isConnected) return;
      const now = app.scheduler?.simulationTimeMs ?? timingCook.startedAtMs;
      const elapsed = Math.max(0, Math.min(span, now - timingCook.startedAtMs));
      const ratio = span > 0 ? elapsed / span : 0;
      fill.style.width = `${(ratio * 100).toFixed(2)}%`;
      needle.style.left = `${(ratio * 100).toFixed(2)}%`;
      track.setAttribute("aria-valuenow", String(Math.round(elapsed)));
      const phase = cookTimingPhase(timingCook, now);
      if (track.dataset.phase !== phase) {
        track.dataset.phase = phase;
        complete.dataset.phase = phase;
      }
      const remaining = timingCook.targetAtMs - now;
      hint.textContent = remaining > 0
        ? t("최적 타이밍까지 {0}초", (remaining / 1000).toFixed(1))
        : t("최적 타이밍에서 {0}초 경과", (Math.abs(remaining) / 1000).toFixed(1));
      root.defaultView.requestAnimationFrame(updateProgress);
    };
    complete.addEventListener("click", async () => {
      complete.disabled = true;
      const inputAtMs = app.scheduler?.simulationTimeMs ?? timingCook.startedAtMs;
      const result = await composition.completeCook({ inputAtMs });
      if (result.ok) renderStovePanel(app, bodyEl, root);
      else {
        setStatus(t("조리를 완료하지 못했습니다. ({0})", result.code ?? "UNKNOWN"));
        complete.disabled = false;
      }
    });
    const pot = renderCookPot(app, root, timingCook.recipeId);
    // 조리를 시작하면 패널이 곧 한 번 더 그려진다. 재료가 떨어지는 연출은 처음 한 번만.
    playOnce(shownCookPots, bodyEl, timingCook.cookId, pot, root);
    bodyEl.append(summary, pot, track, labels, hint, complete);
    updateProgress();
    return;
  }

  // 방금 끝난 조리: 들고 있는 요리이거나, 막 타 버린 요리면 결과를 보여 준다.
  if (timingCook && (timingCook.state === TIMING_COOK_STATE.COMPLETED_DISH || timingCook.state === TIMING_COOK_STATE.FAILED_WASTE)) {
    const now = app.scheduler?.simulationTimeMs ?? 0;
    const holding = timingCook.resultDishId && timingCook.resultDishId === snapshot.service.carriedDishId;
    const fresh = Number.isFinite(timingCook.completedAtMs) && now - timingCook.completedAtMs <= COOK_RESULT_SHOW_MS;
    const card = holding || (timingCook.state === TIMING_COOK_STATE.FAILED_WASTE && fresh)
      ? renderCookResult(app, root, timingCook)
      : null;
    if (card) {
      // 패널이 곧바로 한 번 더 그려져도(주문 목록 갱신) 튀어나오는 연출은 한 번만.
      playOnce(shownCookResults, bodyEl, timingCook.cookId, card, root);
      const resultHeading = root.createElement("h3");
      resultHeading.className = "panel-section-title";
      resultHeading.textContent = t("조리 결과");
      // 결과가 맨 위, 그다음 안내(들고 가서 서빙하세요)와 대기 주문.
      bodyEl.prepend(resultHeading, card);
      // 요리를 들고 있으면 대기 주문 목록은 그리지 않으니 제목도 뺀다.
      if (snapshot.service.carriedDishId) heading.remove();
    }
  }

  if (snapshot.service.carriedDishId) {
    setStatus(t("완성된 요리를 들고 있습니다. 카운터에서 손님을 선택해 서빙하세요."));
    return;
  }

  const activeOrders = snapshot.service.orders.filter((order) => order.state === ACTIVE_ORDER_STATE.ACTIVE);
  const list = root.createElement("ul");
  list.className = "panel-list service-order-list";
  for (const order of activeOrders) {
    const button = root.createElement("button");
    button.type = "button";
    button.dataset.serviceAction = "cook-start";
    button.dataset.orderId = order.orderId;
    button.textContent = t("조리 시작");
    button.addEventListener("click", async () => {
      button.disabled = true;
      const result = await composition.startCook({
        recipeId: order.recipeId,
        saleSlotId: order.saleSlotId,
        sourceOrderId: order.orderId,
        trigger: COOK_TRIGGER.PLAYER,
      });
      if (result.ok) renderStovePanel(app, bodyEl, root);
      else {
        setStatus(cookStartFailureMessage(result.code));
        button.disabled = false;
      }
    });
    const line = root.createElement("li");
    line.className = "cook-order-row";
    const dishSrc = RECIPE_TEXTURE_PATH[order.recipeId];
    if (dishSrc) line.append(iconImage(root, dishSrc, { className: "cook-order-dish" }));
    const label = root.createElement("span");
    label.textContent = t("{0} · {1}", recipeName(app, order.recipeId), guestLabel(app, order.guestId));
    // 이 요리에 들어갈 재료(조리를 시작하면 냄비로 들어간다).
    const ingredients = root.createElement("span");
    ingredients.className = "cook-order-ingredients";
    ingredients.setAttribute("aria-hidden", "true");
    for (const ingredient of potIngredients(app, order.recipeId)) {
      ingredients.append(iconImage(root, ingredient.src, { className: "cook-order-ingredient" }));
    }
    line.append(label, ingredients);
    // r11-craft: 이 요리를 더 팔 접시가 없으면(이 주문이 마지막) 재고 경고 딱지를 붙인다.
    const moreOfDish = (snapshot.saleSlots?.slots ?? [])
      .some((slot) => slot.recipeId === order.recipeId && slot.state === SALE_SLOT_STATE.AVAILABLE);
    if (!moreOfDish) {
      const last = root.createElement("span");
      last.className = "cook-order-last";
      last.textContent = t("마지막 접시");
      last.title = t("이 요리는 이번이 마지막이에요. 재료가 더 잡혀 있지 않아요.");
      line.append(last);
    }
    line.append(button);
    list.append(line);
  }
  if (activeOrders.length === 0) {
    const empty = root.createElement("li");
    empty.textContent = t("아직 주문이 없습니다. 손님은 자리에 앉으면 바로 주문해요.");
    list.append(empty);
  }
  bodyEl.append(list);
}

function renderCounterPanel(app, bodyEl, root) {
  bodyEl.textContent = "";
  const composition = createRuntimeComposition(app);
  const setStatus = renderServiceStatus(root, bodyEl);
  const snapshot = app.store.getSnapshot();
  const dish = snapshot.inventory.completedDishes.find(
    (candidate) => candidate.dishId === snapshot.service.carriedDishId,
  );
  const heading = root.createElement("h3");
  heading.className = "panel-section-title";
  heading.textContent = t("서빙할 손님");
  bodyEl.append(heading);
  if (!dish) {
    setStatus(t("들고 있는 완성 요리가 없습니다. 화로에서 먼저 조리하세요."));
    return;
  }
  const dishSummary = root.createElement("p");
  dishSummary.className = "panel-service-guide";
  dishSummary.textContent = t("현재 요리: {0}", recipeName(app, dish.recipeId));
  bodyEl.append(dishSummary);
  const orders = snapshot.service.orders.filter((order) => order.state === ACTIVE_ORDER_STATE.ACTIVE);
  const list = root.createElement("ul");
  list.className = "panel-list service-order-list";
  for (const order of orders) {
    const button = root.createElement("button");
    button.type = "button";
    button.dataset.serviceAction = "serve-order";
    button.dataset.orderId = order.orderId;
    button.textContent = order.recipeId === dish.recipeId ? t("서빙") : t("다른 요리 서빙");
    button.addEventListener("click", async () => {
      button.disabled = true;
      const result = await composition.serveOrder({ targetOrderId: order.orderId });
      if (result.ok) renderCounterPanel(app, bodyEl, root);
      else {
        setStatus(t("서빙하지 못했습니다. ({0})", result.code ?? "UNKNOWN"));
        button.disabled = false;
      }
    });
    const line = root.createElement("li");
    const label = root.createElement("span");
    label.textContent = t("{0} · {1}", recipeName(app, order.recipeId), guestLabel(app, order.guestId));
    line.append(label, button);
    list.append(line);
  }
  bodyEl.append(list);
}

const PANEL_ACTION_BUILDERS = Object.freeze({
  stove: stoveActions,
  counter: counterActions,
});

/**
 * Browser adapter retained under its prototype name for compatibility. Player movement, static
 * zone opens, and dynamic action commands all pass through production World/Input routers.
 */
const menuEditsByPanel = new WeakMap();
// 메뉴 확정 직후 한 번 다시 그릴 때 도장 연출을 붙일 패널.
const menuStampPanels = new WeakSet();

// 패널 본문마다 그날의 미확정 메뉴 입력을 보관한다. 날이 바뀌면 새로 시작한다.
function menuEditsFor(panelEl, day) {
  const held = menuEditsByPanel.get(panelEl);
  if (held && held.day === day) return held.edits;
  const edits = new Map();
  menuEditsByPanel.set(panelEl, { day, edits });
  return edits;
}

// 확정하면 그만큼 재료가 예약돼서 "지금 재료로 0인분"이 된다. 사라진 게 아니라 잡아 둔 것이라고 보여 준다.
export function stockLabel(confirmedServings, freeServings) {
  if (confirmedServings > 0) return t("확정 {0}인분 · 남은 재료로 {1}인분 더", confirmedServings, freeServings);
  return t("지금 재료로 {0}인분", freeServings);
}

export function unreservedIngredientCounts(inventory) {
  const counts = new Map();
  const reserved = new Map();
  for (const reservation of inventory?.reservations ?? []) {
    reserved.set(reservation.lotId, (reserved.get(reservation.lotId) ?? 0) + reservation.quantity);
  }
  for (const lot of inventory?.lots ?? []) {
    const free = lot.quantity - (reserved.get(lot.lotId) ?? 0);
    counts.set(lot.ingredientId, (counts.get(lot.ingredientId) ?? 0) + Math.max(0, free));
  }
  return counts;
}

export function servingsFromStock(recipe, ownedByIngredient) {
  const requirements = recipe?.ingredientRequirements ?? [];
  if (requirements.length === 0) return 0;
  return Math.min(...requirements.map((requirement) =>
    Math.floor((ownedByIngredient.get(requirement.ingredientId) ?? 0) / requirement.quantity)));
}

/** 여러 요리를 함께 계획할 때 같은 재료를 나눠 쓰므로 합쳐서 모자란 양을 센다. */
export function ingredientShortages(plans, ownedByIngredient) {
  const needed = new Map();
  for (const { recipe, quantity } of plans) {
    for (const requirement of recipe?.ingredientRequirements ?? []) {
      needed.set(requirement.ingredientId, (needed.get(requirement.ingredientId) ?? 0) + requirement.quantity * quantity);
    }
  }
  return [...needed].map(([ingredientId, amount]) => ({
    ingredientId, missing: amount - (ownedByIngredient.get(ingredientId) ?? 0),
  })).filter(({ missing }) => missing > 0);
}

export class PrototypeHubAdapter {
  /** orderId → 주문을 처음 본 순간의 인내심(ms). 인내심 막대의 100% 기준. */
  #orderPatienceTotals = new Map();
  #chatterLocale = null;
  #chatterByGuestId = new Map();
  /**
   * QA 전용(store-showcase의 serve 장면): 실제 판매 없이 판매 연출만 틀 때, 이 손님들을 이미 요리를
   * 받은 모습(주문 말풍선 없음, 만족 반응)으로 그린다. 그리는 방식만 바꾸고 게임 상태는 그대로다.
   */
  presentationServedGuestIds = new Set();

  /** QA·스토어 장면이 하루의 빛(0 아침 ~ 1 밤)을 고정할 때만 쓰는 표시 전용 값. null이면 영업 시계를 따른다. */
  presentationDaylight = null;

  constructor({
    scene,
    panelOverlay,
    panelTitle,
    panelBody,
    panelCloseButton,
    mapDefinition = PROTOTYPE_RUNTIME_MAP_DEFINITION,
    inputTarget = window,
    onInteractionCommand = () => undefined,
    getApp = () => null,
    externalFrameDriver = false,
  }) {
    if (typeof onInteractionCommand !== "function") {
      throw new TypeError("onInteractionCommand는 함수여야 합니다.");
    }
    this.getApp = getApp;
    this.scene = scene;
    this.inputTarget = inputTarget;
    this.root = panelOverlay.ownerDocument;
    this.onInteractionCommand = onInteractionCommand;
    this.externalFrameDriver = Boolean(externalFrameDriver);
    this.inputRouter = null;
    this.interactionRouter = null;
    this.panelManager = new PanelManager({
      root: this.root,
      overlay: panelOverlay,
      title: panelTitle,
      body: panelBody,
      closeButton: panelCloseButton,
      canvas: scene.canvas,
      onContextChange: () => {
        this.clearMovementInput();
        this.inputRouter?.syncContext();
      },
    });
    this.canvasRectAdapter = new CanvasRectAdapter(scene.canvas);
    this.inputTransform = new InputTransform({
      rectAdapter: this.canvasRectAdapter,
      cameraProvider: () => this.getCameraTransform(),
      viewport: CANVAS_LOGICAL_SIZE,
      viewportProvider: () => this.getViewportSize(),
    });

    this.growthPreview = null;
    this.growthPreviewQuiet = false;
    this.animationFrame = 0;
    this.animationTimer = 0;
    this.movementAccumulatorMs = 0;
    this.running = false;
    this.inputActive = false;
    this.lastFrameTime = null;
    this.animationFrameRequest = null;
    this.controller = null;
    this.mapDefinition = null;
    this.zonePresentations = [];
    this.guestOrderTargets = Object.freeze([]);
    this.interactionCommands = [];
    this.lastPointerWorld = null;
    this.lastInputTransformCode = null;
    this.destroyed = false;

    this.gameLoop = this.gameLoop.bind(this);
    this.setMapDefinition(mapDefinition);
    this.interactionRouter = new WorldInteractionRouter({
      mapDefinition: this.mapDefinition,
      dynamicTargetProvider: () => this.guestOrderTargets,
      onStaticOpen: (request) => this.#openStaticRequest(request),
      onDynamicCommand: (command) => this.#publishInteractionCommand(command),
    });
    this.inputRouter = new InputRouter({
      root: this.root,
      inputTarget: this.inputTarget,
      canvas: this.scene.canvas,
      inputTransform: this.inputTransform,
      modalOpenProvider: () => this.root.documentElement.dataset.modalOpen === "open",
      panelOpenProvider: () => this.panelManager.isOpen,
      canvasActiveProvider: () => this.inputActive,
      onMovement: (logical) => this.controller.setDirectionHeld(logical.direction, logical.held),
      onAction: (logical) => {
        const route = this.routeInteractionAction({
          inputSource: logical.source,
          inputWorldPoint: logical.worldPoint,
        });
        // Stations open when you walk in. After closing one, players press the action key
        // where they stand and expect it to open again, instead of stepping out and back.
        if (route?.route === WORLD_INTERACTION_ROUTE.NO_INTERACTION && logical.worldPoint == null) {
          this.reopenStationUnderPlayer();
        }
        return route;
      },
      onPointerWorld: (logical) => this.#publishPointerWorld(logical),
      onTransformError: (failure) => this.#publishInputTransformError(failure),
      onClearMovement: () => this.clearMovementInput(),
    });
  }

  get panelOpen() {
    return this.panelManager.isOpen;
  }

  activate() {
    this.inputActive = true;
    this.inputRouter?.syncContext();
  }

  deactivate() {
    this.inputActive = false;
    this.inputRouter?.syncContext();
  }

  start() {
    this.activate();
    if (this.running) return;
    this.running = true;
    this.lastFrameTime = null;
    if (this.externalFrameDriver) return;
    this.animationFrameRequest = this.inputTarget.requestAnimationFrame(this.gameLoop);
  }

  stop({ deactivate = false } = {}) {
    if (this.animationFrameRequest !== null) {
      this.inputTarget.cancelAnimationFrame(this.animationFrameRequest);
    }
    this.animationFrameRequest = null;
    this.running = false;
    this.lastFrameTime = null;
    if (deactivate) this.deactivate();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop({ deactivate: true });
    this.inputRouter?.destroy();
    this.panelManager?.destroy();
    this.scene?.destroy?.();
  }

  setMapDefinition(mapDefinition) {
    if (!mapDefinition || typeof mapDefinition !== "object") throw new TypeError("runtime Map definition이 필요합니다.");
    this.panelManager.close({ returnFocus: false });
    this.mapDefinition = mapDefinition;
    this.controller = new PlayerController({
      mapDefinition,
      movementStepMilliPx: PLAYER_MOVEMENT_STEP_MILLI_PX,
    });
    this.zonePresentations = Object.freeze((mapDefinition.zones ?? []).map(presentationForZone));
    this.guestOrderTargets = Object.freeze([]);
    this.interactionCommands = [];
    this.interactionRouter?.setMapDefinition(mapDefinition);
    this.growthPreview = null;
    this.growthPreviewQuiet = false;
    this.animationFrame = 0;
    this.animationTimer = 0;
    this.movementAccumulatorMs = 0;
    this.lastPointerWorld = null;
    this.lastInputTransformCode = null;
    this.scene.setMapDefinition?.(mapDefinition);
    this.render();
    return this.getWorldSnapshot();
  }

  usePrototypeRegressionMap() {
    return this.setMapDefinition(PROTOTYPE_RUNTIME_MAP_DEFINITION);
  }

  gameLoop(time) {
    if (!this.running || this.externalFrameDriver) return;
    const deltaMs = this.lastFrameTime === null ? 0 : time - this.lastFrameTime;
    this.lastFrameTime = time;
    this.step(deltaMs);
    this.animationFrameRequest = this.inputTarget.requestAnimationFrame(this.gameLoop);
  }

  clearMovementInput() {
    this.controller?.clearHeldMovement();
  }

  step(deltaMs = 0) {
    const movementAllowed = !this.panelManager.isOpen &&
      this.root.documentElement.dataset.modalOpen !== "open" &&
      this.getApp()?.store?.runtimePhase !== RUNTIME_PHASE.PAUSED;
    // RAF 호출 빈도(주사율/헤드리스)와 무관하게 이동 속도를 고정하는 60Hz accumulator.
    // PlayerController.step()은 여전히 호출 1회당 고정 delta만 적용하는 결정론적 계약을 유지한다.
    this.movementAccumulatorMs = Math.min(
      (this.movementAccumulatorMs ?? 0) + Math.max(0, deltaMs),
      MOVEMENT_STEP_MS * MAX_MOVEMENT_CATCH_UP_STEPS,
    );
    while (this.movementAccumulatorMs >= MOVEMENT_STEP_MS) {
      this.movementAccumulatorMs -= MOVEMENT_STEP_MS;
      const result = this.controller.step({ movementAllowed });
      this.#processZoneTransitions(result.zoneTransitions);
    }
    this.updateAnimation(deltaMs);
    this.render();
    return this.getWorldSnapshot();
  }

  updateAnimation(deltaMs) {
    // player_walk_v2.png는 idle 프레임이 따로 없는 4열 sheet라(guest sheet와 같은 규약) 정지
    // 시 frame 0을 재사용하고, 이동 중에는 0~3을 순환한다.
    if (!this.controller.snapshot().player.moving) {
      this.animationFrame = 0;
      this.animationTimer = 0;
      return;
    }
    this.animationTimer += Math.max(0, deltaMs);
    if (this.animationTimer >= 120) {
      const elapsedFrames = Math.floor(this.animationTimer / 120);
      this.animationTimer %= 120;
      this.animationFrame = (this.animationFrame + elapsedFrames) % 4;
    }
  }

  openPanel(zone) {
    this.clearMovementInput();
    const app = this.getApp();
    if (app && zone.semantic === "board") {
      return this.panelManager.open({
        zoneId: zone.zoneId,
        semantic: zone.semantic,
        label: zone.label,
        renderContent: (bodyEl, root) => renderBoardPanel(app, bodyEl, root),
      });
    }
    if (app && zone.semantic === "stove") {
      return this.panelManager.open({
        zoneId: zone.zoneId,
        semantic: zone.semantic,
        label: zone.label,
        renderContent: (bodyEl, root) => renderStovePanel(app, bodyEl, root),
        anchor: () => this.stationPanelAnchor(zone),
      });
    }
    if (app && zone.semantic === "storage") {
      return this.panelManager.open({
        zoneId: zone.zoneId,
        semantic: zone.semantic,
        label: zone.label,
        renderContent: (bodyEl, root) => renderStoragePanel(app, bodyEl, root),
        anchor: () => this.stationPanelAnchor(zone),
      });
    }
    if (app && zone.semantic === "counter") {
      return this.panelManager.open({
        zoneId: zone.zoneId,
        semantic: zone.semantic,
        label: zone.label,
        renderContent: (bodyEl, root) => renderCounterPanel(app, bodyEl, root),
        anchor: () => this.stationPanelAnchor(zone),
      });
    }
    const builder = app ? PANEL_ACTION_BUILDERS[zone.semantic] : undefined;
    return this.panelManager.open({
      zoneId: zone.zoneId,
      semantic: zone.semantic,
      label: zone.label,
      body: zone.body,
      actions: builder ? builder(app) : [],
    });
  }

  /**
   * 작업 설비 창이 비켜 설 칸(client px): 설비 그림(구역 위로 한 칸 솟은 화로·선반과 그 위 조리 막대)과
   * 그 앞의 주인장을 감싼 keep, 방 그림 칸 stage. 표시 전용이라 게임 상태는 건드리지 않는다.
   */
  stationPanelAnchor(zone) {
    const canvasRect = this.scene?.canvas?.getBoundingClientRect?.();
    if (!canvasRect || !(canvasRect.width > 0 && canvasRect.height > 0)) return null;
    const foot = this.controller.snapshot().player.footLogicalPx;
    const worldBox = {
      left: Math.min(zone.x - STATION_KEEP_SIDE_PX, foot.x - STATION_KEEP_COOK_HALF_WIDTH_PX),
      top: Math.min(zone.y - STATION_KEEP_ABOVE_PX, foot.y - STATION_KEEP_COOK_HEIGHT_PX),
      right: Math.max(zone.x + zone.w + STATION_KEEP_SIDE_PX, foot.x + STATION_KEEP_COOK_HALF_WIDTH_PX),
      bottom: Math.max(zone.y + zone.h, foot.y + STATION_KEEP_BELOW_FOOT_PX),
    };
    const topLeft = this.worldToClient(worldBox.left, worldBox.top);
    const bottomRight = this.worldToClient(worldBox.right, worldBox.bottom);
    if (!topLeft?.ok || !bottomRight?.ok) return null;
    // 방 그림 밖으로 나간 부분은 잘라 낸다(설비가 화면 가장자리에 걸칠 때).
    const keep = {
      left: Math.max(canvasRect.left, topLeft.x),
      top: Math.max(canvasRect.top, topLeft.y),
      right: Math.min(canvasRect.right, bottomRight.x),
      bottom: Math.min(canvasRect.bottom, bottomRight.y),
    };
    const stage = { left: canvasRect.left, top: canvasRect.top, right: canvasRect.right, bottom: canvasRect.bottom };
    return { keep, stage };
  }

  /** Opens the station panel for the zone the player is standing in, if any. */
  reopenStationUnderPlayer() {
    if (this.panelManager.isOpen) return false;
    const occupancy = this.controller.snapshot().staticZoneOccupancy ?? {};
    const zoneId = Object.keys(occupancy).find((id) => occupancy[id]?.inside);
    if (!zoneId) return false;
    const presentation = this.zonePresentations.find((zone) => zone.zoneId === zoneId);
    if (!presentation) return false;
    this.openPanel(presentation);
    return true;
  }

  closePanel({ returnFocus = true } = {}) {
    const activeZoneId = this.panelManager.activeZoneId;
    if (activeZoneId) this.controller.dismissZone(activeZoneId);
    this.clearMovementInput();
    return this.panelManager.close({ returnFocus });
  }

  setPlayerPosition(x, y) {
    const result = this.controller.setFootPositionLogical(x, y);
    this.#processZoneTransitions(result.zoneTransitions);
    this.render();
    return this.getWorldSnapshot();
  }

  setGuestOrderTargets(targets) {
    if (!Array.isArray(targets)) throw new TypeError("guest order targets는 배열이어야 합니다.");
    const normalized = targets.map((target, index) => normalizeDynamicServiceTarget(target, index));
    if (normalized.some((target) => target.kind !== DYNAMIC_SERVICE_TARGET_KIND.GUEST_ORDER)) {
      throw new TypeError("runtime guest target provider에는 GUEST_ORDER만 등록할 수 있습니다.");
    }
    resolveDynamicServiceTarget({
      playerFootMilliPx: this.controller.snapshot().player.footMilliPx,
      targets: [...this.interactionRouter.authoredTableTargets, ...normalized],
    });
    this.guestOrderTargets = Object.freeze(normalized);
    return this.getInteractionSnapshot();
  }

  clearGuestOrderTargets() {
    this.guestOrderTargets = Object.freeze([]);
    return this.getInteractionSnapshot();
  }

  clearInteractionCommands() {
    this.interactionCommands = [];
    return this.getInteractionSnapshot();
  }

  routeInteractionAction({ inputSource = "PROGRAMMATIC", inputWorldPoint = null } = {}) {
    return this.interactionRouter.routeAction({
      playerFootMilliPx: this.controller.snapshot().player.footMilliPx,
      inputSource,
      inputWorldPoint,
    });
  }

  reset() {
    this.clearMovementInput();
    this.panelManager.close({ returnFocus: false });
    this.controller.reset();
    this.guestOrderTargets = Object.freeze([]);
    this.interactionCommands = [];
    this.growthPreview = null;
    this.growthPreviewQuiet = false;
    this.animationFrame = 0;
    this.animationTimer = 0;
    this.movementAccumulatorMs = 0;
    this.lastPointerWorld = null;
    this.lastInputTransformCode = null;
    this.render();
    return this.getWorldSnapshot();
  }

  getWorldSnapshot() {
    return this.controller.snapshot();
  }

  /** 렌더러가 창 크기에 맞춘 logical viewport. 렌더러가 모르면 기본 480×480이다. */
  getViewportSize() {
    return this.scene?.viewport ?? CANVAS_LOGICAL_SIZE;
  }

  getCameraTransform() {
    const world = this.controller.snapshot();
    let foot = world.player.footLogicalPx;
    // r12-growth: 시설·장식·평판 단계가 새로 나타나면 카메라가 잠깐 그쪽을 본다. 영업 중에는 주인장을 따라간다.
    const look = this.scene?.revealCameraFocus?.() ?? null;
    if (look && this.getApp?.()?.store?.runtimePhase !== RUNTIME_PHASE.SERVICE) {
      foot = { x: foot.x + (look.x - foot.x) * look.weight, y: foot.y + (look.y - foot.y) * look.weight };
    }
    return deriveCameraTransform({
      mapDefinition: this.mapDefinition,
      playerFootLogicalPx: foot,
      viewport: this.getViewportSize(),
    });
  }

  clientToWorld(clientX, clientY) {
    return this.inputTransform.clientToWorld(clientX, clientY);
  }

  worldToClient(worldX, worldY) {
    return this.inputTransform.worldToClient(worldX, worldY);
  }

  getInteractionSnapshot() {
    const targets = this.interactionRouter?.getDynamicTargets() ?? [];
    return freezeDeep({
      router: this.interactionRouter?.snapshot() ?? null,
      input: this.inputRouter?.snapshot() ?? null,
      dynamicTargets: targets,
      guestOrderTargetCount: this.guestOrderTargets.length,
      commands: [...this.interactionCommands],
    });
  }

  getState() {
    const world = this.controller.snapshot();
    const camera = this.getCameraTransform();
    const inside = Object.entries(world.staticZoneOccupancy)
      .find(([, occupancy]) => occupancy.inside);
    const player = world.player;
    return freezeDeep({
      player: {
        x: player.footLogicalPx.x,
        y: player.footLogicalPx.y,
        speed: PLAYER_MOVEMENT_STEP_MILLI_PX / 1_000,
        dir: lowerDirection(player.direction),
        moving: player.moving,
        collisionWidth: player.collisionWidth,
        collisionHeight: player.collisionHeight,
        footMilliPx: player.footMilliPx,
      },
      camera,
      inputTransform: {
        lastCode: this.lastInputTransformCode,
        lastPointerWorld: this.lastPointerWorld,
      },
      interaction: this.getInteractionSnapshot(),
      panelOpen: this.panelManager.isOpen,
      currentZoneId: inside?.[1].semantic ?? null,
      activePanelZoneId: this.panelManager.activeSemantic,
      activeMapId: world.mapId,
      heldMovementDirections: world.heldMovementDirections,
      staticZoneOccupancy: world.staticZoneOccupancy,
      animationFrame: this.animationFrame,
      worldSnapshot: world,
    });
  }

  render() {
    const world = this.controller.snapshot();
    const camera = this.getCameraTransform();
    const app = this.getApp();
    const simulationTimeMs = app?.scheduler?.simulationTimeMs ?? 0;
    let runtimeSnapshot = null;
    let daylight = null;
    if (app?.store) {
      const snapshot = app.store.getSnapshot();
      runtimeSnapshot = snapshot;
      const serviceClock = this.#serviceClock(snapshot, app, simulationTimeMs);
      this.#syncGuestOrderTargets(snapshot);
      this.#refreshServicePanel(snapshot);
      updateCampaignHud(this.root, {
        day: snapshot.campaign.day,
        totalDays: 14,
        cashG: snapshot.economy.cashG,
        debtG: snapshot.economy.debtG,
        reputation: snapshot.campaign.reputation,
        paused: snapshot.runtimePhase === RUNTIME_PHASE.PAUSED,
        snapshot,
        guestCatalog: app.guestCatalog,
        serviceClock,
        challengeLevel: app.challengeLevel ?? 0,
        serviceFlow: typeof app.currentServiceFlow === "function" ? app.currentServiceFlow() : null,
        fastForward: (app.simulationLoop?.timeScale ?? 1) > 1,
      });
      daylight = Number.isFinite(this.presentationDaylight)
        ? this.presentationDaylight
        : daylightFor({ phase: snapshot.runtimePhase, serviceClock });
    }
    const guests = this.#buildGuestRenderList();
    this.scene.render({
      camera,
      zones: this.zonePresentations,
      player: {
        x: world.player.footLogicalPx.x,
        y: world.player.footLogicalPx.y,
        dir: lowerDirection(world.player.direction),
        moving: world.player.moving,
      },
      animationFrame: this.animationFrame,
      // 열려 있는 설비 창(주인장이 화로를 젓거나 창고를 뒤지는 몸짓에 쓴다, 표시 전용).
      activePanel: this.panelManager?.activeSemantic ?? null,
      guests,
      hint: runtimeSnapshot ? this.#worldHint(app, runtimeSnapshot, guests) : null,
      carriedDish: runtimeSnapshot?.service?.carriedDishId
        ? runtimeSnapshot.inventory?.completedDishes?.find(
          (dish) => dish.dishId === runtimeSnapshot.service.carriedDishId,
        ) ?? null
        : null,
      vfxEvents: app?.vfxSystem ? app.vfxSystem.update(simulationTimeMs) : [],
      stations: runtimeSnapshot ? this.#stationState(runtimeSnapshot, simulationTimeMs) : null,
      daylight,
      simulationTimeMs,
      // 산 시설·장식은 방에 보인다. 창이 열려 있는 동안 산 것은 창을 닫을 때 반짝이며 나타난다.
      growth: runtimeSnapshot ? this.#growthIds(runtimeSnapshot) : null,
      // r12-growth: 새로 들인 것이 나타날 때 그 자리에 뜨는 이름표(번역된 이름).
      growthNames: runtimeSnapshot ? this.#growthNames(runtimeSnapshot) : null,
      growthQuiet: Boolean(this.growthPreviewQuiet),
      // r13-craft: 방 연출에 맞춘 효과음(새로 들인 것이 나타날 때). app이 음량·음소거 설정대로 낸다.
      soundCue: this.#soundCue,
      panelOpen: this.panelManager.isOpen,
    });
  }

  /** r13-craft: renderer가 연출 소리를 낼 때 부르는 콜백(한 번만 만든다). */
  #soundCue = (name) => this.getApp()?.playPresentationCue?.(name);

  /** 설비 연출 신호(표시 전용): 보관고 아이콘이 날아와 닿을 때 renderer가 재고 표시를 튀게 한다. */
  #stationPulses = { storage: 0 };

  pulseStation(semantic) {
    if (semantic in this.#stationPulses) this.#stationPulses[semantic] += 1;
  }

  /** 설비 하나의 화면(client) 중심 좌표. 재료 아이콘이 날아갈 곳이다. 화면에 없으면 null. */
  stationClientPoint(semantic) {
    const zone = this.zonePresentations.find((candidate) => candidate.semantic === semantic);
    if (!zone) return null;
    const point = this.worldToClient(zone.x + zone.w / 2, zone.y + zone.h / 2 - 12);
    if (!point?.ok) return null;
    const rect = this.scene?.canvas?.getBoundingClientRect?.();
    if (rect && (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom)) return null;
    return { x: point.x, y: point.y };
  }

  /**
   * 월드에 그릴 설비 상태(표시 전용): 화로가 조리 중인지(진행·판정 구간), 방금 끝난 결과,
   * 보관고 재고 수와 부족 여부. 게임 상태는 읽기만 한다.
   */
  #stationState(snapshot, simulationTimeMs) {
    const zoneRect = (semantic) => {
      const zone = this.zonePresentations.find((candidate) => candidate.semantic === semantic);
      return zone ? { x: zone.x, y: zone.y, w: zone.w, h: zone.h } : null;
    };
    const stations = {};
    const stoveRect = zoneRect("stove");
    if (stoveRect) {
      const timingCook = snapshot.service?.timingCook ?? null;
      let cooking = null;
      let result = null;
      if (timingCook?.state === TIMING_COOK_STATE.RUNNING_ESCROW) {
        const span = Math.max(1, timingCook.failureAtMs - timingCook.startedAtMs);
        cooking = {
          cookId: timingCook.cookId,
          recipeId: timingCook.recipeId,
          // r11-craft: 화로 위에 뜨는 요리 아이콘과, 보관고에서 냄비로 날아가는 재료 아이콘.
          dishSrc: RECIPE_TEXTURE_PATH[timingCook.recipeId] ?? null,
          ingredients: potIngredients(this.getApp(), timingCook.recipeId).map((ingredient) => ingredient.src),
          progress: Math.max(0, Math.min(1, (simulationTimeMs - timingCook.startedAtMs) / span)),
          zones: cookTimingZones(timingCook),
          phase: cookTimingPhase(timingCook, simulationTimeMs),
        };
      } else if (timingCook?.judgment && Number.isFinite(timingCook.completedAtMs)) {
        const ageMs = simulationTimeMs - timingCook.completedAtMs;
        if (ageMs >= 0 && ageMs <= 1_500) result = { cookId: timingCook.cookId, judgment: timingCook.judgment, ageMs };
      }
      stations.stove = { ...stoveRect, cooking, result };
    }
    const storageRect = zoneRect("storage");
    if (storageRect) {
      const units = (snapshot.inventory?.lots ?? []).reduce((total, lot) => total + Math.max(0, lot.quantity ?? 0), 0);
      // r11-craft: 많이 가진 재료 세 가지(아이콘), 영업 중이면 아직 팔 수 있는 접시 수.
      const byIngredient = new Map();
      for (const lot of snapshot.inventory?.lots ?? []) {
        if (lot.quantity > 0) byIngredient.set(lot.ingredientId, (byIngredient.get(lot.ingredientId) ?? 0) + lot.quantity);
      }
      const stock = [...byIngredient].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
        .slice(0, 3)
        .map(([ingredientId, count]) => ({ src: INGREDIENT_ICON_PATH[ingredientId] ?? null, units: count }));
      const platesLeft = servicePlatesLeft(snapshot);
      // 영업 중에는 "곧 만들 수 없음"(남은 접시 1개 이하), 그 밖에는 재료 개수로 부족을 알린다.
      const low = platesLeft !== null ? platesLeft <= 1 : units <= LOW_STOCK_UNITS;
      stations.storage = { ...storageRect, units, stock, platesLeft, low, pulse: this.#stationPulses.storage };
    }
    return stations;
  }

  /**
   * 첫날 안내 화살표가 가리킬 곳(표시 전용). 설비 창이나 다른 창이 열려 있으면 숨긴다.
   * 요리를 들고 있으면 그 요리를 주문한 손님을 가리킨다.
   */
  #worldHint(app, snapshot, guests) {
    const step = app?.onboardingHints?.update(snapshot) ?? null;
    if (!step || this.panelManager.isOpen || this.root.documentElement?.dataset.modalOpen === "open") return null;
    if (step.anchor === "guest") {
      const guest = guests.find((candidate) => candidate.matchesCarriedDish && !candidate.moving);
      return guest ? { id: step.id, text: step.text, kind: "guest", x: guest.x, y: guest.y } : null;
    }
    const zone = this.zonePresentations.find((candidate) => candidate.semantic === step.anchor);
    if (!zone) return null;
    return { id: step.id, text: step.text, kind: "zone", x: zone.x + zone.w / 2, y: zone.y, w: zone.w, h: zone.h };
  }

  /** r12-growth: 성장 ID → 화면 이름(t). 목록이 같으면 같은 객체를 돌려준다. */
  #growthNameCache = { key: "", names: null };

  #growthNames(snapshot) {
    const ids = this.#growthIds(snapshot);
    const key = `${currentLocale()}|${ids.join("|")}`;
    if (this.#growthNameCache.key !== key) {
      const names = {};
      for (const id of ids) {
        const name = growthDisplayName(id, snapshot.facilities);
        if (name) names[id] = t(name);
      }
      this.#growthNameCache = { key, names };
    }
    return this.#growthNameCache.names;
  }

  /** r12-growth: 지금 방 전체 그림(PNG data URL). 판 결과 화면이 쓴다. 그릴 수 없으면 null. */
  captureRoomImage() {
    return this.scene?.captureRoomImage?.() ?? null;
  }

  /** r12-growth: 결과 화면 등에서 쓰는 지금 식당의 성장 목록(미리 보기 포함). */
  growthIdsFor(snapshot) {
    return this.#growthIds(snapshot);
  }

  #growthIds(snapshot) {
    const owned = tavernGrowthIds(snapshot);
    // 스토어 쇼케이스 전용: 아직 못 산 것도 그림만 미리 보여 줄 수 있다(게임 상태는 그대로).
    if (!Array.isArray(this.growthPreview) || this.growthPreview.length === 0) return owned;
    return [...new Set([...owned, ...this.growthPreview])].sort();
  }

  #syncGuestOrderTargets(snapshot) {
    const seatPoints = this.mapDefinition?.navigation?.seatPoints ?? [];
    const targets = (snapshot.service?.guests ?? [])
      .filter((guest) => guest.state === ORDER_GUEST_STATE.SEATED)
      .map((guest) => {
        const seat = seatPoints.find((point) => point.seatId === guest.seatId);
        if (!seat) return null;
        const world = navigationPointToWorld(seat);
        return createGuestOrderTarget({
          targetId: `guest-order-target.${guest.guestId}`,
          entityId: guest.entityId,
          footMilliPx: { x: Math.round(world.x * 1_000), y: Math.round(world.y * 1_000) },
          proximityRadius: 52,
        });
      })
      .filter(Boolean);
    const previousIds = this.guestOrderTargets.map((target) => target.targetId).join("|");
    const nextIds = targets.map((target) => target.targetId).join("|");
    if (previousIds !== nextIds) this.guestOrderTargets = Object.freeze(targets);
  }

  /**
   * Task 32 — guest 연속 위치는 GameStore에 없다(Task 30). 이동 중이면 guestMotionTracker로
   * 재계산하고, 그 외(SEATED 등)에는 seat 고정 world point를 쓴다. app이 없으면(QA 등) 빈
   * 배열을 돌려준다 — render()는 여전히 pure presentation 경계다.
   */
  #buildGuestRenderList() {
    const app = this.getApp();
    if (!app?.store || !app?.guestMotionTracker) return [];
    const snapshot = app.store.getSnapshot();
    const simulationTimeMs = app.scheduler?.simulationTimeMs ?? 0;
    const seatPoints = this.mapDefinition?.navigation?.seatPoints ?? [];
    const plansByGuestId = new Map((snapshot.service?.plans ?? []).map((plan) => [plan.guestId, plan]));
    const MOVING_STATES = new Set([ORDER_GUEST_STATE.MOVING_TO_SEAT, ORDER_GUEST_STATE.MOVING_TO_EXIT]);
    const activeOrderByGuestId = new Map((snapshot.service?.orders ?? [])
      .filter((order) => order.state === ACTIVE_ORDER_STATE.ACTIVE)
      .map((order) => [order.guestId, order]));
    const carriedDish = snapshot.service?.carriedDishId
      ? snapshot.inventory?.completedDishes?.find((dish) => dish.dishId === snapshot.service.carriedDishId) ?? null
      : null;

    return (snapshot.service?.guests ?? []).map((guest) => {
      const plan = plansByGuestId.get(guest.guestId);
      const archetypeId = plan?.archetypeId ?? null;
      const guestKind = plan?.guestKind ?? "normal";
      const chatter = this.#chatterFor(app, snapshot, plan, guest.guestId);
      if (MOVING_STATES.has(guest.state)) {
        const motion = app.guestMotionTracker.positionAt(guest.guestId, simulationTimeMs);
        if (motion) {
          return {
            guestId: guest.guestId,
            archetypeId,
            guestKind,
            chatter,
            x: motion.world.x,
            y: motion.world.y,
            direction: motion.direction,
            moving: true,
            animationElapsedMs: motion.elapsedMs,
            // 들어오는 중인지 나가는 중인지(나갈 때 손 흔들기·쿵쿵 걸음 같은 몸짓에 쓴다, 표시 전용).
            guestState: guest.state,
          };
        }
      }
      const seat = seatPoints.find((point) => point.seatId === guest.seatId);
      const world = seat ? navigationPointToWorld(seat) : { x: 0, y: 0 };
      // 앉은 손님은 테이블 쪽(자리의 facing)을 본다. 표시 전용이다.
      const lastOrder = (snapshot.service?.orders ?? []).filter((order) => order.guestId === guest.guestId).at(-1) ?? null;
      const shownServed = this.presentationServedGuestIds.has(guest.guestId);
      const reactionKind = shownServed ? "SUCCESS" : guest.reaction?.kind ?? null;
      const servedRecipeId = reactionKind === "SUCCESS" ? lastOrder?.recipeId ?? null : null;
      return {
        guestId: guest.guestId,
        archetypeId,
        guestKind,
        chatter,
        favoriteServed: Boolean(servedRecipeId) && servedRecipeId === plan?.favoriteRecipeId,
        x: world.x,
        y: world.y,
        direction: seat?.facing ?? "DOWN",
        moving: false,
        animationElapsedMs: 0,
        seated: Boolean(seat),
        tableId: seat?.tableId ?? null,
        guestState: guest.state,
        reactionKind,
        servedRecipeId,
        // 주인장이 가 봐야 하는 손님 머리 위 표시: 앉아서 주문을 받아야 하거나, 요리를 기다리는 중.
        // 들고 있는 요리가 이 손님 주문과 같으면 강조한다.
        waitingOrder: !shownServed && (guest.state === ORDER_GUEST_STATE.SEATED || activeOrderByGuestId.has(guest.guestId)),
        matchesCarriedDish: Boolean(carriedDish)
          && activeOrderByGuestId.get(guest.guestId)?.recipeId === carriedDish.recipeId,
        orderRecipeId: activeOrderByGuestId.get(guest.guestId)?.recipeId ?? null,
        patienceRatio: this.#patienceRatio(activeOrderByGuestId.get(guest.guestId), simulationTimeMs),
      };
    });
  }

  /**
   * 손님 말풍선 문장(표시 전용). 손님마다 한 번 만들어 기억하고, 언어가 바뀌면 다시 만든다.
   * 단골은 좋아하는 요리를 받았을 때 그 요리 이름을 말한다.
   */
  #chatterFor(app, snapshot, plan, guestId) {
    const locale = currentLocale();
    if (this.#chatterLocale !== locale) {
      this.#chatterLocale = locale;
      this.#chatterByGuestId = new Map();
    }
    let lines = this.#chatterByGuestId.get(guestId);
    if (!lines) {
      const favorite = plan?.favoriteRecipeId
        ? snapshot.recipes?.definitions?.find((recipe) => recipe.recipeId === plan.favoriteRecipeId)?.displayName ?? null
        : null;
      lines = guestChatterLines({
        guestId, kind: plan?.guestKind ?? "normal", favoriteName: favorite ? t(favorite) : null, regularId: plan?.regularId ?? null,
      });
      if (this.#chatterByGuestId.size > 64) this.#chatterByGuestId.clear();
      this.#chatterByGuestId.set(guestId, lines);
    }
    return lines;
  }

  /**
   * 남은 인내심 비율(0..1). order.patienceRemainingMs는 주문을 만든 시점 기준 값이라(잘못 서빙하면
   * 줄어든다) createdAtMs 이후 흐른 시간을 빼서 계산한다. 처음 본 값을 전체 길이로 기억한다.
   */
  #serviceClock(snapshot, app, simulationTimeMs) {
    const phase = snapshot.runtimePhase;
    if (phase !== RUNTIME_PHASE.SERVICE && phase !== RUNTIME_PHASE.PAUSED) return null;
    const token = snapshot.service?.settlementTransitionToken;
    const endsAtMs = token && typeof app.scheduler?.scheduledTimeOf === "function"
      ? app.scheduler.scheduledTimeOf(timerZeroStableId(token))
      : null;
    if (endsAtMs === null || endsAtMs === undefined) return null;
    const durationMs = snapshot.service.durationMs;
    const remainingMs = Math.max(0, Math.min(durationMs, endsAtMs - simulationTimeMs));
    return { durationMs, remainingMs };
  }

  #patienceRatio(order, simulationTimeMs) {
    if (!order || !Number.isFinite(order.patienceRemainingMs)) return null;
    const remainingMs = order.patienceRemainingMs - Math.max(0, simulationTimeMs - order.createdAtMs);
    const totalMs = this.#orderPatienceTotals.get(order.orderId) ?? order.patienceRemainingMs;
    if (!this.#orderPatienceTotals.has(order.orderId)) {
      if (this.#orderPatienceTotals.size > 64) this.#orderPatienceTotals.clear();
      this.#orderPatienceTotals.set(order.orderId, totalMs);
    }
    return totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  }

  #servicePanelSignature = null;

  // The hearth and pass panels list orders. Guests come and go while a panel is open, so a
  // stale list made "Start cooking" fail with a link mismatch. Redraw when the orders change.
  #refreshServicePanel(snapshot) {
    const semantic = this.panelManager.isOpen ? this.panelManager.activeSemantic : null;
    if (semantic !== "stove" && semantic !== "counter") {
      this.#servicePanelSignature = null;
      return;
    }
    const cookState = snapshot.service?.timingCook?.state ?? "";
    // While a cook is running the panel is a timing bar; redrawing it then would steal the key focus.
    const signature = cookState === TIMING_COOK_STATE.RUNNING_ESCROW ? `${semantic}|${cookState}` : [
      semantic,
      (snapshot.service?.orders ?? []).filter((order) => order.state === ACTIVE_ORDER_STATE.ACTIVE)
        .map((order) => `${order.orderId}:${order.saleSlotId}`).join(","),
      snapshot.service?.carriedDishId ?? "",
      cookState,
    ].join("|");
    if (this.#servicePanelSignature === null) {
      this.#servicePanelSignature = signature;
      return;
    }
    if (signature === this.#servicePanelSignature) return;
    this.#servicePanelSignature = signature;
    this.panelManager.refresh?.();
  }

  #processZoneTransitions(transitions) {
    if (this.panelManager.isOpen || !this.interactionRouter) return null;
    return this.interactionRouter.routeStaticTransitions(transitions);
  }

  #openStaticRequest(request) {
    if (this.panelManager.isOpen) return;
    const presentation = this.zonePresentations.find((zone) => zone.zoneId === request.zoneId);
    if (presentation) this.openPanel(presentation);
  }

  #publishInteractionCommand(command) {
    this.interactionCommands.push(command);
    invokeSynchronous(this.onInteractionCommand, command, "onInteractionCommand");
    const EventConstructor = this.inputTarget.CustomEvent ?? this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor === "function") {
      this.root.dispatchEvent(new EventConstructor("world:interaction-command", {
        detail: command,
      }));
    }
  }

  #publishPointerWorld(logical) {
    this.lastPointerWorld = logical.worldPoint;
    this.lastInputTransformCode = "INPUT_TRANSFORM_OK";
    const EventConstructor = this.inputTarget.CustomEvent ?? this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor === "function") {
      this.root.dispatchEvent(new EventConstructor("world:pointer-coordinate", {
        detail: freezeDeep({ kind: logical.pointerEventType, worldPoint: logical.worldPoint }),
      }));
    }
  }

  #publishInputTransformError(failure) {
    this.lastInputTransformCode = failure.code;
    const EventConstructor = this.inputTarget.CustomEvent ?? this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor === "function") {
      this.root.dispatchEvent(new EventConstructor("world:pointer-transform-error", {
        detail: failure,
      }));
    }
  }
}

// ── r12 이번 철 (begin) ──────────────────────────────────────────────
/** 이번 철 한 줄: 주인공 재료 그림, 철 이름, 짧은 설명. 철이 없는 판(첫 판, 예전 저장)은 아무것도 붙이지 않는다. */
function appendSeasonGuide(root, el, bodyEl, season) {
  if (!season) return;
  const line = el("p", { className: "panel-service-guide season-guide" });
  line.dataset.season = season.seasonId;
  const icon = seasonIconPath(season);
  if (icon) line.append(iconImage(root, icon, { className: "season-guide-icon" }));
  line.append(el("strong", { textContent: t("이번 철: {0}", t(season.displayName)) }));
  line.append(el("span", { className: "season-guide-text", textContent: t(season.description) }));
  bodyEl.append(line);
}

/** 오늘 고른 칸이 장날이면 오늘 특가 재료(없으면 null). */
function todayRouteDealId(snapshot) {
  const day = snapshot.campaign?.day;
  const pick = (snapshot.extensions?.roguelite?.routePicks ?? []).find((entry) => entry?.day === day);
  return pick?.type === "market" ? marketDealIngredientId(snapshot.extensions, day) : null;
}
// ── r12 이번 철 (end) ────────────────────────────────────────────────

// 장날 같은 칸의 시장 할인은 구매 command와 같은 계산으로 보여 준다.
function marketPriceLabel(offer, priceBonusBp) {
  const price = effectiveMarketUnitPriceG(offer.unitPriceG, priceBonusBp ?? 0);
  if (price === offer.unitPriceG) return t("재고 {0} · 개당 {1}G", offer.availableQuantity, offer.unitPriceG);
  return t("재고 {0} · 개당 {1}G (원래 {2}G)", offer.availableQuantity, price, offer.unitPriceG);
}
