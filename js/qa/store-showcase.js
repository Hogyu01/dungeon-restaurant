// Sets up a believable scene for store screenshots (tools/capture-store-screens.mjs).
// Reached with ?newGame=1&qa=store-showcase&scene=<board|service|hearth|incident|treasure|result|legacy>.
// It only presses the same buttons a player would and leaves no QA overlay on screen.
// The roguelite scenes open their overlays with sample data and change no game state.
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
  if (scene === "title") return { scene };
  if (scene === "incident" || scene === "treasure" || scene === "result") return showRogueliteScene({ app, scene });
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
