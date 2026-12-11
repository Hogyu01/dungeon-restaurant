// Sets up a believable scene for store screenshots (tools/capture-store-screens.mjs).
// Reached with ?newGame=1&qa=store-showcase&scene=<board|service|hearth|incident|treasure|result|legacy>.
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
  newlyReachedSteps,
  ROGUELITE_NAMESPACE,
  rogueliteRecordForNewRun,
} from "../domain/roguelite.js";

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
  if (scene === "incident" || scene === "treasure" || scene === "result") return showRogueliteScene({ app, scene });
  const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
  app.hub.openPanel(board);
  await wait(root, 60);
  if (scene === "board") return { scene, phase: app.store.runtimePhase };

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
    cashAfterBuying,
    menuConfirmed,
    serviceStarted,
    simulationTimeMs: app.simulationLoop?.clock.simulationTimeMs ?? null,
    loopRunning: app.simulationLoop?.running ?? null,
    clockPaused: app.simulationLoop?.clock.paused ?? null,
    activeOrders: Number(root.querySelector("#hud-order-count")?.textContent ?? 0),
  };
}

function showRogueliteScene({ app, scene }) {
  const snapshot = app.store.getSnapshot();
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
