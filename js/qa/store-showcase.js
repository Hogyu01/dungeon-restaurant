// Sets up a believable scene for store screenshots (tools/capture-store-screens.mjs).
// Reached with ?newGame=1&qa=store-showcase&scene=<board|service|serve|hearth|upgraded|upgrade-board|upgrade-reveal|incident|treasure|result|map|run|legacy>.
// serve is the service room plus one sale's presentation (plate, coin number, coins flying to the HUD,
// tip burst, perfect flash and star); &juiceLead=<ms> plays it that long after the page reports ready
// and &juiceEvery=<ms> repeats it, so a capture can land mid-effect; &juiceAfter=<ms> reports ready that
// long after the sale instead. It is not in the store shot list (qa-serve* are QA-only captures).
// hearth opens the hearth on the first order and starts cooking it; the clock then holds with the needle in
// the perfect zone (the store shot). &cookResult=perfect|burnt finishes the cook instead to show the result.
// &world=1 then closes the hearth panel so the room shows the hearth working.
// storage opens the storage station after the day's shopping; buy is the market mid-purchase (ingredient icons
// flying into the storage row); delivery closes a sample adventurer haul so its ingredients fly to the storage.
// &freezeFx=<ms> holds the gather/cook effects (pot drops, result pop, flying icons) that far in, for QA shots.
// incident and treasure take an optional &pick=<incidentId> or &pick=<cardId>,<cardId>,<cardId> to show other content.
// treasure also takes &source=elite (the banquet-spoils relic pick), &revealAt=<ms> (hold the chest opening and the
// card deal that far in) and &chosen=<index> (show the picked moment on that card, held &pickedAt=<ms> in, default 260;
// nothing is really picked).
// &hints=1 keeps the first-day hints (world pointers, first-time tips) on; otherwise they are off.
// &daylight=<0..1|morning|afternoon|evening|night> holds the room's time-of-day light there (presentation only,
// the service clock runs as usual); without it the light follows the clock (planning is morning).
// &station=counter (with scene=storage) opens the pass instead of the storage.
// &failFx=<ms> (with scene=service) holds an order-failure presentation over a waiting guest that many ms in.
// &stand=fireplace puts the cook in front of the dining-room fireplace once the room has filled.
// &flow=fast|close (with scene=service) skips ahead to a quiet gap and presses fast-forward, or to the
// moment the day can close early, to show the service flow button. &panel=ledger scrolls the side log.
// service (without &failFx) and upgraded show a lively room: the day's first guests walk in a second or two
// apart instead of spread over the whole day, and once most of them sit with orders the clock holds (the room
// keeps drawing, the HUD timer stays mid-service). The special guests' idle habits (critic's notebook, party
// toast, pocket watch, regular's mug) are held at their clearest moment, since the capture renderer draws only a
// few frames a second; &habits=show holds every seated guest's (plain guests look at the fire or new decor).
// &cookAt=regular stands the cook beside the regular so the greeting plays.
// It only presses the same buttons a player would and leaves no QA overlay on screen.
// The roguelite scenes open their overlays with sample data and change no game state.
import { isCalmRouteType } from "../domain/catch-up.js";
import { navigationPointToWorld } from "../world/map-schema.js";
import { INGREDIENT_ICON_PATH, servingsFromStock, unreservedIngredientCounts } from "../ui/prototype-hub-adapter.js";
import { getRunUpgradeCard, projectRunUpgrades, RUN_UPGRADE_NAMESPACE } from "../domain/run-upgrades.js";
import { runBuildFromSnapshot, tavernGrowthSummary } from "../ui/management-ui.js";
import {
  computeRunScore,
  emptyLegacyProgress,
  formatSeed,
  INCIDENT_CATALOG,
  nextLegacyStep,
  projectRoute,
  newlyReachedSteps,
  ROGUELITE_NAMESPACE,
  rogueliteRecordForNewRun,
  SEASON_CATALOG,
} from "../domain/roguelite.js";
import { bestRoutePlan, routeFor } from "../domain/route-map.js";
import { planRoutePath, routeAheadToday } from "../domain/run-synergy.js";
import { GUEST_KIND, REGULAR_CAST } from "../domain/guest-kinds.js";
import { GROWTH_DECOR } from "../render/world-decor.js";

const wait = (root, ms) => new Promise((resolve) => root.defaultView.setTimeout(resolve, ms));

function click(root, selector) {
  const button = root.querySelector(selector);
  if (!button || button.disabled) return false;
  button.click();
  return true;
}

export async function runStoreShowcase({ root, app, scene = "service" }) {
  const result = await setUpScene({ root, app, scene });
  // The capture tool reads this to say why a shot looks wrong.
  root.body.dataset.storeShowcase = JSON.stringify(result);
  return result;
}

// The service shot should show the guests a player meets from day 3 on. A new game starts on
// day 1, which only has plain guests and one pair, so give some of today's solo guests the
// kinds a later day brings. Service state is never saved, so this lasts for this shot only.
const SHOWCASE_KIND_ORDER = Object.freeze([GUEST_KIND.REGULAR, GUEST_KIND.CRITIC, GUEST_KIND.HURRIED, GUEST_KIND.NORMAL]);

function dressShowcaseGuests(app) {
  const snapshot = app.store.getSnapshot();
  const plans = snapshot.service?.plans ?? [];
  let soloIndex = 0;
  let dressed = 0;
  const nextPlans = plans.map((plan) => {
    if (plan.partyId || (plan.guestKind ?? GUEST_KIND.NORMAL) !== GUEST_KIND.NORMAL) return plan;
    const kind = SHOWCASE_KIND_ORDER[soloIndex % SHOWCASE_KIND_ORDER.length];
    soloIndex += 1;
    if (kind === GUEST_KIND.NORMAL) return plan;
    dressed += 1;
    if (kind !== GUEST_KIND.REGULAR) return { ...plan, guestKind: kind };
    return {
      ...plan,
      guestKind: kind,
      regularId: REGULAR_CAST[dressed % REGULAR_CAST.length].regularId,
      favoriteRecipeId: plan.recipePreference[0],
    };
  });
  if (dressed === 0) return 0;
  app.store.commit(
    { ...snapshot, service: { ...snapshot.service, plans: nextPlans } },
    { commandId: "qa.store-showcase.guest-kinds", expectedRevision: app.store.revision },
  );
  return dressed;
}

// Lively room (QA only): the first guests of the day arrive this far apart once service starts.
const LIVELY_ARRIVAL_GAP_MS = 1_400;
const LIVELY_GUESTS = 8;
const LIVELY_SEATED = 6;

/**
 * Re-arms the arrivals of the day's first guests so they walk in LIVELY_ARRIVAL_GAP_MS apart (party members
 * keep their short gap). Later guests keep their own times. Service state is never saved, so this lasts for
 * this shot only; it uses the same disarm, commit and arm calls the guest-flow probe uses.
 */
function bunchShowcaseArrivals(app) {
  const timer = app.simulationLoop?.timerSystem;
  const snapshot = app.store.getSnapshot();
  const plans = snapshot.service?.plans ?? [];
  if (!timer || plans.length === 0) return [];
  const arrived = new Set((snapshot.service?.guests ?? []).map((guest) => guest.guestId));
  const pending = plans.filter((plan) => !arrived.has(plan.guestId));
  // Only as many as there are plates today: a guest who finds every plate spoken for is turned away at the door.
  const plates = (snapshot.saleSlots?.slots ?? []).length;
  const bunchLimit = plates > 0 ? Math.min(LIVELY_GUESTS, plates) : LIVELY_GUESTS;
  timer.disarmGuestArrivals({ plans: pending });
  let slot = 0;
  let previous = 0;
  let previousParty = null;
  let bunched = 0;
  const bunchedIds = [];
  const nextPlans = plans.map((plan) => {
    if (arrived.has(plan.guestId)) return plan;
    let arrivalAtMs = plan.arrivalAtMs;
    if (bunched < bunchLimit) {
      const sameParty = plan.partyId && plan.partyId === previousParty;
      arrivalAtMs = sameParty ? previous + 700 : 600 + slot * LIVELY_ARRIVAL_GAP_MS;
      if (!sameParty) slot += 1;
      bunched += 1;
      bunchedIds.push(plan.guestId);
    }
    arrivalAtMs = Math.max(previous, arrivalAtMs);
    previous = arrivalAtMs;
    previousParty = plan.partyId ?? null;
    return { ...plan, arrivalAtMs };
  });
  app.store.commit(
    { ...snapshot, service: { ...snapshot.service, plans: nextPlans } },
    { commandId: "qa.store-showcase.lively-arrivals", expectedRevision: app.store.revision },
  );
  timer.armGuestArrivals({ plans: nextPlans.filter((plan) => !arrived.has(plan.guestId)) });
  return bunchedIds;
}

const MOVING_GUEST_STATES = new Set(["MOVING_TO_SEAT", "MOVING_TO_EXIT"]);

/**
 * Holds the clock once the room is lively: steps on in small skips until nobody is walking (so no guest is
 * frozen mid-stride), then pauses the loop clock the way the hearth shot does. The room keeps drawing (idle
 * habits, chatter) and the HUD timer stays where it is.
 */
async function holdLivelyRoom(root, app) {
  const loop = app.simulationLoop;
  if (!loop?.fastForwardTo) return { held: false };
  const walking = () => (app.store.getSnapshot().service?.guests ?? []).some((guest) => MOVING_GUEST_STATES.has(guest.state));
  for (let step = 0; step < 24 && walking(); step += 1) {
    await loop.fastForwardTo(loop.clock.simulationTimeMs + 250);
    await wait(root, 60);
  }
  loop.clock.pause();
  // Let the arrival lines and the first habits draw before the capture.
  await wait(root, 1_200);
  const guests = app.store.getSnapshot().service?.guests ?? [];
  return {
    held: true,
    walking: guests.filter((guest) => MOVING_GUEST_STATES.has(guest.state)).length,
    seated: seatedCount(app),
    guests: guests.length,
  };
}

/** &cookAt=regular: stand the cook beside the first seated regular, so the regular greets the cook by name. */
function standByRegular(app) {
  const snapshot = app.store.getSnapshot();
  const regularIds = new Set((snapshot.service?.plans ?? []).filter((plan) => plan.guestKind === GUEST_KIND.REGULAR).map((plan) => plan.guestId));
  const guest = (snapshot.service?.guests ?? []).find((candidate) => regularIds.has(candidate.guestId) && candidate.seatId);
  const seat = (app.hub.mapDefinition?.navigation?.seatPoints ?? []).find((point) => point.seatId === guest?.seatId);
  if (!seat) return false;
  const world = navigationPointToWorld(seat);
  for (const [dx, dy] of [[0, 34], [-24, 30], [24, 30], [0, -30]]) {
    try {
      app.hub.setPlayerPosition(world.x + dx, world.y + dy);
      return true;
    } catch {
      // Blocked by furniture; try the next spot.
    }
  }
  return false;
}

const SEATED_STATES = new Set(["SEATED", "ORDERING", "MEAL_REACTION"]);

function seatedCount(app) {
  return (app.store.getSnapshot().service?.guests ?? [])
    .filter((guest) => guest.seatId && SEATED_STATES.has(guest.state)).length;
}

async function fillRoom(root, app, target) {
  const loop = app.simulationLoop;
  if (!loop?.fastForwardTo) return seatedCount(app);
  for (let step = 0; step < 180 && seatedCount(app) < target; step += 1) {
    if (app.store.runtimePhase !== "SERVICE") break;
    await loop.fastForwardTo(loop.clock.simulationTimeMs + 500);
    await wait(root, 80);
  }
  await wait(root, 2_500);
  return seatedCount(app);
}

// The lively room fills from the bunched arrivals: skip ahead until most of them sit, or until every one of them
// has come in and nobody is still walking to a seat (a small menu turns some away), so the first guests do not
// wait long enough to leave angry.
async function fillLivelyRoom(root, app, bunchedIds) {
  const loop = app.simulationLoop;
  if (!loop?.fastForwardTo) return seatedCount(app);
  const target = Math.min(LIVELY_SEATED, Math.max(1, bunchedIds.length));
  // Every bunched guest has arrived by then (a guest the menu cannot serve is turned away at the door).
  const allArrivedMs = loop.clock.simulationTimeMs + 600 + bunchedIds.length * LIVELY_ARRIVAL_GAP_MS + 500;
  const settled = () => loop.clock.simulationTimeMs >= allArrivedMs &&
    !(app.store.getSnapshot().service?.guests ?? []).some((guest) => guest.state === "MOVING_TO_SEAT");
  for (let step = 0; step < 60 && seatedCount(app) < target && !settled(); step += 1) {
    if (app.store.runtimePhase !== "SERVICE") break;
    await loop.fastForwardTo(loop.clock.simulationTimeMs + 500);
    await wait(root, 80);
  }
  await wait(root, 1_500);
  return seatedCount(app);
}

// Plays one sale's presentation at a seated guest's seat, without a real sale (no state changes).
function scheduleShowcaseSale(root, app) {
  const snapshot = app.store.getSnapshot();
  const seatPoints = app.hub.mapDefinition?.navigation?.seatPoints ?? [];
  const order = (snapshot.service?.orders ?? []).find((candidate) => candidate.state === "ACTIVE");
  const guest = (snapshot.service?.guests ?? []).find((candidate) => candidate.guestId === order?.guestId);
  const seat = seatPoints.find((point) => point.seatId === guest?.seatId);
  if (!order || !seat) return null;
  const params = new URL(root.defaultView.location.href).searchParams;
  const lead = Number(params.get("juiceLead") ?? 0);
  const every = Number(params.get("juiceEvery") ?? 0);
  // &arcHold=<ticks>: the cook stands at the guest's table and every plate is held that many render ticks
  // into its flight from the cook's head to the table (the capture renderer is too slow to catch it).
  const arcHold = params.get("arcHold");
  if (arcHold !== null) {
    const world = navigationPointToWorld(seat);
    for (const [dx, dy] of [[-30, 30], [30, 30], [0, 36], [0, -30]]) {
      try {
        app.hub.setPlayerPosition(world.x + dx, world.y + dy);
        break;
      } catch {
        // Blocked by furniture; try the next spot.
      }
    }
    const renderer = app.hub.scene?._renderer ?? app.hub.scene;
    if (renderer) renderer.qaShapeAgeHold = Math.max(0, Number(arcHold) || 0);
  }
  const play = () => {
    // In real play the order bubble goes away when the dish is delivered and the guest reacts;
    // draw this guest that way too (presentation only, the order stays in the state).
    app.hub.presentationServedGuestIds?.add(order.guestId);
    app.presentSale({
      guestId: order.guestId,
      recipeId: order.recipeId,
      priceG: 26,
      cookJudgment: "SUCCESS",
      reputationDelta: 2,
      guestKind: "hurried",
    }, app.simulationLoop?.clock.simulationTimeMs ?? 0, navigationPointToWorld(seat), seat.facing ?? null);
    if (every > 0) root.defaultView.setTimeout(play, every);
  };
  root.defaultView.setTimeout(play, Math.max(0, lead));
  return order.guestId;
}

async function setUpScene({ root, app, scene }) {
  if (scene === "legacy") {
    // Title screen as a returning player sees it: renown, next unlock and the perk picker.
    app.legacyProgress = { ...emptyLegacyProgress(), renown: 34, runs: 3, victories: 1, selectedPerkId: "perk.regulars" };
    app.renderLegacyPicker();
    return { scene };
  }
  root.querySelector("#btn-start")?.click();
  for (let tries = 0; tries < 50 && root.querySelector("#screen-room")?.classList.contains("hidden"); tries += 1) {
    await wait(root, 100);
  }
  await wait(root, 400);
  // A new save opens with the "Before you start" guide; close it the way a player would.
  for (let tries = 0; tries < 20; tries += 1) {
    const overlay = root.querySelector("#onboarding-overlay");
    if (!overlay || overlay.classList.contains("hidden")) break;
    root.querySelector("#btn-onboarding-close")?.click();
    await wait(root, 150);
  }
  // Store shots stay clean: first-day hints are turned off unless &hints=1 asks for them
  // (used for onboarding evidence shots). The flag lives in settings storage, not the save.
  // The room (and its hub) exists once the game has started, so hold the light only now.
  const daylight = showcaseDaylight(root);
  if (daylight !== null && app.hub) app.hub.presentationDaylight = daylight;
  const keepHints = new URLSearchParams(root.defaultView?.location?.search ?? "").get("hints") === "1";
  if (!keepHints) app.onboardingHints?.skipAll();
  showcaseSeason(root, app);
  if (scene === "title") {
    await wait(root, 600);
    return { scene, hints: keepHints };
  }
  if (scene === "incident" || scene === "treasure" || scene === "result" || scene === "map") return showRogueliteScene({ root, app, scene });
  if (scene === "run") return showMidRunHud({ root, app });
  if (scene === "delivery") return showDeliveryScene({ root, app });
  const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
  app.hub.openPanel(board);
  await wait(root, 60);
  if (scene === "board") {
    // ?walkouts=N&ruleLevel=L: 동네 인심과 도전 판매 규칙 줄을 보여 주는 게시판(표시 전용, 저장은 그대로).
    // ?lastDay=1: 14일차 아침(빚이 남은 채)의 게시판. 마지막 상환 기회 안내 줄을 본다(표시 전용).
    const walkouts = showcaseWalkouts(root);
    const challenge = Number(new URLSearchParams(root.defaultView?.location?.search ?? "").get("ruleLevel") ?? 0);
    const lastDay = new URLSearchParams(root.defaultView?.location?.search ?? "").get("lastDay") === "1";
    if (walkouts > 0 || challenge > 0 || lastDay) {
      showcaseBoardRules(app, { walkouts, challenge, lastDay });
      app.hub.closePanel({ returnFocus: false });
      app.hub.openPanel(board);
      await wait(root, 60);
    }
    return { scene, phase: app.store.runtimePhase, walkouts, challenge, lastDay };
  }
  if (scene === "buy") return showBuyScene({ root, app });

  // Growth scenes: buy the decor the starting cash allows with the board's own buttons.
  // r12-growth: &growth=early|mid|late (scene=upgraded) shows the same lively room at three points of a run:
  // early is the day-1 room (nothing bought, renown 0: cobwebs and dust), mid has a few things and renown 1,
  // late (the default) has every facility, decor and renown tier. Early and mid buy nothing; the rest is a
  // render-only preview placed quietly (no reveal sparkles in the shot).
  const growthStage = scene === "upgraded" ? (searchParam(root, "growth") ?? "late") : null;
  let boughtDecor = [];
  if ((scene === "upgraded" && growthStage === "late") || scene === "upgrade-board" || scene === "upgrade-reveal") {
    boughtDecor = await buyAffordableDecor(root, app);
  }
  if (scene === "upgrade-reveal") {
    // The moment after closing the board: what was just bought pops in with sparkles, one after another, each
    // with its name tag, and the camera looks over. &renown=N adds the first N renown tiers to the same moment
    // (render-only preview); &revealAt=<ms> waits that long after closing before the page reports ready, and
    // &revealTicks=<n> instead stops drawing n frames after closing, so a slow capture renderer holds the moment.
    const renown = Math.max(0, Math.min(3, Number(searchParam(root, "renown") ?? 0) || 0));
    if (renown > 0) app.hub.growthPreview = ["renown.1", "renown.2", "renown.3"].slice(0, renown);
    await wait(root, 120);
    app.hub.setPlayerPosition(...hallTopViewPoint(app));
    app.hub.closePanel({ returnFocus: false });
    const revealTicks = searchParam(root, "revealTicks");
    if (revealTicks !== null) {
      const renderer = app.hub.scene?._renderer ?? app.hub.scene;
      const count = Math.max(1, Number(revealTicks) || 1);
      // Count from the first reveal, not from the close: the board's closing slide takes a few frames.
      // The capture renderer can draw only a few frames a second, so wait by time, not by tries.
      const deadline = Date.now() + 110000;
      while (Date.now() < deadline && !(renderer?._revealLabels?.length > 0)) await wait(root, 50);
      const start = renderer?._renderTick ?? 0;
      while (Date.now() < deadline && (renderer?._renderTick ?? count) - start < count) await wait(root, 50);
      app.hub.stop();
      return { scene, phase: app.store.runtimePhase, boughtDecor, renown, revealTicks: count };
    }
    await wait(root, Math.max(0, Number(searchParam(root, "revealAt") ?? 320) || 0));
    return { scene, phase: app.store.runtimePhase, boughtDecor, renown };
  }
  if (scene === "upgrade-board") {
    // Scroll the board to the facility and decor rows.
    const facilityList = root.querySelector("#panel-body .facility-card")?.closest("ul");
    facilityList?.previousElementSibling?.scrollIntoView({ block: "start" });
    await wait(root, 120);
    return { scene, phase: app.store.runtimePhase, boughtDecor };
  }
  if (scene === "upgraded") {
    // Rest of a late-run tavern: draw the facilities and decor not bought yet as a render-only
    // preview (hub.growthPreview). Game state keeps only what the buttons bought.
    app.hub.growthPreview = SHOWCASE_GROWTH_STAGES[growthStage] ?? SHOWCASE_GROWTH_STAGES.late;
    app.hub.growthPreviewQuiet = true;
  }

  // Buy what the unlocked dishes need for a few servings each, cheapest dishes first,
  // so the room fills with orders. Market buttons are drawn in market.offers order.
  const planning = app.store.getSnapshot();
  const recipes = planning.recipes.unlockedRecipeIds
    .map((recipeId) => planning.recipes.definitions.find((definition) => definition.recipeId === recipeId))
    .filter(Boolean);
  for (const recipe of recipes) {
    for (const requirement of recipe.ingredientRequirements ?? []) {
      const snapshot = app.store.getSnapshot();
      const offerIndex = snapshot.market.offers.findIndex((offer) =>
        offer.ingredientId === requirement.ingredientId && offer.availableQuantity > 0);
      if (offerIndex < 0) continue;
      const offer = snapshot.market.offers[offerIndex];
      const quantity = Math.min(offer.availableQuantity, requirement.quantity * 4);
      if (snapshot.economy.cashG - offer.unitPriceG * quantity < 40) continue;
      const button = root.querySelectorAll('[data-board-action="market-buy"]')[offerIndex];
      const input = button?.closest("li")?.querySelector(".panel-qty-input");
      if (!button || button.disabled || !input) continue;
      input.value = String(quantity);
      button.click();
      await wait(root, 40);
    }
  }
  const stocked = app.store.getSnapshot();
  const cashAfterBuying = stocked.economy.cashG;
  // Plan what the stock can cook, sharing ingredients between dishes in menu order.
  const remaining = unreservedIngredientCounts(stocked.inventory);
  const rows = [...root.querySelectorAll("#panel-body .panel-list li")]
    .filter((row) => row.querySelector(".panel-qty-input") && row.querySelector('input[type="checkbox"]'));
  stocked.recipes.unlockedRecipeIds.forEach((recipeId, index) => {
    const recipe = stocked.recipes.definitions.find((definition) => definition.recipeId === recipeId);
    // &flow=close plans a single dish so one cooked and served order sells the day out.
    const quantity = searchParam(root, "flow") === "close"
      ? (index === 0 ? Math.min(1, servingsFromStock(recipe, remaining)) : 0)
      : Math.min(4, servingsFromStock(recipe, remaining));
    for (const requirement of recipe?.ingredientRequirements ?? []) {
      remaining.set(requirement.ingredientId, (remaining.get(requirement.ingredientId) ?? 0) - requirement.quantity * quantity);
    }
    const row = rows[index];
    if (!row) return;
    const checkbox = row.querySelector('input[type="checkbox"]');
    const qty = row.querySelector(".panel-qty-input");
    checkbox.checked = quantity > 0;
    qty.value = String(quantity);
    checkbox.dispatchEvent(new root.defaultView.Event("change"));
    qty.dispatchEvent(new root.defaultView.Event("input"));
  });
  if (scene === "storage") {
    app.hub.closePanel({ returnFocus: false });
    // &station=counter opens the pass instead (panel placement evidence). Either way the cook first walks up to
    // the station's approach tile, where a player stands when its panel opens.
    const semantic = searchParam(root, "station") === "counter" ? "counter" : "storage";
    const storage = app.hub.zonePresentations.find((zone) => zone.semantic === semantic);
    const approach = (app.hub.mapDefinition?.navigation?.approachPoints ?? [])
      .find((point) => point.pointId === `approach.${storage.zoneId}`);
    if (approach) {
      app.hub.setPlayerPosition(approach.tileX * 32 + approach.offsetX, approach.tileY * 32 + approach.offsetY);
      app.hub.closePanel({ returnFocus: false });
    }
    app.hub.openPanel(storage);
    await wait(root, 300);
    return { scene, phase: app.store.runtimePhase, cashAfterBuying };
  }
  const menuConfirmed = click(root, '[data-board-action="menu-confirm"]');
  await wait(root, 60);
  // &scene=menu: 메뉴 확정 직후의 도장 연출(확정된 줄의 초록 도장, 빛나는 영업 시작 버튼). &freezeFx로 멈춰 찍는다.
  if (scene === "menu") return showMenuConfirmScene({ root, app, menuConfirmed });
  const serviceStarted = click(root, '[data-board-action="service-start"]');
  await wait(root, 60);
  const room = scene === "service" || scene === "serve" || scene === "hearth";
  const lively = serviceStarted && ((scene === "service" && searchParam(root, "failFx") === null && searchParam(root, "flow") === null) || scene === "upgraded");
  const dressedGuests = (room || lively) && serviceStarted ? dressShowcaseGuests(app) : 0;
  const bunchedIds = lively ? bunchShowcaseArrivals(app) : [];
  const bunchedGuests = bunchedIds.length;
  app.hub.closePanel({ returnFocus: false });
  // &panel=ledger scrolls the side log to today's ledger (layout QA at small windows). It is done
  // here and again at the end, because slow renderers may be captured before the room has filled.
  scrollSidePanel(root);

  // The camera follows the cook, so step into the dining room among the seats first; the
  // capture may fire before the wait below ends.
  // Stand just below the middle table of the top row so the wall, hearth and both table rows show.
  const seats = (app.hub.mapDefinition?.navigation?.seatPoints ?? []).map(navigationPointToWorld);
  if (room && seats.length > 0) {
    const x = seats.reduce((sum, seat) => sum + seat.x, 0) / seats.length;
    const y = Math.min(...seats.map((seat) => seat.y)) + 32;
    app.hub.setPlayerPosition(x, y);
    await wait(root, 300);
  }
  if (scene === "upgraded" && seats.length >= 6) {
    app.hub.setPlayerPosition(...hallTopViewPoint(app));
    await wait(root, 300);
  }
  // &flow=fast|close shows the service flow button: fast-forwarding through a quiet gap, or ready to close.
  const flowMoment = scene === "service" ? searchParam(root, "flow") : null;
  if (flowMoment) {
    const flow = await showServiceFlow({ root, app, moment: flowMoment });
    scrollSidePanel(root);
    return { scene, flow, phase: app.store.runtimePhase, serviceStarted, menuConfirmed };
  }
  // The software renderer used for captures runs the day slowly, so skip ahead half a second at a
  // time until several guests are seated at once, then give their arrival lines a moment.
  // A guest-life moment needs an order with patience left after the cook, so it cooks for the first guest.
  const lifeFirst = scene === "hearth" && ["favorite", "leave"].includes(searchParam(root, "life"));
  // The order-failure shot also takes the first guest, before a long skip ahead runs other orders out.
  const failFirst = scene === "service" && searchParam(root, "failFx") !== null;
  const seatedGuests = lively
    ? await fillLivelyRoom(root, app, bunchedIds)
    : room ? await fillRoom(root, app, lifeFirst || failFirst ? 1 : 4) : null;
  const afterFillMs = app.simulationLoop?.clock.simulationTimeMs ?? null;
  // &stand=fireplace moves the cook in front of the dining-room fireplace (lighting QA: its warm light on a character).
  if (room && searchParam(root, "stand") === "fireplace") {
    for (const [tx, ty] of [[21, 4.7], [21, 5.2], [20.5, 5.6], [21, 6]]) {
      try {
        app.hub.setPlayerPosition(tx * 32, ty * 32);
        break;
      } catch {
        // That spot is blocked by furniture; try the next one.
      }
    }
    await wait(root, 400);
  }
  // Let real guests walk in, sit and order.
  // Wait until a few guests have sat down and ordered (or give up after a minute).
  // The hearth only needs one order to cook, and the order-failure shot one waiting guest.
  const ordersWanted = scene === "hearth" || failFirst ? 1 : lively ? Math.max(1, Math.min(3, seatedGuests ?? 0)) : 3;
  for (let waited = 0; waited < 60_000; waited += 500) {
    if (Number(root.querySelector("#hud-order-count")?.textContent) >= ordersWanted) break;
    await wait(root, 500);
  }
  let livelyRoom = null;
  const afterOrdersMs = app.simulationLoop?.clock.simulationTimeMs ?? null;
  if (lively) {
    const habits = searchParam(root, "habits");
    const renderer = app.hub.scene?._renderer ?? app.hub.scene;
    // The capture renderer draws only a few frames a second, so a natural habit cycle rarely lands in the shot:
    // hold the special guests' habits at their clearest moment (&habits=show holds every seated guest's).
    // r12-chars: &habits=eat holds every seated guest mid-bite (spoon to mouth, chewing) to check the eating gesture.
    if (renderer) renderer.qaShowHabits = habits === "show" ? "all" : habits === "eat" ? "eat" : "kinds";
    if (searchParam(root, "cookAt") === "regular") standByRegular(app);
    livelyRoom = { ...(await holdLivelyRoom(root, app)), afterFillMs, afterOrdersMs };
  }
  let cook = null;
  if (scene === "hearth") cook = await showHearthCook({ root, app });
  const lifeMoment = scene === "hearth" ? searchParam(root, "life") : null;
  const life = lifeMoment ? await showLifeMoment({ root, app, moment: lifeMoment }) : null;
  // &arcHold also plays the sale in the lively service room, which gets ready faster than the serve scene.
  const servedGuestId = scene === "serve" || (scene === "service" && searchParam(root, "arcHold") !== null)
    ? scheduleShowcaseSale(root, app) : null;
  const failure = scene === "service" && searchParam(root, "failFx") !== null ? await showOrderFailure({ root, app }) : null;
  // &juiceAfter=<ms> waits that long after the sale before reporting ready, so a capture shows what
  // follows the popups (the guest's reaction line coming back).
  const juiceAfter = Number(new URL(root.defaultView.location.href).searchParams.get("juiceAfter") ?? 0);
  if (servedGuestId && juiceAfter > 0) await wait(root, juiceAfter);
  scrollSidePanel(root);
  return {
    scene,
    cook,
    life,
    servedGuestId,
    failure,
    phase: app.store.runtimePhase,
    boughtDecor,
    cashAfterBuying,
    menuConfirmed,
    serviceStarted,
    dressedGuests,
    bunchedGuests,
    seatedGuests,
    livelyRoom,
    simulationTimeMs: app.simulationLoop?.clock.simulationTimeMs ?? null,
    loopRunning: app.simulationLoop?.running ?? null,
    clockPaused: app.simulationLoop?.clock.paused ?? null,
    activeOrders: Number(root.querySelector("#hud-order-count")?.textContent ?? 0),
    panelScrollTop: root.querySelector(".operations-panel")?.scrollTop ?? null,
  };
}

const NAMED_DAYLIGHT = Object.freeze({ morning: 0, afternoon: 0.25, evening: 0.62, dusk: 0.82, night: 1 });

function showcaseDaylight(root) {
  const value = searchParam(root, "daylight");
  if (value === null || value === "") return null;
  if (value in NAMED_DAYLIGHT) return NAMED_DAYLIGHT[value];
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : null;
}

function searchParam(root, name) {
  return new URL(root.defaultView.location.href).searchParams.get(name);
}

function scrollSidePanel(root) {
  const panelTarget = searchParam(root, "panel");
  if (!panelTarget) return;
  const target = root.querySelector(`#hud-${panelTarget}`);
  const panel = target?.closest(".operations-panel");
  if (target && panel) panel.scrollTop = Math.max(0, target.offsetTop - panel.clientHeight / 3);
}

// Skips ahead through the day until the flow button offers fast-forward over a long quiet gap (and
// presses it, as a player would) or offers to close up. Real guests come, order, time out and leave.
async function showServiceFlow({ root, app, moment }) {
  const loop = app.simulationLoop;
  if (!loop?.fastForwardTo || typeof app.currentServiceFlow !== "function") return { moment, ready: false };
  const sale = moment === "close" ? await cookAndServeOne({ root, app }) : null;
  let last = null;
  for (let step = 0; step < 480; step += 1) {
    if (app.store.runtimePhase !== "SERVICE") break;
    const flow = app.currentServiceFlow();
    if (flow) last = { elapsedMs: flow.elapsedMs, remainingArrivals: flow.remainingArrivals, activeOrderCount: flow.activeOrderCount, nonExitedGuestCount: flow.nonExitedGuestCount, sellableSlotCount: flow.sellableSlotCount };
    if (moment === "fast" && flow?.canFastForward && flow.nextArrivalInMs >= 7_000) {
      app.hub.render();
      const pressed = click(root, "#btn-service-flow");
      await wait(root, 120);
      return { moment, ready: true, pressed, timeScale: loop.timeScale, nextArrivalInMs: flow.nextArrivalInMs };
    }
    if (moment === "close" && flow?.closeReason) {
      app.hub.render();
      await wait(root, 400);
      const shown = { moment, ready: true, sale, closeReason: flow.closeReason, remainingArrivals: flow.remainingArrivals };
      if (searchParam(root, "flowPress") !== "1") return shown;
      // &flowPress=1 then presses it and waits for the day's settlement (evidence that closing really ends the day).
      const pressedAtMs = loop.clock.simulationTimeMs;
      const pressed = click(root, "#btn-service-flow");
      for (let waited = 0; waited < 10_000 && !root.querySelector("#settlement-overlay:not(.hidden)"); waited += 100) {
        await wait(root, 100);
      }
      // r11-craft: &closeBeat=<ms> holds the day-close beat (sign flip, coins into the ledger) that far in.
      const closeBeat = searchParam(root, "closeBeat");
      const beatHeld = closeBeat !== null ? Boolean(app.settlementOverlay?.holdDayCloseBeat?.(Number(closeBeat) || 0)) : null;
      // Without it the shot shows the settlement itself, so let the beat play out first.
      for (let waited = 0; closeBeat === null && waited < 4_000 && app.settlementOverlay?.closingBeat; waited += 100) {
        await wait(root, 100);
      }
      return {
        ...shown,
        pressed,
        pressedAtMs,
        beatHeld,
        phaseAfter: app.store.runtimePhase,
        sealedDays: app.store.getSnapshot().campaign?.canonicalDayResults?.length ?? null,
        settlementShown: Boolean(root.querySelector("#settlement-overlay:not(.hidden)")),
        status: root.querySelector("#hud-action-status")?.textContent ?? null,
      };
    }
    await loop.fastForwardTo(loop.clock.simulationTimeMs + 500);
    await wait(root, 40);
  }
  return { moment, ready: false, sale, last };
}

// Cooks the first order at the hearth and serves it, as a player would (used by &flow=close).
async function cookAndServeOne({ root, app }) {
  const loop = app.simulationLoop;
  const now = () => loop.clock.simulationTimeMs;
  const activeOrder = () => app.store.getSnapshot().service.orders.find((order) => order.state === "ACTIVE") ?? null;
  for (let tries = 0; tries < 200 && !activeOrder(); tries += 1) {
    await loop.fastForwardTo(now() + 500);
    await wait(root, 40);
  }
  const order = activeOrder();
  if (!order) return { ok: false, step: "order" };
  const stove = app.hub.zonePresentations.find((zone) => zone.semantic === "stove");
  app.hub.setPlayerPosition(stove.x + stove.w + 22, stove.y + stove.h + 14);
  app.hub.closePanel({ returnFocus: false });
  app.hub.openPanel(stove);
  await wait(root, 80);
  click(root, '[data-service-action="cook-start"]');
  await wait(root, 120);
  const timingCook = app.store.getSnapshot().service.timingCook;
  if (timingCook?.state !== "RUNNING_ESCROW") return { ok: false, step: "cook-start" };
  await loop.fastForwardTo(timingCook.targetAtMs);
  await wait(root, 40);
  click(root, '[data-service-action="cook-complete"]');
  await wait(root, 160);
  app.hub.closePanel({ returnFocus: false });
  const guest = app.store.getSnapshot().service.guests.find((candidate) => candidate.guestId === order.guestId);
  const seat = (app.hub.mapDefinition?.navigation?.seatPoints ?? []).find((point) => point.seatId === guest?.seatId);
  const approach = (app.hub.mapDefinition?.navigation?.approachPoints ?? [])
    .find((point) => point.pointId === `approach.${seat?.tableId}`);
  if (!approach) return { ok: false, step: "table" };
  const standAt = navigationPointToWorld(approach);
  app.hub.setPlayerPosition(standAt.x, standAt.y);
  await wait(root, 120);
  app.hub.routeInteractionAction();
  await wait(root, 200);
  const served = !app.store.getSnapshot().service.orders.some((candidate) => candidate.orderId === order.orderId && candidate.state === "ACTIVE");
  return { ok: served, orderId: order.orderId };
}

async function showMenuConfirmScene({ root, app, menuConfirmed }) {
  await wait(root, 80);
  // ── r11 &lastDay=1: 메뉴를 확정한 14일차 아침(빚 640G 남음). 영업 시작 앞의 "갚고 시작" 안내를 본다(표시 전용). ──
  if (searchParam(root, "lastDay") === "1") {
    showcaseBoardRules(app, { walkouts: 0, challenge: 0, lastDay: true });
    const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
    app.hub.closePanel({ returnFocus: false });
    app.hub.openPanel(board);
    await wait(root, 80);
  }
  const start = root.querySelector('[data-board-action="service-start"]');
  start?.scrollIntoView({ block: "end" });
  const value = searchParam(root, "freezeFx");
  let frozen = 0;
  if (value !== null) {
    const atMs = Math.max(0, Number(value) || 0);
    for (const animation of root.getAnimations?.() ?? []) {
      const target = animation.effect?.target;
      if (!target?.closest?.(".is-menu-stamped, .is-ready-glow")) continue;
      animation.pause();
      animation.currentTime = atMs;
      frozen += 1;
    }
  }
  return { scene: "menu", menuConfirmed, stamped: root.querySelectorAll(".is-menu-stamped").length, frozen };
}

function nextFrame(root) {
  const win = root.defaultView;
  return new Promise((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
}

/** Pauses the CSS animations under container whose target passes keep, atMs into each (QA shots only). */
function holdAnimations(container, keep, atMs) {
  let held = 0;
  for (const animation of container?.getAnimations?.({ subtree: true }) ?? []) {
    const target = animation.effect?.target;
    if (!target || !keep(target)) continue;
    animation.pause();
    animation.currentTime = atMs;
    held += 1;
  }
  return held;
}

// &freezeFx=<ms>: hold the gather/cook effects that far in so a capture lands mid-effect (QA only).
const FREEZABLE_FX = ".cook-pot-scene, .cook-result, .craft-fx-layer, .stock-chip";

function freezeCraftEffects(root) {
  const value = searchParam(root, "freezeFx");
  if (value === null) return 0;
  const atMs = Math.max(0, Number(value) || 0);
  let frozen = 0;
  for (const animation of root.getAnimations?.() ?? []) {
    if (!animation.effect?.target?.closest?.(FREEZABLE_FX)) continue;
    animation.pause();
    animation.currentTime = atMs;
    frozen += 1;
  }
  return frozen;
}

// Cooks the first order at the hearth the way a player would. Without &cookResult the clock holds with the
// needle just before the best moment (inside the perfect zone), which is the hearth store shot.
async function showHearthCook({ root, app }) {
  const loop = app.simulationLoop;
  const stove = app.hub.zonePresentations.find((zone) => zone.semantic === "stove");
  // Stand beside the hearth (not in front of it) so the camera shows it working behind the panel.
  app.hub.setPlayerPosition(stove.x + stove.w + 22, stove.y + stove.h + 14);
  app.hub.closePanel({ returnFocus: false });
  app.hub.openPanel(stove);
  await wait(root, 80);
  // r11-craft: &hop=<ms> (with world=1) holds the ingredients flying from the storage shelf into the pot.
  const hop = searchParam(root, "hop");
  const stationFx = (app.hub.scene?._renderer ?? app.hub.scene)?._stationFx ?? null;
  if (hop !== null && stationFx) stationFx.holdHopAt = Number(hop) || 0;
  // r13-craft: &carry=<0..1> (with world=1) holds the cook carrying the ingredients from the storage (0.6: on
  // the way back with the bundle).
  const carry = searchParam(root, "carry");
  if (carry !== null && stationFx) stationFx.holdCarryAt = Number(carry) || 0;
  const started = click(root, '[data-service-action="cook-start"]');
  await wait(root, 120);
  const timingCook = app.store.getSnapshot().service.timingCook;
  if (!started || timingCook?.state !== "RUNNING_ESCROW" || !loop?.fastForwardTo) {
    return { started, state: timingCook?.state ?? null };
  }
  // Hold the clock first: the software renderer's slow frames would otherwise carry the needle on.
  loop.clock.pause();
  const result = searchParam(root, "cookResult");
  if (result === "perfect") {
    await loop.fastForwardTo(timingCook.targetAtMs);
    await wait(root, 40);
    click(root, '[data-service-action="cook-complete"]');
  } else if (result === "burnt") {
    // Taking it out long after the best moment burns it (the domain judges it a failure).
    await loop.fastForwardTo(timingCook.failureAtMs);
    await wait(root, 40);
    click(root, '[data-service-action="cook-complete"]');
  } else {
    await loop.fastForwardTo(timingCook.targetAtMs - Math.round(timingCook.successWindowMs * 0.4));
  }
  await wait(root, 160);
  const frozen = freezeCraftEffects(root);
  // &world=1 closes the panel so the capture shows the hearth working in the room (glow, steam, timing bar).
  if (searchParam(root, "world") === "1") {
    app.hub.closePanel({ returnFocus: false });
    await wait(root, 400);
  }
  const after = app.store.getSnapshot().service.timingCook;
  return { started, result: result ?? "running", state: after?.state ?? null, judgment: after?.judgment ?? null, frozen };
}

// &life=favorite|leave|angry|walk (QA only, with scene=hearth&cookResult=perfect): after the cook, plays one guest
// moment in the room and stops drawing &lifeTicks frames later so the capture holds it mid-motion.
// favorite serves the dish to the first guest (on the showcase day a regular ordering their favourite: hop,
// hearts); leave serves it and skips the meal so the guest walks out happy (wave, coins on the table); angry lets
// another order run out of patience (shake, steam, stomping walk). These are real serves and timeouts in a
// showcase day; the clock then holds so the guest stays in view while the room keeps drawing. walk has the cook
// carry the dish off to the right (step bob, dust, lean).
async function showLifeMoment({ root, app, moment }) {
  const loop = app.simulationLoop;
  const renderer = app.hub.scene?._renderer ?? app.hub.scene;
  const seatPoints = app.hub.mapDefinition?.navigation?.seatPoints ?? [];
  const ticks = Number(searchParam(root, "lifeTicks") ?? 20);
  const now = () => loop.clock.simulationTimeMs;
  const guestById = (guestId) => app.store.getSnapshot().service.guests.find((guest) => guest.guestId === guestId) ?? null;
  const waitTicks = async (count) => {
    const start = renderer._renderTick;
    for (let tries = 0; tries < 400 && renderer._renderTick - start < count; tries += 1) await wait(root, 16);
  };
  // Stand at the table's approach point so the camera shows the guest.
  const standAtTable = (seat) => {
    const point = (app.hub.mapDefinition?.navigation?.approachPoints ?? []).find((candidate) => candidate.pointId === `approach.${seat?.tableId}`);
    if (point) app.hub.setPlayerPosition(navigationPointToWorld(point).x, navigationPointToWorld(point).y);
  };
  const waitFor = async (predicate, stepMs) => {
    for (let tries = 0; tries < 80 && !predicate(); tries += 1) {
      await loop.fastForwardTo(now() + stepMs);
      await wait(root, 60);
    }
    return predicate();
  };
  app.hub.closePanel({ returnFocus: false });
  // The hearth shot holds the clock; the guest moments need it running (serving checks it too).
  loop.clock.resume();
  let snapshot = app.store.getSnapshot();
  const result = { moment };
  if (moment === "walk") {
    // The cook walks off to the right with the finished dish held up, as a held arrow key does.
    const view = root.defaultView;
    // Start in the dining room, below the first row of tables.
    const firstSeat = seatPoints.find((point) => app.store.getSnapshot().service.guests.some((guest) => guest.seatId === point.seatId)) ?? seatPoints[0];
    standAtTable(firstSeat);
    // Let the dish finish rising out of the pot onto the cook's head first.
    await waitTicks(24);
    view.dispatchEvent(new view.KeyboardEvent("keydown", { code: "KeyD", key: "d", bubbles: true }));
    await waitTicks(ticks);
    app.hub.stop();
    view.dispatchEvent(new view.KeyboardEvent("keyup", { code: "KeyD", key: "d", bubbles: true }));
    return { ...result, ok: true };
  }
  if (moment === "angry") {
    const carried = snapshot.inventory.completedDishes.find((dish) => dish.dishId === snapshot.service.carriedDishId);
    const order = snapshot.service.orders
      .filter((candidate) => candidate.state === "ACTIVE" && candidate.recipeId !== carried?.recipeId)
      .sort((a, b) => (a.createdAtMs + a.patienceRemainingMs) - (b.createdAtMs + b.patienceRemainingMs))[0];
    if (!order) return { ...result, ok: false };
    standAtTable(seatPoints.find((point) => point.seatId === guestById(order.guestId)?.seatId));
    await loop.fastForwardTo(Math.max(now(), order.createdAtMs + order.patienceRemainingMs - 400));
    loop.clock.resume();
    // Small steps so the room sees the angry reaction before the guest gets up.
    const left = await waitFor(() => guestById(order.guestId)?.state === "MOVING_TO_EXIT", 60);
    // Hold the guest a few steps from the seat while the room keeps drawing.
    loop.clock.pause();
    await loop.fastForwardTo(now() + 450);
    await waitTicks(ticks);
    app.hub.stop();
    return { ...result, ok: left, guestId: order.guestId };
  }
  const carried = snapshot.inventory.completedDishes.find((dish) => dish.dishId === snapshot.service.carriedDishId);
  const order = snapshot.service.orders.find((candidate) => candidate.state === "ACTIVE" && candidate.recipeId === carried?.recipeId);
  const guest = order ? guestById(order.guestId) : null;
  const seat = seatPoints.find((point) => point.seatId === guest?.seatId);
  if (!carried || !order || !seat) return { ...result, ok: false, carried: Boolean(carried) };
  standAtTable(seat);
  await wait(root, 120);
  app.hub.routeInteractionAction();
  await wait(root, 120);
  snapshot = app.store.getSnapshot();
  result.served = !snapshot.service.orders.some((candidate) => candidate.orderId === order.orderId && candidate.state === "ACTIVE");
  result.guestId = guest.guestId;
  if (moment === "leave") {
    // Let the room draw the happy reaction, then skip the meal.
    await waitTicks(30);
    loop.clock.resume();
    result.left = await waitFor(() => guestById(guest.guestId)?.state === "MOVING_TO_EXIT", 250);
    loop.clock.pause();
    await loop.fastForwardTo(now() + 250);
  }
  await waitTicks(ticks);
  app.hub.stop();
  return result;
}

// &failFx=<ms> (QA only, with scene=service): plays the order-failure presentation (the same call a timeout makes:
// dark cloud with an X, red puff, broken plate shards, the angry reputation line) over a seated guest who is
// waiting for food, then holds the clock that many ms in so the capture shows it mid-way. Presentation only:
// the order stays in the state.
async function showOrderFailure({ root, app }) {
  const loop = app.simulationLoop;
  const snapshot = app.store.getSnapshot();
  const seatPoints = app.hub.mapDefinition?.navigation?.seatPoints ?? [];
  const order = (snapshot.service?.orders ?? []).find((candidate) => candidate.state === "ACTIVE");
  const guest = (snapshot.service?.guests ?? []).find((candidate) => candidate.guestId === order?.guestId);
  const seat = seatPoints.find((point) => point.seatId === guest?.seatId);
  if (!loop || !order || !seat) return { ok: false };
  const atMs = Math.max(0, Number(searchParam(root, "failFx")) || 0);
  loop.clock.pause();
  app.presentOrderFailure({ guestId: guest.guestId, reputationDelta: -2 }, loop.clock.simulationTimeMs - atMs, navigationPointToWorld(seat));
  await wait(root, 400);
  return { ok: true, guestId: guest.guestId, atMs };
}

// Buys the first ingredient on the market so its icons fly into the storage row.
async function showBuyScene({ root, app }) {
  const button = root.querySelector('[data-board-action="market-buy"]');
  const input = button?.closest("li")?.querySelector(".panel-qty-input");
  if (!button || button.disabled || !input) return { scene: "buy", bought: false };
  input.value = "4";
  button.click();
  await wait(root, 140);
  const frozen = freezeCraftEffects(root);
  return { scene: "buy", bought: true, frozen };
}

// A sample adventurer haul (no state change): the reveal opens, then closes the way the OK button does,
// and the delivered ingredients fly to the storage station in the room.
async function showDeliveryScene({ root, app }) {
  const overlay = app.contractRevealOverlay;
  const sample = ["ingredient.cave_mushroom", "ingredient.glow_herb", "ingredient.crystal_salt"];
  overlay.revealDelayMs = 0;
  overlay.itemDelayMs = 0;
  overlay.open([{
    outcome: "SUCCESS",
    riskLabel: "",
    prepaidLostG: 0,
    lines: sample.map((ingredientId, index) => ({
      name: ingredientId,
      iconPath: INGREDIENT_ICON_PATH[ingredientId],
      quantity: 3 + index,
      quality: 60 + index * 10,
      gradeLabel: "",
      gradeColor: "#c99a3e",
    })),
  }]);
  await wait(root, 500);
  overlay.close();
  await wait(root, 120);
  const frozen = freezeCraftEffects(root);
  return { scene: "delivery", frozen };
}

/**
 * Where the growth shots stand: the gap between the two right tables of the top row, so the
 * camera shows the top wall (flower boxes, bench), the hearth chairs, lanterns and the rug.
 */
// r12-growth: what the room holds at three points of a run (scene=upgraded&growth=...).
const SHOWCASE_GROWTH_STAGES = Object.freeze({
  early: Object.freeze([]),
  mid: Object.freeze(["decor.gold_rug", "decor.window_flowers", "facility.hall_stage_1", "renown.1"]),
  late: Object.freeze(Object.keys(GROWTH_DECOR)),
});

function hallTopViewPoint(app) {
  const seats = (app.hub.mapDefinition?.navigation?.seatPoints ?? []).map(navigationPointToWorld);
  const topY = Math.min(...seats.map((seat) => seat.y));
  const topRow = seats.filter((seat) => seat.y === topY).sort((a, b) => a.x - b.x);
  return [(topRow[3].x + topRow[4].x) / 2, topY];
}

/** Presses each enabled decor button on the open board, cheapest first (board order). */
async function buyAffordableDecor(root, app) {
  const bought = [];
  for (let tries = 0; tries < 8; tries += 1) {
    const button = [...root.querySelectorAll('#panel-body [data-board-action^="decor:"]')].find((candidate) => !candidate.disabled);
    if (!button) break;
    const decorId = button.dataset.boardAction.slice("decor:".length);
    button.click();
    await wait(root, 80);
    if (app.tavernDecorSystem?.project(app.store.getSnapshot()).items.find((item) => item.decorId === decorId)?.owned) bought.push(decorId);
    else break;
  }
  return bought;
}

// A mid-run map (day 6-8) waiting for today's pick. Of a bold and a careful line through the
// earlier days, it shows the one that leaves the most forks open today.
const SHOWCASE_ROUTE_SCORES = Object.freeze([
  Object.freeze({ elite: 6, festival: 4, critic: 3, guild: 3, event: 2, market: 2, service: 1, treasure: 2 }),
  Object.freeze({ rest: 4, market: 4, guild: 3, event: 2, service: 2, critic: 1, festival: 1, treasure: 2 }),
]);

function showcaseWalkouts(root) {
  const value = Number(new URLSearchParams(root.defaultView?.location?.search ?? "").get("walkouts") ?? 0);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, 9) : 0;
}

/**
 * 게시판 화면만 바꾼다: 2일차 아침에 어제 손님 walkouts명을 놓쳤고 도전 challenge단계인 것처럼 그린다.
 * store의 저장 상태는 건드리지 않고, 화면이 읽는 스냅샷에만 기록을 덧붙인다(QA 캡처 전용).
 */
function showcaseBoardRules(app, { walkouts, challenge, lastDay = false }) {
  if (challenge > 0) app.challengeLevel = challenge;
  if (lastDay) {
    const getSnapshot = app.store.getSnapshot.bind(app.store);
    app.store.getSnapshot = () => {
      const snapshot = getSnapshot();
      return { ...snapshot, campaign: { ...snapshot.campaign, day: 14 }, economy: { ...snapshot.economy, debtG: 640 } };
    };
  }
  if (walkouts <= 0) return;
  const getSnapshot = app.store.getSnapshot.bind(app.store);
  app.store.getSnapshot = () => {
    const snapshot = getSnapshot();
    const day = Math.max(2, snapshot.campaign.day);
    const timeouts = Array.from({ length: walkouts }, (_, index) => ({
      causeId: `timeout:showcase.${index}`, day: day - 1, requestedDelta: -1, appliedDelta: -1,
      previousReputation: 40, reputation: 39,
    }));
    return { ...snapshot, campaign: { ...snapshot.campaign, day,
      reputationHistory: [...(snapshot.campaign.reputationHistory ?? []), ...timeouts] } };
  };
}

/** 동네 인심 장면: 조용한 칸과 북적이는 칸을 함께 고를 수 있는 날, 조용한 칸을 먼저 고른 채로 연다. */
function showcaseCatchUpProjection(snapshot) {
  const route = routeFor(snapshot.campaign.campaignId);
  for (const day of [5, 6, 4, 7, 8, 3]) {
    for (const scores of SHOWCASE_ROUTE_SCORES) {
      const routePicks = [];
      for (let pickDay = 2; pickDay < day; pickDay += 1) {
        const node = bestRoutePlan(route, routePicks, pickDay, (entry) => scores[entry.type] ?? 0);
        if (!node) break;
        routePicks.push({ day: pickDay, nodeId: node.nodeId, type: node.type });
      }
      const record = { ...rogueliteRecordForNewRun({ seed: snapshot.campaign.masterSeed, seasonId: showcaseSeasonId() }), routePicks };
      const projection = projectRoute({
        ...snapshot,
        runtimePhase: "PLANNING",
        campaign: { ...snapshot.campaign, day, terminalResult: null },
        extensions: { ...snapshot.extensions, [ROGUELITE_NAMESPACE]: record },
      });
      const todayNodes = projection?.days?.find((entry) => entry.day === day)?.nodes ?? [];
      const reachable = (projection?.reachableNodeIds ?? []).map((nodeId) => todayNodes.find((node) => node.nodeId === nodeId)).filter(Boolean);
      const calm = reachable.filter((node) => isCalmRouteType(node.type));
      if (calm.length > 0 && calm.length < reachable.length) {
        const order = [...calm, ...reachable.filter((node) => !isCalmRouteType(node.type))].map((node) => node.nodeId);
        return { ...projection, reachableNodeIds: order };
      }
    }
  }
  return showcaseRouteProjection(snapshot);
}

function showcaseRouteProjection(snapshot) {
  const route = routeFor(snapshot.campaign.campaignId);
  let best = null;
  for (const day of [7, 6, 8]) {
    for (const scores of SHOWCASE_ROUTE_SCORES) {
      const routePicks = [];
      for (let pickDay = 2; pickDay < day; pickDay += 1) {
        const node = bestRoutePlan(route, routePicks, pickDay, (entry) => scores[entry.type] ?? 0);
        if (!node) break;
        routePicks.push({ day: pickDay, nodeId: node.nodeId, type: node.type });
      }
      const record = { ...rogueliteRecordForNewRun({ seed: snapshot.campaign.masterSeed, seasonId: showcaseSeasonId() }), routePicks };
      const projection = projectRoute({
        ...snapshot,
        runtimePhase: "PLANNING",
        campaign: { ...snapshot.campaign, day, terminalResult: null },
        extensions: { ...snapshot.extensions, [ROGUELITE_NAMESPACE]: record },
      });
      if (!best || (projection?.reachableNodeIds.length ?? 0) > best.reachableNodeIds.length) best = projection;
    }
  }
  return best;
}

// Common cards a player could have taken on days 2-7 (kitchen 3, hall 2, ledger 1).
const SHOWCASE_EARLIER_PICKS = Object.freeze([
  "card.seasoned_pan", "card.warm_tea", "card.chef_pride", "card.rope_line", "card.prep_board", "card.regular_menu",
]);
// Cards and relics held on the map scene's morning: calm-day and busy-day cards, so stops light up both ways.
const SHOWCASE_MAP_OWNED = Object.freeze([
  "card.warm_tea", "card.quiet_corner", "relic.neighbor_pot", "card.seasoned_pan", "card.rope_line", "relic.trophy_wall",
]);

// A day-7 morning of a hall-leaning run (QA only): cards and relics picked on days 2-7, a start relic,
// and a calm route through the first week, so the HUD relic bar shows which relics are on today.
const SHOWCASE_MID_RUN_PICKS = Object.freeze([
  "card.warm_tea", "card.quiet_corner", "relic.neighbor_pot", "card.seasoned_pan", "card.rope_line", "card.prep_board",
]);
// The deck a winning calm-day, hall-leaning run ends with (result screen): picks on days 2-14 and a start relic.
const SHOWCASE_RESULT_PICKS = Object.freeze([
  "card.warm_tea", "card.quiet_corner", "relic.neighbor_pot", "card.seasoned_pan", "card.greeter", "card.rope_line",
  "relic.trophy_wall", "relic.haggler_scales", "card.lantern_row", "card.prep_board", "relic.golden_ladle", "card.greeter", "card.warm_tea",
]);
const SHOWCASE_MID_RUN_START_RELICS = Object.freeze(["relic.hall_crest"]);
const SHOWCASE_MID_RUN_DAY = 7;

/**
 * 화면이 읽는 스냅샷에만 판 기록을 덧붙인다(저장은 그대로). 오늘(6~8일차 중 하나)이 조용한 칸인 길을 고른다.
 * 돌려주는 값: { day, extensions }.
 */
export function midRunShowcaseExtensions(snapshot) {
  const route = routeFor(snapshot.campaign.campaignId);
  const calmScores = SHOWCASE_ROUTE_SCORES[1];
  let fallback = null;
  for (const day of [SHOWCASE_MID_RUN_DAY, 6, 9, 5]) {
    const routePicks = [];
    for (let pickDay = 2; pickDay <= day; pickDay += 1) {
      const node = bestRoutePlan(route, routePicks, pickDay, (entry) =>
        (entry.day === day && ["service", "market", "rest"].includes(entry.type) ? 100 : 0) +
        (entry.day <= day ? calmScores[entry.type] ?? 0 : 0));
      if (!node) break;
      routePicks.push({ day: pickDay, nodeId: node.nodeId, type: node.type });
    }
    const record = { ...rogueliteRecordForNewRun({ seed: snapshot.campaign.masterSeed, seasonId: showcaseSeasonId() }), routePicks,
      startRelicIds: [...SHOWCASE_MID_RUN_START_RELICS] };
    const picks = SHOWCASE_MID_RUN_PICKS.slice(0, day - 1).map((cardId, index) => ({ day: index + 2, cardId }));
    const result = { day, extensions: { ...snapshot.extensions, [ROGUELITE_NAMESPACE]: record, [RUN_UPGRADE_NAMESPACE]: { picks } } };
    if (isCalmRouteType(routePicks.at(-1)?.type) && routePicks.at(-1)?.type !== "treasure") return result;
    fallback ??= result;
  }
  return fallback;
}

async function showMidRunHud({ root, app }) {
  const getSnapshot = app.store.getSnapshot.bind(app.store);
  let cachedBase = null;
  let cachedView = null;
  let midRun = null;
  app.store.getSnapshot = () => {
    const base = getSnapshot();
    if (base !== cachedBase) {
      cachedBase = base;
      midRun ??= midRunShowcaseExtensions(base);
      cachedView = { ...base, campaign: { ...base.campaign, day: midRun.day }, extensions: midRun.extensions };
    }
    return cachedView;
  };
  app.hub.render?.();
  await wait(root, 300);
  // &tip=<cardId>: hold the relic bar tooltip open on that card (keyboard focus shows the same tip as hover).
  const tipId = searchParam(root, "tip") ?? "relic.hall_crest";
  const item = root.querySelector(`#hud-relics [data-card-id="${tipId}"]`);
  item?.focus({ preventScroll: true });
  item?.classList.add("is-tip-open");
  await wait(root, 300);
  const view = app.store.getSnapshot();
  return { scene: "run", day: view.campaign.day, tip: item ? tipId : null,
    route: (view.extensions[ROGUELITE_NAMESPACE]?.routePicks ?? []).map((entry) => entry.type) };
}

// ── r12-content: &season=<id>[&marketDay=1] — 이번 철이 있는 판처럼 그린다(QA 캡처 전용, 저장은 그대로) ──
// 첫 판(고정 시드)에는 철이 없으므로, 캡처에서 철 안내·이번 철 재료·장날 특가를 보려면 이 값을 준다.
let SHOWCASE_SEASON_ID;
function showcaseSeasonId() {
  return SHOWCASE_SEASON_ID ?? undefined;
}
function showcaseSeason(root, app) {
  const wanted = searchParam(root, "season");
  if (!SEASON_CATALOG.some((season) => season.seasonId === wanted)) return;
  SHOWCASE_SEASON_ID = wanted;
  const marketDay = searchParam(root, "marketDay") === "1";
  const getSnapshot = app.store.getSnapshot.bind(app.store);
  let cachedBase = null;
  let cachedView = null;
  app.store.getSnapshot = () => {
    const base = getSnapshot();
    if (base === cachedBase) return cachedView;
    cachedBase = base;
    const record = base.extensions?.[ROGUELITE_NAMESPACE] ?? rogueliteRecordForNewRun({ seed: base.campaign.masterSeed });
    const day = marketDay ? Math.max(3, base.campaign.day) : base.campaign.day;
    const routePicks = marketDay ? [{ day, nodeId: `showcase.market.${day}`, type: "market" }] : record.routePicks ?? [];
    cachedView = { ...base, campaign: { ...base.campaign, day },
      extensions: { ...base.extensions, [ROGUELITE_NAMESPACE]: { ...record, seasonId: wanted, routePicks } } };
    return cachedView;
  };
}
// ── r12-content end ──

/** ?pick=a,b,c — 사건·보물 장면에서 다른 콘텐츠를 보여 줄 때(QA 전용). */
function pickedIds(root) {
  const value = new URLSearchParams(root.defaultView?.location?.search ?? "").get("pick");
  return value ? value.split(",").map((id) => id.trim()).filter(Boolean) : [];
}

async function showRogueliteScene({ root, app, scene }) {
  const snapshot = app.store.getSnapshot();
  const picks = pickedIds(root);
  if (scene === "map") {
    const walkouts = showcaseWalkouts(root);
    const projection = walkouts > 0 ? showcaseCatchUpProjection(snapshot) : showcaseRouteProjection(snapshot);
    // ?walkouts=N: 어제 손님 N명을 놓친 아침의 지도(동네 인심 안내, 표시 전용).
    const opened = app.routeMapOverlay.open(projection, { walkoutsYesterday: walkouts, owned: [...SHOWCASE_MAP_OWNED] });
    // ── r13-ui: &pin=<day>: click (pin) the farthest-reaching stop that day before any hover, so the pinned road shows. ──
    const pinDay = Number(searchParam(root, "pin") ?? 0);
    let pinHovered = null;
    if (opened && pinDay > (projection?.day ?? 0)) {
      const starts = projection.reachableNodeIds ?? [];
      const target = (projection.days[pinDay - 1]?.nodes ?? [])
        .map((node) => ({ node, plan: planRoutePath(projection, starts, node.nodeId) }))
        .filter((entry) => entry.plan)
        .sort((a, b) => b.plan.length - a.plan.length || b.node.slot - a.node.slot)[0];
      if (target) {
        await wait(root, 200);
        root.querySelector(`#route-map-board [data-node-id="${target.node.nodeId}"]`)?.click();
        await wait(root, 200);
        // Then hold the pointer on a stop off the pinned road, to show both roads at once.
        const onPin = new Set(target.plan.map((node) => node.nodeId));
        const other = projection.days.slice(projection.day).flatMap((entry) => entry.nodes)
          .filter((node) => node.day >= projection.day + 3 && node.day < pinDay + 2 && !onPin.has(node.nodeId) &&
            planRoutePath(projection, starts, node.nodeId))
          .sort((a, b) => a.slot - b.slot || b.day - a.day)[0];
        if (other) {
          root.querySelector(`#route-map-board [data-node-id="${other.nodeId}"]`)?.focus({ preventScroll: true });
          pinHovered = other.nodeId;
          await wait(root, 200);
        }
      }
    }
    // ── r13-ui end ──
    // &hover=<day>: hold the pointer (keyboard focus) on a stop that day, so the planned road to it lights up.
    const hoverDay = Number(searchParam(root, "hover") ?? 0);
    let hovered = pinHovered; // r13-ui
    if (opened && hoverDay > (projection?.day ?? 0)) {
      const starts = projection.reachableNodeIds ?? [];
      const candidates = (projection.days[hoverDay - 1]?.nodes ?? [])
        .map((node) => ({ node, plan: planRoutePath(projection, starts, node.nodeId) }))
        .filter((entry) => entry.plan)
        .sort((a, b) => b.plan.length - a.plan.length || a.node.slot - b.node.slot);
      // 계획한 길이 여러 갈래를 지나도록, 오늘 고를 칸이 아닌 칸에서 출발하는 길을 먼저 고른다.
      const pick = candidates.find((entry) => entry.plan[0].nodeId !== projection.reachableNodeIds?.[0]) ?? candidates[0];
      if (pick) {
        await wait(root, 200);
        root.querySelector(`#route-map-board [data-node-id="${pick.node.nodeId}"]`)?.focus({ preventScroll: true });
        hovered = pick.node.nodeId;
        await wait(root, 200);
      }
    }
    // r12: &season=<id>이면 지도에서 가장 가까운 장날 칸을 골라 그날 특가 재료를 보여 준다.
    if (opened && showcaseSeasonId() && !hovered) {
      const market = (projection?.days ?? []).flatMap((entry) => entry.nodes)
        .find((node) => node.type === "market" && node.day >= (projection?.day ?? 1) && projection?.marketDeals?.[node.day]);
      if (market) {
        await wait(root, 200);
        root.querySelector(`#route-map-board [data-node-id="${market.nodeId}"]`)?.focus({ preventScroll: true });
        hovered = market.nodeId;
        await wait(root, 200);
      }
    }
    return { scene, pendingPick: projection?.pendingPick ?? false, opened, hovered };
  }
  if (scene === "incident") {
    const incident = INCIDENT_CATALOG.find((entry) => entry.incidentId === (picks[0] ?? "incident.alley_festival")) ?? INCIDENT_CATALOG[0];
    const opened = app.incidentOverlay.open({ pendingPick: true, incident, pickedOption: null });
    await app.incidentOverlay.settled;
    return { scene, opened };
  }
  if (scene === "treasure") {
    const record = rogueliteRecordForNewRun({ seed: 1, legacy: { ...emptyLegacyProgress(), renown: 99 } });
    // Day 8 of a run already holds the cards picked on days 2-7, so the set progress on each
    // card shows what a mid-run pick looks like. Only the projection sees them; the save does not.
    const projection = projectRunUpgrades({
      ...snapshot,
      runtimePhase: "PLANNING",
      campaign: { ...snapshot.campaign, day: 8 },
      extensions: {
        ...snapshot.extensions,
        [ROGUELITE_NAMESPACE]: record,
        [RUN_UPGRADE_NAMESPACE]: { picks: SHOWCASE_EARLIER_PICKS.map((cardId, index) => ({ day: index + 2, cardId })) },
      },
    });
    const chosen = picks.map((cardId) => getRunUpgradeCard(cardId)).filter(Boolean);
    const offers = chosen.length > 0
      ? chosen.map((card) => ({ ...card, effect: card.effect ?? card.effects?.[0] ?? null, stacks: 0 }))
      : projection.offers;
    const routeAhead = routeAheadToday(snapshot.campaign.campaignId, [], 8);
    const treasureDay = offers.some((card) => card.rarity !== "common");
    const rewardSource = !treasureDay ? "daily" : (searchParam(root, "source") === "elite" ? "elite" : "treasure");
    const opened = app.upgradeCardOverlay.open({ ...projection, offers, routeAhead, treasureDay, rewardSource });
    const overlay = root.querySelector("#upgrade-overlay");
    const revealAt = searchParam(root, "revealAt");
    if (revealAt !== null) {
      // Hold the chest opening / card deal that far in (QA shot of the moment before the cards land).
      await nextFrame(root);
      holdAnimations(overlay, () => true, Math.max(0, Number(revealAt) || 0));
      return { scene, opened, revealAt: Number(revealAt) };
    }
    // The cards deal in one by one; the store shot shows them all on the table.
    await app.upgradeCardOverlay.settled;
    const chosenIndex = searchParam(root, "chosen");
    if (chosenIndex !== null) {
      const button = overlay?.querySelectorAll(".upgrade-card")[Number(chosenIndex) || 0];
      const chosen = app.upgradeCardOverlay.previewPicked(button?.dataset.cardId ?? null);
      await nextFrame(root);
      const atMs = Math.max(0, Number(searchParam(root, "pickedAt") ?? 260) || 0);
      holdAnimations(overlay, (target) => Boolean(target.closest?.(".is-picked, .is-dismissed")), atMs);
      return { scene, opened, chosen };
    }
    return { scene, opened };
  }
  // r12-growth: the room behind the result is the late-run tavern (render-only preview, placed quietly);
  // the result shows it as "your tavern this run". Wait a few frames so the picture has everything in it.
  app.hub.growthPreview = SHOWCASE_GROWTH_STAGES.late;
  app.hub.growthPreviewQuiet = true;
  await wait(root, 500);
  const tavern = tavernGrowthSummary(snapshot, app.hub.growthIdsFor(app.store.getSnapshot()), app.hub.captureRoomImage());
  const terminalResult = { type: "VICTORY", days: 14, debtG: 0, reputation: 74, cashG: 412, arrearsG: 0, revenueG: 6120, terminalOperatingProfitG: 3212 };
  const scoreResult = computeRunScore({ terminalResult, startDebtG: 2800, soldTotal: 286, challengeLevel: 1 });
  const renownTotal = 26;
  const next = nextLegacyStep(renownTotal);
  app.campaignResultOverlay.open(terminalResult, null, {
    scoreResult,
    renownTotal,
    newlyReached: newlyReachedSteps(renownTotal - scoreResult.renown, renownTotal),
    nextStep: next ? { title: next.title, remaining: next.renown - renownTotal } : null,
    seedText: formatSeed(snapshot.campaign.masterSeed),
    tavern,
    build: runBuildFromSnapshot({ ...snapshot, extensions: {
      ...snapshot.extensions,
      [ROGUELITE_NAMESPACE]: { ...rogueliteRecordForNewRun({ seed: snapshot.campaign.masterSeed, seasonId: showcaseSeasonId() }), startRelicIds: [...SHOWCASE_MID_RUN_START_RELICS] },
      [RUN_UPGRADE_NAMESPACE]: { picks: SHOWCASE_RESULT_PICKS.map((cardId, index) => ({ day: index + 2, cardId })) },
    } }),
  });
  // The rows tally in one by one; the store shot shows the finished screen (&tally=live does not wait).
  if (new URL(root.defaultView.location.href).searchParams.get("tally") !== "live") await app.campaignResultOverlay.settled;
  return { scene, opened: true };
}
