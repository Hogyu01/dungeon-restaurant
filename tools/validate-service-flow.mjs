#!/usr/bin/env node
// Service flow (js/domain/service-flow.js): when the room is quiet the day may be fast-forwarded, and when
// nothing more can be sold or every guest has been served the tavern may close early. Checks the pure
// projection, the extended early-end rule, the day-loop cross-check against Service state, the loop's
// time scale bounds and the HUD button state.
import { DAY_LOOP_TRIGGER, evaluateServiceEarlyEnd, planDayLoopTransition } from "../js/domain/day-loop.js";
import {
  FAST_FORWARD_TIME_SCALE,
  projectServiceFlow,
  SERVICE_CLOSE_REASON,
} from "../js/domain/service-flow.js";
import { createServiceTimerState, startServiceTimerState } from "../js/domain/timer-state.js";
import { MAX_TIME_SCALE, SimulationLoop } from "../js/app/simulation-loop.js";
import { serviceFlowButtonState } from "../js/ui/management-ui.js";

const results = [];
function check(id, fn) {
  try {
    fn();
    results.push({ id, status: "PASS" });
  } catch (error) {
    results.push({ id, status: "FAIL", error: error instanceof Error ? error.message : String(error) });
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const START_MS = 10_000;
function snapshot({ guests = [], orders = [], plans = [], carriedDishId = null, timingCook = null, slots = ["AVAILABLE"], pendingSeatQueue = [] } = {}) {
  return {
    runtimePhase: "SERVICE",
    campaign: { day: 2 },
    saleSlots: { day: 2, slots: slots.map((state, index) => ({ saleSlotId: `slot-${index}`, state })) },
    service: { lifecycle: "RUNNING", plans, guests, orders, carriedDishId, timingCook, pendingSeatQueue },
  };
}
const at = (elapsedMs) => ({ simulationTimeMs: START_MS + elapsedMs, serviceStartMs: START_MS });
const plan = (guestId, arrivalAtMs) => ({ guestId, arrivalAtMs });

check("not-in-service-is-null", () => {
  assert(projectServiceFlow({ ...snapshot(), runtimePhase: "PAUSED" }, at(0)) === null, "paused service projected");
  const closing = snapshot();
  closing.service.lifecycle = "RESULTS_CLOSED_CLEANUP";
  assert(projectServiceFlow(closing, at(0)) === null, "closed service projected");
  assert(projectServiceFlow(snapshot(), { simulationTimeMs: 5, serviceStartMs: null }) === null, "unknown start projected");
});

check("empty-room-before-next-guest-can-fast-forward", () => {
  const flow = projectServiceFlow(snapshot({ plans: [plan("g1", 1000), plan("g2", 9000)] }), at(4000));
  assert(flow.quiet && flow.canFastForward && flow.closeReason === null, JSON.stringify(flow));
  assert(flow.remainingArrivals === 1 && flow.nextArrivalInMs === 5000, `next ${flow.nextArrivalInMs}`);
});

check("guest-walking-in-or-cook-running-stops-fast-forward", () => {
  const walking = projectServiceFlow(snapshot({
    plans: [plan("g1", 1000), plan("g2", 9000)],
    guests: [{ guestId: "g1", state: "MOVING_TO_SEAT" }],
  }), at(4000));
  assert(!walking.quiet && !walking.canFastForward && walking.waitingGuestCount === 1, "walking guest ignored");
  const queued = projectServiceFlow(snapshot({ plans: [plan("g2", 9000)], pendingSeatQueue: ["g1"] }), at(4000));
  assert(!queued.canFastForward, "queued guest ignored");
  const cooking = projectServiceFlow(snapshot({
    plans: [plan("g2", 9000)],
    timingCook: { state: "RUNNING_ESCROW" },
  }), at(4000));
  assert(!cooking.canFastForward && cooking.closeReason === null, "running cook ignored");
});

check("eating-guests-do-not-block-fast-forward", () => {
  const flow = projectServiceFlow(snapshot({
    plans: [plan("g1", 1000), plan("g2", 9000)],
    guests: [{ guestId: "g1", state: "MEAL_REACTION" }],
  }), at(4000));
  assert(flow.canFastForward && flow.nonExitedGuestCount === 1, JSON.stringify(flow));
});

check("all-guests-served-can-close", () => {
  const flow = projectServiceFlow(snapshot({
    plans: [plan("g1", 1000)],
    guests: [{ guestId: "g1", state: "MOVING_TO_EXIT" }],
  }), at(4000));
  assert(flow.closeReason === SERVICE_CLOSE_REASON.ALL_SERVED && !flow.canFastForward, JSON.stringify(flow));
  assert(evaluateServiceEarlyEnd(flow.earlyEnd).eligible, "rule rejects all-served close");
});

check("sold-out-can-close-even-with-guests-on-the-way", () => {
  const flow = projectServiceFlow(snapshot({
    plans: [plan("g1", 1000), plan("g2", 9000)],
    guests: [{ guestId: "g1", state: "SEATED" }],
    slots: ["SOLD", "SOLD"],
  }), at(4000));
  assert(flow.closeReason === SERVICE_CLOSE_REASON.SOLD_OUT && flow.remainingArrivals === 1, JSON.stringify(flow));
  assert(evaluateServiceEarlyEnd(flow.earlyEnd).eligible, "rule rejects sold-out close");
});

check("open-order-or-carried-dish-blocks-close", () => {
  const ordered = projectServiceFlow(snapshot({
    plans: [plan("g1", 1000)],
    guests: [{ guestId: "g1", state: "ORDERING" }],
    orders: [{ orderId: "o1", state: "ACTIVE" }],
    slots: ["ASSIGNED"],
  }), at(4000));
  assert(ordered.closeReason === null && !evaluateServiceEarlyEnd(ordered.earlyEnd).eligible, "open order closed the day");
  const carrying = projectServiceFlow(snapshot({ slots: ["SOLD"], carriedDishId: "dish-1" }), at(4000));
  assert(carrying.closeReason === null && !evaluateServiceEarlyEnd(carrying.earlyEnd).eligible, "carried dish closed the day");
});

check("base-early-end-rule-unchanged", () => {
  const base = { scheduledPlansComplete: true, activeOrderCount: 0, carriedDishId: null, nonExitedGuestCount: 1 };
  const result = evaluateServiceEarlyEnd(base);
  assert(result.ok && !result.eligible, "base rule now ignores the guest still inside");
  assert(evaluateServiceEarlyEnd({ ...base, nonExitedGuestCount: 0 }).eligible, "base rule rejects an empty room");
  const invalid = evaluateServiceEarlyEnd({ ...base, sellableSlotCount: -1, waitingGuestCount: 0, cookRunning: false });
  assert(!invalid.ok && invalid.code === "INVALID_EARLY_END_PREDICATE", "bad extended value accepted");
});

function runningService() {
  const started = startServiceTimerState(createServiceTimerState({ durationMs: 120_000, cleanupOvertimeMs: 12_000 }), {
    day: 2,
    planId: "plan-day-2",
    planRevision: 1,
    transitionToken: "plan-day-2:settlement:1",
    // Four guests who have all come and gone (the minimum a day plans).
    plans: [0, 1, 2, 3].map((index) => ({
      guestId: `guest-${index}`,
      entityId: `entity-${index}`,
      archetypeId: "guest.adventurer",
      planSequence: index,
      arrivalAtMs: 1000 + index * 1000,
      recipePreference: ["recipe.slime_jelly_bowl"],
    })),
  });
  assert(started.ok, `service start ${started.code}`);
  return started.state;
}
const soldOutPayload = (overrides = {}) => ({
  scheduledPlansComplete: false,
  activeOrderCount: 0,
  carriedDishId: null,
  nonExitedGuestCount: 0,
  waitingGuestCount: 0,
  cookRunning: false,
  sellableSlotCount: 0,
  ...overrides,
});

check("day-loop-closes-on-matching-state", () => {
  const planned = planDayLoopTransition(
    { runtimePhase: "SERVICE", checkpointPhase: null, service: runningService() },
    { trigger: DAY_LOOP_TRIGGER.EARLY_COMPLETION, earlyEnd: soldOutPayload() },
  );
  assert(planned.ok, `rejected: ${planned.code}`);
  assert(planned.plan.service.endReason === "EARLY_COMPLETION", `end reason ${planned.plan.service.endReason}`);
});

check("day-loop-rejects-numbers-that-disagree-with-state", () => {
  for (const [field, value] of [["nonExitedGuestCount", 2], ["activeOrderCount", 1], ["cookRunning", true]]) {
    const planned = planDayLoopTransition(
      { runtimePhase: "SERVICE", checkpointPhase: null, service: runningService() },
      { trigger: DAY_LOOP_TRIGGER.EARLY_COMPLETION, earlyEnd: soldOutPayload({ [field]: value }) },
    );
    assert(!planned.ok && planned.code === "EARLY_END_STATE_MISMATCH", `${field}: ${planned.code}`);
  }
  const notYet = planDayLoopTransition(
    { runtimePhase: "SERVICE", checkpointPhase: null, service: runningService() },
    { trigger: DAY_LOOP_TRIGGER.EARLY_COMPLETION, earlyEnd: soldOutPayload({ sellableSlotCount: 3 }) },
  );
  assert(!notYet.ok && notYet.code === "EARLY_END_CONDITIONS_NOT_MET", `not yet: ${notYet.code}`);
});

check("time-scale-bounds", () => {
  const scheduler = { simulationTimeMs: 0 };
  const loop = new SimulationLoop({
    store: { getSnapshot: () => ({}) },
    commandBus: { dispatch: async () => ({ ok: true }) },
    scheduler: { ...scheduler, schedule: () => undefined },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
  });
  assert(loop.timeScale === 1, "default scale");
  assert(FAST_FORWARD_TIME_SCALE > 1 && FAST_FORWARD_TIME_SCALE <= MAX_TIME_SCALE, "fast-forward scale out of range");
  assert(loop.setTimeScale(FAST_FORWARD_TIME_SCALE) === FAST_FORWARD_TIME_SCALE, "fast-forward refused");
  assert(loop.setTimeScale(MAX_TIME_SCALE + 1) === 1 && loop.setTimeScale(0.5) === 1, "bad scale accepted");
});

check("hud-button-follows-flow", () => {
  assert(serviceFlowButtonState(null) === null, "button without service");
  const waiting = projectServiceFlow(snapshot({ plans: [plan("g2", 9000)] }), at(4000));
  assert(serviceFlowButtonState(waiting)?.action === "fast", "no fast-forward offer");
  const on = serviceFlowButtonState(waiting, { fastForward: true });
  assert(on?.action === "normal" && on.pressed, "fast-forward not shown as pressed");
  const done = projectServiceFlow(snapshot({ slots: ["SOLD"] }), at(4000));
  assert(serviceFlowButtonState(done)?.action === "close", "no close offer");
  const busy = projectServiceFlow(snapshot({ plans: [plan("g2", 9000)], orders: [{ orderId: "o", state: "ACTIVE" }] }), at(4000));
  assert(serviceFlowButtonState(busy) === null, "button shown while there is work");
});

const passed = results.filter((result) => result.status === "PASS").length;
const status = passed === results.length ? "PASS" : "FAIL";
console.log(`Service flow: ${status} (${passed}/${results.length})`);
for (const result of results) console.log(`${result.status}  ${result.id}${result.error ? ` — ${result.error}` : ""}`);
if (status !== "PASS") process.exitCode = 1;
