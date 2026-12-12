// Sets up a believable scene for store screenshots (tools/capture-store-screens.mjs).
// Reached with ?newGame=1&qa=store-showcase&scene=<board|service|hearth|upgraded|upgrade-board|upgrade-reveal|incident|treasure|result|map|legacy>.
// It only presses the same buttons a player would and leaves no QA overlay on screen.
// The roguelite scenes open their overlays with sample data and change no game state.
import { navigationPointToWorld } from "../world/map-schema.js";
import { servingsFromStock, unreservedIngredientCounts } from "../ui/prototype-hub-adapter.js";
import { projectRunUpgrades } from "../domain/run-upgrades.js";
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
} from "../domain/roguelite.js";
import { bestRoutePlan, routeFor } from "../domain/route-map.js";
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
  if (scene === "title") return { scene };
  if (scene === "incident" || scene === "treasure" || scene === "result" || scene === "map") return showRogueliteScene({ app, scene });
  const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
  app.hub.openPanel(board);
  await wait(root, 60);
  if (scene === "board") return { scene, phase: app.store.runtimePhase };

  // Growth scenes: buy the decor the starting cash allows with the board's own buttons.
  let boughtDecor = [];
  if (scene === "upgraded" || scene === "upgrade-board" || scene === "upgrade-reveal") {
    boughtDecor = await buyAffordableDecor(root, app);
  }
  if (scene === "upgrade-reveal") {
    // The moment after closing the board: what was just bought pops in with sparkles.
    app.hub.setPlayerPosition(...hallTopViewPoint(app));
    app.hub.closePanel({ returnFocus: false });
    await wait(root, 320);
    return { scene, phase: app.store.runtimePhase, boughtDecor };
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
    app.hub.growthPreview = Object.keys(GROWTH_DECOR);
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
    const quantity = Math.min(4, servingsFromStock(recipe, remaining));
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
  const menuConfirmed = click(root, '[data-board-action="menu-confirm"]');
  await wait(root, 60);
  const serviceStarted = click(root, '[data-board-action="service-start"]');
  await wait(root, 60);
  app.hub.closePanel({ returnFocus: false });

  // The camera follows the cook, so step into the dining room among the seats first; the
  // capture may fire before the wait below ends.
  // Stand just below the middle table of the top row so the wall, hearth and both table rows show.
  const seats = (app.hub.mapDefinition?.navigation?.seatPoints ?? []).map(navigationPointToWorld);
  if (scene === "service" && seats.length > 0) {
    const x = seats.reduce((sum, seat) => sum + seat.x, 0) / seats.length;
    const y = Math.min(...seats.map((seat) => seat.y)) + 32;
    app.hub.setPlayerPosition(x, y);
    await wait(root, 300);
  }
  if (scene === "upgraded" && seats.length >= 6) {
    app.hub.setPlayerPosition(...hallTopViewPoint(app));
    await wait(root, 300);
  }
  // Let real guests walk in, sit and order.
  // Wait until a few guests have sat down and ordered (or give up after a minute).
  for (let waited = 0; waited < 60_000; waited += 500) {
    if (Number(root.querySelector("#hud-order-count")?.textContent) >= 3) break;
    await wait(root, 500);
  }
  if (scene === "hearth") {
    const stove = app.hub.zonePresentations.find((zone) => zone.semantic === "stove");
    app.hub.openPanel(stove);
    await wait(root, 60);
  }
  return {
    scene,
    phase: app.store.runtimePhase,
    boughtDecor,
    cashAfterBuying,
    menuConfirmed,
    serviceStarted,
    simulationTimeMs: app.simulationLoop?.clock.simulationTimeMs ?? null,
    loopRunning: app.simulationLoop?.running ?? null,
    clockPaused: app.simulationLoop?.clock.paused ?? null,
    activeOrders: Number(root.querySelector("#hud-order-count")?.textContent ?? 0),
  };
}

/**
 * Where the growth shots stand: the gap between the two right tables of the top row, so the
 * camera shows the top wall (flower boxes, bench), the hearth chairs, lanterns and the rug.
 */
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
      const record = { ...rogueliteRecordForNewRun({ seed: snapshot.campaign.masterSeed }), routePicks };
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

function showRogueliteScene({ app, scene }) {
  const snapshot = app.store.getSnapshot();
  if (scene === "map") {
    const projection = showcaseRouteProjection(snapshot);
    return { scene, pendingPick: projection?.pendingPick ?? false, opened: app.routeMapOverlay.open(projection) };
  }
  if (scene === "incident") {
    const incident = INCIDENT_CATALOG.find((entry) => entry.incidentId === "incident.alley_festival") ?? INCIDENT_CATALOG[0];
    return { scene, opened: app.incidentOverlay.open({ pendingPick: true, incident, pickedOption: null }) };
  }
  if (scene === "treasure") {
    const record = rogueliteRecordForNewRun({ seed: 1, legacy: { ...emptyLegacyProgress(), renown: 99 } });
    const projection = projectRunUpgrades({
      ...snapshot,
      runtimePhase: "PLANNING",
      campaign: { ...snapshot.campaign, day: 8 },
      extensions: { ...snapshot.extensions, [ROGUELITE_NAMESPACE]: record },
    });
    return { scene, opened: app.upgradeCardOverlay.open(projection) };
  }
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
  });
  return { scene, opened: true };
}
