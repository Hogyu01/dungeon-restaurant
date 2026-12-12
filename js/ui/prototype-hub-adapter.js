import { createRuntimeComposition } from "../app/runtime-composition.js";
import { freezeDeep } from "../core/result.js";
import { projectExpectedGuestCount } from "../domain/demand.js";
import { DIRECT_SERVICE_DEFAULTS } from "../domain/direct-service.js";
import { projectEconomy } from "../domain/economy.js";
import { ACTIVE_ORDER_STATE, ORDER_GUEST_STATE } from "../domain/orders.js";
import { aggregateRunUpgradeEffects, projectRunUpgrades } from "../domain/run-upgrades.js";
import { projectIncident } from "../domain/roguelite.js";
import { tavernGrowthIds } from "../domain/tavern-decor.js";
import { getRouteNodeType } from "../domain/route-map.js";
import { effectiveMarketUnitPriceG } from "../domain/market.js";
import { qualityGradeInfo, rareChancePercent } from "../domain/quality-grade.js";
import { SALE_SLOT_STATE } from "../domain/sale-slots.js";
import { COOK_TRIGGER, TIMING_COOK_STATE } from "../domain/timing-cook.js";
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
import { updateCampaignHud } from "./management-ui.js";
import { PanelManager, STATIC_PANEL_DEFINITIONS } from "./panel-manager.js";
import { currentLocale, t } from "./i18n.js";
import {
  EFFECT_ICON_PATH,
  REPUTATION_ICON_PATH,
  appendMoneyText,
  chip,
  effectChipSpecs,
  iconImage,
  setMoneyText,
  successTone,
} from "./ui-icons.js";

export const CONTRACT_RISK_LABEL = Object.freeze({
  LOW: t("가까운 층"),
  MEDIUM: t("깊은 층"),
  HIGH: t("위험한 층"),
});

export const INGREDIENT_ICON_PATH = Object.freeze({
  "ingredient.slime_gel": "assets/generated/ingredients/slime-gel.png",
  "ingredient.cave_mushroom": "assets/generated/ingredients/cave-mushroom.png",
  "ingredient.glow_herb": "assets/generated/ingredients/glow-herb.png",
  "ingredient.ember_pepper": "assets/generated/ingredients/ember-pepper.png",
  "ingredient.moonroot": "assets/generated/ingredients/moonroot.png",
  "ingredient.crystal_salt": "assets/generated/ingredients/crystal-salt.png",
  "ingredient.stonegrain": "assets/generated/ingredients/stonegrain.png",
  "ingredient.griffin_egg": "assets/generated/ingredients/fire-lizard-meat.png",
  "ingredient.mimic_bean": "assets/generated/ingredients/acid-berry.png",
  "ingredient.moss_cheese": "assets/generated/ingredients/frost-boar-meat.png",
});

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
  // 오늘 고른 갈림길 사건(하루만 적용).
  const incidentView = projectIncident(snapshot);
  if (incidentView.incident && incidentView.pickedOption) {
    bodyEl.append(el("p", {
      className: "panel-service-guide incident-guide",
      textContent: t("오늘의 갈림길: {0} — {1}", t(incidentView.incident.displayName), t(incidentView.pickedOption.label)),
    }));
  }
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
      const result = await composition.buyMarketOffer({ offerId: offer.offerId, quantity });
      rerender(boardResultMessage(result, t("구매 완료: {0} x{1}", ingredientName(offer.ingredientId), quantity)));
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
      moneyEl("small", {}, marketPriceLabel(offer, upgradeEffects.marketPriceBonusBp)),
    ]);
    const controls = el("div", { className: "market-offer-controls" }, [qtyInput, buyButton]);
    const row = el("li", { className: "market-offer-card" }, [icon, details, controls]);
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
      chip(root, { icon: EFFECT_ICON_PATH.arrival, text: t("Day {0} 도착", offer.arrivalDay), tone: "neutral" }),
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
  paymentRow({
    label: snapshot.economy.debtG > 0
      ? t("빚 {0}G · 14일차 결산까지 0G로 만들어야 승리합니다{1}", snapshot.economy.debtG, snapshot.economy.arrearsG > 0 ? t(" · 연체를 먼저 갚아야 합니다") : "")
      : t("빚을 모두 갚았습니다."),
    control: economyView.controls.debtPrincipalPayment,
    action: (input) => composition.repayDebt(input),
    actionKey: "debt-repay",
    doneText: (amountG) => t("빚 {0}G를 갚았습니다.", amountG),
  });
  bodyEl.append(debtList);

  // --- 메뉴: Recipe별 체크박스 + 수량 ---
  section(t("메뉴 — 오늘 판매할 Recipe"));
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
    if (result.ok) menuEdits.clear();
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
  bodyEl.append(startButton);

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
  const archetypeId = (snapshot.service?.plans ?? []).find((plan) => plan.guestId === guestId)?.archetypeId;
  const name = (app.guestCatalog ?? []).find((guest) => guest.guestArchetypeId === archetypeId)?.displayName;
  return name ? t(name) : t("손님");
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
    const progress = root.createElement("progress");
    progress.className = "cook-timing-progress";
    progress.max = timingCook.failureAtMs - timingCook.startedAtMs;
    progress.setAttribute("aria-label", t("조리 진행도"));
    const hint = root.createElement("p");
    hint.className = "panel-service-guide cook-timing-hint";
    const updateProgress = () => {
      if (!progress.isConnected) return;
      const now = app.scheduler?.simulationTimeMs ?? timingCook.startedAtMs;
      progress.value = Math.max(0, Math.min(progress.max, now - timingCook.startedAtMs));
      const remaining = timingCook.targetAtMs - now;
      hint.textContent = remaining > 0
        ? t("최적 타이밍까지 {0}초", (remaining / 1000).toFixed(1))
        : t("최적 타이밍에서 {0}초 경과", (Math.abs(remaining) / 1000).toFixed(1));
      root.defaultView.requestAnimationFrame(updateProgress);
    };
    const complete = root.createElement("button");
    complete.type = "button";
    complete.dataset.serviceAction = "cook-complete";
    complete.textContent = t("지금 꺼내기");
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
    bodyEl.append(summary, progress, hint, complete);
    updateProgress();
    return;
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
    const label = root.createElement("span");
    label.textContent = t("{0} · {1}", recipeName(app, order.recipeId), guestLabel(app, order.guestId));
    line.append(label, button);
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
      });
    }
    if (app && zone.semantic === "counter") {
      return this.panelManager.open({
        zoneId: zone.zoneId,
        semantic: zone.semantic,
        label: zone.label,
        renderContent: (bodyEl, root) => renderCounterPanel(app, bodyEl, root),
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
    return deriveCameraTransform({
      mapDefinition: this.mapDefinition,
      playerFootLogicalPx: world.player.footLogicalPx,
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
    if (app?.store) {
      const snapshot = app.store.getSnapshot();
      runtimeSnapshot = snapshot;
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
        serviceClock: this.#serviceClock(snapshot, app, simulationTimeMs),
        challengeLevel: app.challengeLevel ?? 0,
      });
    }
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
      guests: this.#buildGuestRenderList(),
      carriedDish: runtimeSnapshot?.service?.carriedDishId
        ? runtimeSnapshot.inventory?.completedDishes?.find(
          (dish) => dish.dishId === runtimeSnapshot.service.carriedDishId,
        ) ?? null
        : null,
      vfxEvents: app?.vfxSystem ? app.vfxSystem.update(simulationTimeMs) : [],
      simulationTimeMs,
      // 산 시설·장식은 방에 보인다. 창이 열려 있는 동안 산 것은 창을 닫을 때 반짝이며 나타난다.
      growth: runtimeSnapshot ? this.#growthIds(runtimeSnapshot) : null,
      panelOpen: this.panelManager.isOpen,
    });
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
      if (MOVING_STATES.has(guest.state)) {
        const motion = app.guestMotionTracker.positionAt(guest.guestId, simulationTimeMs);
        if (motion) {
          return {
            guestId: guest.guestId,
            archetypeId,
            x: motion.world.x,
            y: motion.world.y,
            direction: motion.direction,
            moving: true,
            animationElapsedMs: motion.elapsedMs,
          };
        }
      }
      const seat = seatPoints.find((point) => point.seatId === guest.seatId);
      const world = seat ? navigationPointToWorld(seat) : { x: 0, y: 0 };
      // 앉은 손님은 테이블 쪽(자리의 facing)을 본다. 표시 전용이다.
      const lastOrder = (snapshot.service?.orders ?? []).filter((order) => order.guestId === guest.guestId).at(-1) ?? null;
      return {
        guestId: guest.guestId,
        archetypeId,
        x: world.x,
        y: world.y,
        direction: seat?.facing ?? "DOWN",
        moving: false,
        animationElapsedMs: 0,
        seated: Boolean(seat),
        tableId: seat?.tableId ?? null,
        guestState: guest.state,
        reactionKind: guest.reaction?.kind ?? null,
        servedRecipeId: guest.reaction?.kind === "SUCCESS" ? lastOrder?.recipeId ?? null : null,
        // 주인장이 가 봐야 하는 손님 머리 위 표시: 앉아서 주문을 받아야 하거나, 요리를 기다리는 중.
        // 들고 있는 요리가 이 손님 주문과 같으면 강조한다.
        waitingOrder: guest.state === ORDER_GUEST_STATE.SEATED || activeOrderByGuestId.has(guest.guestId),
        matchesCarriedDish: Boolean(carriedDish)
          && activeOrderByGuestId.get(guest.guestId)?.recipeId === carriedDish.recipeId,
        orderRecipeId: activeOrderByGuestId.get(guest.guestId)?.recipeId ?? null,
        patienceRatio: this.#patienceRatio(activeOrderByGuestId.get(guest.guestId), simulationTimeMs),
      };
    });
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

// 장날 같은 칸의 시장 할인은 구매 command와 같은 계산으로 보여 준다.
function marketPriceLabel(offer, priceBonusBp) {
  const price = effectiveMarketUnitPriceG(offer.unitPriceG, priceBonusBp ?? 0);
  if (price === offer.unitPriceG) return t("재고 {0} · 개당 {1}G", offer.availableQuantity, offer.unitPriceG);
  return t("재고 {0} · 개당 {1}G (원래 {2}G)", offer.availableQuantity, price, offer.unitPriceG);
}
