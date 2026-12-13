import { SIMULATION_STEP_MS, SimulationClock } from "../core/time.js";
import { DAY_LOOP_TRIGGER } from "../domain/day-loop.js";
import { TimerSystem } from "../domain/timer-system.js";

export const MAX_TIME_SCALE = 8;

/**
 * Task 25 — 20ms fixed-step accumulator(SimulationClock)로 실제 RAF elapsed을 소비하고,
 * 각 logical step마다 Scheduler.runDue()를 거쳐 TimerSystem이 PAUSE/TIMER_ZERO를 처리하게
 * 하는 단일 루프. 새 campaign/day restart 시 generation을 통째로 버리고 loop 하나만 다시
 * 등록한다 ("single RAF loop").
 */
export class SimulationLoop {
  constructor({
    store,
    commandBus,
    scheduler,
    directServiceSystem,
    menuSystem,
    serviceCleanupSystem,
    dayLoopController,
    guestFlowSystem,
    guestOutcomeSystem,
    orderSystem,
    autoOrderOnSeat = false,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    visibilityTarget = null,
    onPresentationFrame = null,
  }) {
    if (!store || !commandBus || !scheduler) {
      throw new TypeError("SimulationLoop에는 store/commandBus/scheduler가 필요합니다.");
    }
    if (typeof raf !== "function" || typeof caf !== "function") {
      throw new TypeError("SimulationLoop에는 requestAnimationFrame/cancelAnimationFrame이 필요합니다.");
    }
    this.store = store;
    this.scheduler = scheduler;
    this.timerSystem = new TimerSystem({
      store,
      commandBus,
      scheduler,
      directServiceSystem,
      menuSystem,
      serviceCleanupSystem,
      dayLoopController,
      guestFlowSystem,
      guestOutcomeSystem,
      orderSystem,
      autoOrderOnSeat,
    });
    this.clock = new SimulationClock({ simulationTimeMs: scheduler.simulationTimeMs });
    this._raf = raf;
    this._caf = caf;
    this._visibilityTarget = visibilityTarget;
    if (onPresentationFrame !== null && typeof onPresentationFrame !== "function") {
      throw new TypeError("SimulationLoop onPresentationFrame은 함수 또는 null이어야 합니다.");
    }
    this._onPresentationFrame = onPresentationFrame;
    this._timeScale = 1;
    this._frameHandle = null;
    this._lastFrameTimeMs = null;
    this._running = false;
    this._ticking = Promise.resolve();
    this._onFrame = this._onFrame.bind(this);
    this._onVisibilityChange = this._onVisibilityChange.bind(this);
  }

  get running() {
    return this._running;
  }

  /**
   * How many simulation milliseconds one real millisecond advances (1 = normal). The fast-forward
   * button raises it only while the room is quiet (js/domain/service-flow.js), and the app drops it
   * back to 1 as soon as a guest walks in or the service ends. Every event still runs at the same
   * simulation time on the same 20ms steps, so the day plays out exactly as at normal speed, just sooner.
   */
  get timeScale() {
    return this._timeScale;
  }

  setTimeScale(scale) {
    const next = Number.isInteger(scale) && scale >= 1 && scale <= MAX_TIME_SCALE ? scale : 1;
    this._timeScale = next;
    return next;
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastFrameTimeMs = null;
    this._frameHandle = this._raf(this._onFrame);
    this._visibilityTarget?.addEventListener?.("visibilitychange", this._onVisibilityChange);
  }

  stop() {
    if (!this._running) return;
    this._running = false;
    if (this._frameHandle !== null) this._caf(this._frameHandle);
    this._frameHandle = null;
    this._visibilityTarget?.removeEventListener?.("visibilitychange", this._onVisibilityChange);
  }

  /** 새 generation으로 재시작한다: 이전 queue/RAF subscription을 버리고 loop 하나만 다시 건다. */
  restart() {
    const wasRunning = this._running;
    this.stop();
    const cancelled = this.scheduler.restartGeneration({ simulationTimeMs: 0 });
    this._timeScale = 1;
    this.clock = new SimulationClock({ simulationTimeMs: 0 });
    if (wasRunning) this.start();
    return cancelled;
  }

  async pause(trigger = DAY_LOOP_TRIGGER.PAUSE_REQUESTED) {
    const outcome = await this.timerSystem.requestPause(trigger);
    if (this.scheduler.paused) this.clock.pause();
    return outcome;
  }

  async resume() {
    const outcome = await this.timerSystem.resume();
    if (outcome.resumed) this.clock.resume();
    return outcome;
  }

  /**
   * 가게를 일찍 닫는다. 진행 중인 frame 뒤에 줄을 서서, 닫는 순간의 상태로 readEarlyEnd()를 다시 읽는다
   * (버튼을 누른 뒤 같은 frame에 손님이 들어왔으면 조건이 깨져 전이가 거절된다). 닫으면 배속은 1로 돌린다.
   * readEarlyEnd가 null을 돌려주면 닫지 않는다.
   */
  closeServiceEarly(readEarlyEnd) {
    const run = this._ticking.then(async () => {
      const earlyEnd = readEarlyEnd();
      if (!earlyEnd) return Object.freeze({ ok: false, code: "EARLY_END_NOT_AVAILABLE" });
      const result = await this.timerSystem.completeServiceEarly({ earlyEnd });
      if (result.ok) this.setTimeScale(1);
      return result;
    });
    this._ticking = run.catch(() => undefined);
    return run;
  }

  /**
   * QA helper: jumps the loop clock forward to a later step boundary and runs everything due
   * on the way. It queues behind any frame already in flight, so the clock and the scheduler
   * never disagree. Calling timerSystem.tick() directly moves only the scheduler, and every
   * later frame then asks it to go back in time.
   */
  fastForwardTo(simulationTimeMs) {
    const run = this._ticking.then(async () => {
      const current = this.clock.snapshot();
      const step = SIMULATION_STEP_MS;
      const target = Math.ceil(simulationTimeMs / step) * step;
      if (target <= current.simulationTimeMs) return;
      this.clock = SimulationClock.fromState({
        ...current,
        simulationTimeMs: target,
        logicalStepCount: target / step,
        accumulatorMs: current.paused ? 0 : current.accumulatorMs,
      });
      await this.timerSystem.tick(target);
    });
    this._ticking = run.catch(() => undefined);
    return run;
  }

  _onFrame(rafTimestampMs) {
    this._frameHandle = this._running ? this._raf(this._onFrame) : null;
    // One failed frame must not stop the loop: a rejected chain would skip every later frame
    // and freeze the day. The error is still reported once per failed frame.
    this._ticking = this._ticking
      .then(() => this._advance(rafTimestampMs))
      .catch((error) => console.error(error));
  }

  async _advance(rafTimestampMs) {
    if (!this._running) return;
    const elapsedMs = this._lastFrameTimeMs === null
      ? 0
      : Math.max(0, Math.round(rafTimestampMs - this._lastFrameTimeMs));
    this._lastFrameTimeMs = rafTimestampMs;
    const advanced = this.clock.advance(elapsedMs * this._timeScale);
    for (const step of advanced.steps) {
      if (!this._running) return;
      await this.timerSystem.tick(step.simulationTimeMs);
    }
    this._onPresentationFrame?.(elapsedMs);
  }

  async _onVisibilityChange() {
    if (this._visibilityTarget?.visibilityState !== "hidden") return;
    await this.pause(DAY_LOOP_TRIGGER.VISIBILITY_AUTO_PAUSE);
  }
}
