// Sets up a believable scene for store screenshots (tools/capture-store-screens.mjs).
// Reached with ?newGame=1&qa=store-showcase&scene=<board|service|hearth>. It only
// presses the same buttons a player would and leaves no QA overlay on screen.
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
  if (scene === "title") return { scene };
  const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
  app.hub.openPanel(board);
  await wait(root, 60);
  if (scene === "board") return { scene, phase: app.store.runtimePhase };

  // Stock the market round-robin. Each purchase redraws the board, so the buttons
  // are looked up again every time.
  for (let purchase = 0; purchase < 36; purchase += 1) {
    const buttons = [...root.querySelectorAll('[data-board-action="market-buy"]')].filter((b) => !b.disabled);
    if (buttons.length === 0 || app.store.getSnapshot().economy.cashG < 90) break;
    buttons[purchase % buttons.length].click();
    await wait(root, 25);
  }
  const stocked = app.store.getSnapshot();
  const cashAfterBuying = stocked.economy.cashG;
  // Plan what the stock can cook, sharing ingredients between dishes in menu order.
  const remaining = unreservedIngredientCounts(stocked.inventory);
  const rows = [...root.querySelectorAll("#panel-body .panel-list li")]
    .filter((row) => row.querySelector(".panel-qty-input") && row.querySelector('input[type="checkbox"]'));
  stocked.recipes.unlockedRecipeIds.forEach((recipeId, index) => {
    const recipe = stocked.recipes.definitions.find((definition) => definition.recipeId === recipeId);
    const quantity = Math.min(3, servingsFromStock(recipe, remaining));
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
  await wait(root, 30_000);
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
    guests: app.store.getSnapshot().service.guests.length,
    simulationTimeMs: app.simulationLoop?.clock.simulationTimeMs ?? null,
    loopRunning: app.simulationLoop?.running ?? null,
    clockPaused: app.simulationLoop?.clock.paused ?? null,
    hidden: root.hidden,
  };
}
