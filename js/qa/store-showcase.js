// Sets up a believable scene for store screenshots (tools/capture-store-screens.mjs).
// Reached with ?newGame=1&qa=store-showcase&scene=<board|service|hearth>. It only
// presses the same buttons a player would and leaves no QA overlay on screen.
import { navigationPointToWorld } from "../world/map-schema.js";
import { servingsFromStock, unreservedIngredientCounts } from "../ui/prototype-hub-adapter.js";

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

  // Let real guests walk in, sit and order.
  // Wait until a few guests have sat down and ordered (or give up after a minute).
  for (let waited = 0; waited < 60_000; waited += 500) {
    if (Number(root.querySelector("#hud-order-count")?.textContent) >= 3) break;
    await wait(root, 500);
  }
  // The camera follows the cook, so step into the dining room among the seats.
  const seats = (app.hub.mapDefinition?.navigation?.seatPoints ?? []).map(navigationPointToWorld);
  if (scene === "service" && seats.length > 0) {
    const x = seats.reduce((sum, seat) => sum + seat.x, 0) / seats.length;
    const y = seats.reduce((sum, seat) => sum + seat.y, 0) / seats.length;
    app.hub.setPlayerPosition(x, y);
    await wait(root, 300);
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
