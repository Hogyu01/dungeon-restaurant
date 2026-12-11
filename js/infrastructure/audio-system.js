import { computeEffectiveGain, DEFAULT_AUDIO_SETTINGS, loadAudioSettings, saveAudioSettings } from "./audio-settings.js";
import {
  AUDIO_CUE, CUE_MIN_INTERVAL_MS, CueDedupeRing, EXTENDED_CUE_EVENT_BINDINGS, MUSIC_TRACK, STINGER,
  TAVERN_BGM_TRACK_ID, resolveMustCue,
} from "./audio-cues.js";

export const CUE_STATUS = Object.freeze({
  READY: "READY",
  DEGRADED: "DEGRADED",
  UNAVAILABLE: "UNAVAILABLE",
});

/** 효과음이 음악 위로 들리도록 음악은 파일 음량(-16 LUFS)보다 조금 낮춰 튼다. */
const MUSIC_BASE_GAIN = 0.6;
const STINGER_BASE_GAIN = 0.75;
/** 일시정지 중에는 음악을 이만큼만 남긴다. */
const MUSIC_DUCK_GAIN = 0.35;
/** 첫 사용자 입력 전에 쌓인 효과음은 이보다 오래되면 버린다(입력 순간 옛 소리가 몰려나오지 않게). */
const QUEUED_SFX_MAX_AGE_MS = 400;

function defaultClock() {
  const perf = globalThis.performance;
  return perf && typeof perf.now === "function" ? perf.now() : 0;
}

/**
 * Task 34 / Requirement 22 — WebAudio adapter with the 3-bus gain graph, cue dedupe, versioned
 * settings, and autoplay/decode failure isolation. The Must cues and Tavern_BGM are synthesized
 * into `assets/generated/audio` by tools/audio-gen/build.py. If a file is missing or the
 * browser has no AudioContext, `registerCue`/`registerBgm` still resolve to CUE_STATUS.UNAVAILABLE
 * and the game keeps running silently. All bus/gain/mute/dedupe/settings logic below is
 * independent of whether any actual audio bytes are present.
 */
export class AudioSystem {
  constructor({ audioContextFactory = null, fetchImpl = null, storage = null, dedupeCapacity = 64, clock = null, scheduleTimeout = null } = {}) {
    this.fetchImpl = typeof fetchImpl === "function" ? fetchImpl : null;
    this.storage = storage;
    const loaded = loadAudioSettings(storage);
    this.settings = loaded.settings;
    this.settingsLoadCode = loaded.code;
    this.dedupeRing = new CueDedupeRing({ capacity: dedupeCapacity });
    this.cues = new Map();
    this._bgmPlaying = false;
    this._pendingGestureActions = [];
    this._gestureBound = false;
    this._gestureTarget = null;
    this._onGesture = null;
    this._destroyed = false;
    this._clock = typeof clock === "function" ? clock : defaultClock;
    this._setTimeout = typeof scheduleTimeout === "function"
      ? scheduleTimeout
      : (fn, ms) => globalThis.setTimeout?.(fn, ms);
    this._lastCueAt = new Map();
    this._music = { voice: null, stinger: null, desiredTrackId: null, pendingFadeMs: 0, ducked: false, gestureQueued: false };
    this._musicMeta = new Map();

    this.audioContext = null;
    this.busGainNodes = { master: null, sfx: null, bgm: null, music: null };
    if (typeof audioContextFactory === "function") {
      try {
        this.audioContext = audioContextFactory();
        this.busGainNodes.master = this.audioContext.createGain();
        this.busGainNodes.sfx = this.audioContext.createGain();
        this.busGainNodes.bgm = this.audioContext.createGain();
        this.busGainNodes.music = this.audioContext.createGain();
        this.busGainNodes.music.connect(this.busGainNodes.bgm);
        this.busGainNodes.sfx.connect(this.busGainNodes.master);
        this.busGainNodes.bgm.connect(this.busGainNodes.master);
        this.busGainNodes.master.connect(this.audioContext.destination);
      } catch (error) {
        this.audioContext = null;
        this._contextInitError = error instanceof Error ? error.message : String(error);
      }
    }
    this._applyAllGains();
  }

  getBusSettings(bus) {
    return this.settings.buses[bus] ?? null;
  }

  setBusVolume(bus, volume) {
    if (!this.settings.buses[bus]) return { ok: false, code: "UNKNOWN_BUS" };
    if (!Number.isInteger(volume) || volume < 0 || volume > 100) return { ok: false, code: "INVALID_VOLUME" };
    this.settings = Object.freeze({
      ...this.settings,
      buses: Object.freeze({ ...this.settings.buses, [bus]: Object.freeze({ ...this.settings.buses[bus], volume }) }),
    });
    this._applyAllGains();
    this._persistSettings();
    return { ok: true };
  }

  /** mute는 volume 값을 그대로 두고 effective gain만 0으로 만든다(AC5: child 값 보존). */
  setBusMuted(bus, muted) {
    if (!this.settings.buses[bus]) return { ok: false, code: "UNKNOWN_BUS" };
    this.settings = Object.freeze({
      ...this.settings,
      buses: Object.freeze({ ...this.settings.buses, [bus]: Object.freeze({ ...this.settings.buses[bus], muted: Boolean(muted) }) }),
    });
    this._applyAllGains();
    this._persistSettings();
    return { ok: true };
  }

  effectiveGain(childBus) {
    const master = this.settings.buses.master;
    const child = this.settings.buses[childBus];
    return computeEffectiveGain({
      masterVolume: master.volume, masterMuted: master.muted,
      childVolume: child.volume, childMuted: child.muted,
    });
  }

  _applyAllGains() {
    if (!this.audioContext) return;
    for (const bus of ["sfx", "bgm"]) {
      const node = this.busGainNodes[bus];
      if (node) node.gain.value = this.effectiveGain(bus);
    }
    if (this.busGainNodes.master) this.busGainNodes.master.gain.value = this.settings.buses.master.muted ? 0 : 1;
  }

  _persistSettings() {
    saveAudioSettings(this.storage, this.settings);
  }

  async registerCue(cueId, url) {
    const status = await this._loadBuffer(url);
    this.cues.set(cueId, status);
    return status;
  }

  async registerBgm(url) {
    return this.registerMusic(TAVERN_BGM_TRACK_ID, url);
  }

  /** 반복곡 등록. loopEndSec을 주면 그 지점에서 정확히 처음으로 돌아간다. */
  async registerMusic(trackId, url, { loopEndSec = null } = {}) {
    const status = await this._loadBuffer(url);
    this.cues.set(trackId, status);
    this._musicMeta.set(trackId, { loopEndSec });
    // 불러오는 동안 이미 이 곡을 틀라는 요청이 왔으면 지금 시작한다.
    if (status.status === CUE_STATUS.READY && this._music.desiredTrackId === trackId &&
        this._music.voice?.trackId !== trackId && !this._music.stinger) {
      this.playMusic(trackId, { fadeMs: this._music.pendingFadeMs || 1200 });
    }
    return status;
  }

  async _loadBuffer(url) {
    if (!this.fetchImpl || !this.audioContext || typeof this.audioContext.decodeAudioData !== "function") {
      return Object.freeze({ status: CUE_STATUS.UNAVAILABLE, reason: "NO_RUNTIME_AUDIO_BACKEND" });
    }
    let response;
    try {
      response = await this.fetchImpl(url);
    } catch (error) {
      return Object.freeze({ status: CUE_STATUS.UNAVAILABLE, reason: error instanceof Error ? error.message : String(error) });
    }
    if (!response || !response.ok) {
      return Object.freeze({ status: CUE_STATUS.UNAVAILABLE, reason: `FETCH_${response?.status ?? "FAILED"}` });
    }
    try {
      const arrayBuffer = await response.arrayBuffer();
      const buffer = await this.audioContext.decodeAudioData(arrayBuffer);
      return Object.freeze({ status: CUE_STATUS.READY, buffer });
    } catch (error) {
      return Object.freeze({ status: CUE_STATUS.DEGRADED, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  /** commit event 하나당 정확히 한 번만 재생한다(event.eventId 기준 dedupe). */
  playCue(cueId, { eventId, fallbackCueId = null, delayMs = 0 } = {}) {
    if (eventId !== undefined && !this.dedupeRing.shouldPlay(eventId)) {
      return { ok: false, code: "DUPLICATE_CUE_EVENT" };
    }
    let entry = this.cues.get(cueId);
    if ((!entry || entry.status !== CUE_STATUS.READY) && fallbackCueId) {
      cueId = fallbackCueId;
      entry = this.cues.get(cueId);
    }
    if (!entry || entry.status !== CUE_STATUS.READY) {
      return { ok: false, code: entry?.status ?? CUE_STATUS.UNAVAILABLE };
    }
    const now = this._clock();
    const minInterval = CUE_MIN_INTERVAL_MS[cueId] ?? 25;
    const last = this._lastCueAt.get(cueId);
    if (last !== undefined && now - last < minInterval) return { ok: false, code: "RATE_LIMITED" };
    this._lastCueAt.set(cueId, now);
    if (this.audioContext.state === "suspended") {
      this._pendingGestureActions.push({ queuedAt: now, run: () => this._playSfxBuffer(entry.buffer, cueId, delayMs) });
      return { ok: true, code: "QUEUED_FOR_GESTURE" };
    }
    this._playSfxBuffer(entry.buffer, cueId, delayMs);
    return { ok: true, code: "PLAYED" };
  }

  handleDomainEvent(event) {
    const must = resolveMustCue(event);
    const extended = EXTENDED_CUE_EVENT_BINDINGS[event?.type]?.(event) ?? [];
    if (!must && extended.length === 0) return { ok: false, code: "NO_CUE_BOUND" };
    let result = { ok: false, code: "NO_CUE_BOUND" };
    if (must) result = this.playCue(must.cueId, { eventId: event.eventId, fallbackCueId: must.fallbackCueId });
    if (result.code === "DUPLICATE_CUE_EVENT") return result;
    for (const { cueId, delayMs = 0 } of extended) {
      const key = event.eventId === undefined ? undefined : `${event.eventId}:${cueId}`;
      const played = this.playCue(cueId, { eventId: key, delayMs });
      if (!must) result = played;
    }
    return result;
  }

  _playSfxBuffer(buffer, cueId = null, delayMs = 0) {
    const source = this.audioContext.createBufferSource();
    source.buffer = buffer;
    // 자주 나는 소리는 음 높이를 아주 조금씩 바꿔 기계적으로 반복되는 느낌을 줄인다.
    if (cueId && source.playbackRate && VARIED_CUES.has(cueId)) {
      this._variation = ((this._variation ?? 0) + 1) % VARIATION_STEPS.length;
      source.playbackRate.value = VARIATION_STEPS[this._variation];
    }
    source.connect(this.busGainNodes.sfx);
    const when = delayMs > 0 && Number.isFinite(this.audioContext.currentTime)
      ? this.audioContext.currentTime + delayMs / 1000
      : 0;
    source.start(when);
  }

  // ------------------------------------------------------------------ music

  /**
   * 단계 음악 전환. 같은 곡이면 아무것도 하지 않고, 다른 곡이면 fadeMs 동안 등전력 크로스페이드.
   * 결과 스팅어가 울리는 중이면 끊지 않고, 스팅어가 끝난 뒤 이 곡으로 이어진다.
   */
  playMusic(trackId, { fadeMs = 1500 } = {}) {
    this._music.desiredTrackId = trackId;
    this._music.pendingFadeMs = fadeMs;
    if (this._music.stinger) return { ok: true, code: "AFTER_STINGER" };
    if (this._music.voice?.trackId === trackId) return { ok: true, code: "ALREADY_PLAYING" };
    const entry = this.cues.get(trackId);
    if (!entry || entry.status !== CUE_STATUS.READY) return { ok: false, code: entry?.status ?? CUE_STATUS.UNAVAILABLE };
    if (this.audioContext.state === "suspended") {
      if (!this._music.gestureQueued) {
        this._music.gestureQueued = true;
        this._pendingGestureActions.push({
          queuedAt: Infinity,
          run: () => {
            this._music.gestureQueued = false;
            const want = this._music.desiredTrackId;
            if (want && !this._music.stinger && this._music.voice?.trackId !== want &&
                this.cues.get(want)?.status === CUE_STATUS.READY) {
              this._startMusicVoice(want, 900);
            }
          },
        });
      }
      return { ok: true, code: "QUEUED_FOR_GESTURE" };
    }
    this._startMusicVoice(trackId, fadeMs);
    return { ok: true, code: "PLAYED" };
  }

  _startMusicVoice(trackId, fadeMs) {
    const entry = this.cues.get(trackId);
    const ctx = this.audioContext;
    const source = ctx.createBufferSource();
    source.buffer = entry.buffer;
    source.loop = true;
    const loopEndSec = this._musicMeta.get(trackId)?.loopEndSec;
    if (Number.isFinite(loopEndSec) && loopEndSec > 0 &&
        (!Number.isFinite(entry.buffer?.duration) || loopEndSec <= entry.buffer.duration + 1e-3)) {
      source.loopStart = 0;
      source.loopEnd = loopEndSec;
    }
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(this.busGainNodes.music ?? this.busGainNodes.bgm);
    const old = this._music.voice;
    this._fade(gain.gain, 0, MUSIC_BASE_GAIN, old ? fadeMs : Math.min(fadeMs, 800), "in");
    source.start(0);
    if (old) this._retireVoice(old, fadeMs);
    this._music.voice = { trackId, source, gain };
    this._bgmPlaying = true;
  }

  _retireVoice(voice, fadeMs) {
    this._fade(voice.gain.gain, voice.gain.gain.value, 0, fadeMs, "out");
    const ctx = this.audioContext;
    try {
      if (Number.isFinite(ctx.currentTime)) voice.source.stop(ctx.currentTime + fadeMs / 1000 + 0.05);
      else voice.source.stop();
    } catch {
      // 이미 멈춘 source
    }
  }

  /** 등전력 곡선으로 gain을 움직인다. 시간 예약 API가 없으면 값만 바로 바꾼다. */
  _fade(param, from, to, fadeMs, shape) {
    const ctx = this.audioContext;
    const seconds = Math.max(0.02, fadeMs / 1000);
    if (typeof param.setValueCurveAtTime === "function" && Number.isFinite(ctx.currentTime)) {
      const steps = 32;
      const curve = new Float32Array(steps);
      for (let i = 0; i < steps; i += 1) {
        const x = i / (steps - 1);
        const w = shape === "in" ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2);
        curve[i] = shape === "in" ? from + (to - from) * w : to + (from - to) * w;
      }
      try {
        param.cancelScheduledValues?.(ctx.currentTime);
        param.setValueCurveAtTime(curve, ctx.currentTime, seconds);
        return;
      } catch {
        // 다른 예약과 겹치면 아래 단순 대입으로 대신한다.
      }
    }
    param.value = to;
  }

  /** 일시정지 중 음악을 낮춘다. */
  setMusicDucked(ducked) {
    if (this._music.ducked === Boolean(ducked)) return;
    this._music.ducked = Boolean(ducked);
    const node = this.busGainNodes.music;
    if (!node) return;
    const ctx = this.audioContext;
    const target = ducked ? MUSIC_DUCK_GAIN : 1;
    if (typeof node.gain.setTargetAtTime === "function" && Number.isFinite(ctx.currentTime)) {
      node.gain.cancelScheduledValues?.(ctx.currentTime);
      node.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
    } else {
      node.gain.value = target;
    }
  }

  /**
   * 결과 스팅어: 지금 음악을 빨리 내리고 한 번 울린 뒤, thenTrackId(또는 그 사이 요청된 곡)로 이어진다.
   */
  playStinger(stingerId, { thenTrackId = null } = {}) {
    const entry = this.cues.get(stingerId);
    if (thenTrackId) this._music.desiredTrackId = thenTrackId;
    if (!entry || entry.status !== CUE_STATUS.READY) {
      if (thenTrackId) this.playMusic(thenTrackId);
      return { ok: false, code: entry?.status ?? CUE_STATUS.UNAVAILABLE };
    }
    const run = () => {
      const ctx = this.audioContext;
      if (this._music.voice) {
        this._retireVoice(this._music.voice, 450);
        this._music.voice = null;
      }
      if (this._music.stinger) {
        try { this._music.stinger.source.stop(); } catch { /* 이미 끝남 */ }
      }
      const source = ctx.createBufferSource();
      source.buffer = entry.buffer;
      const gain = ctx.createGain();
      gain.gain.value = STINGER_BASE_GAIN;
      source.connect(gain);
      gain.connect(this.busGainNodes.music ?? this.busGainNodes.bgm);
      const stinger = { stingerId, source, gain };
      this._music.stinger = stinger;
      source.onended = () => {
        if (this._music.stinger !== stinger) return;
        this._music.stinger = null;
        const next = this._music.desiredTrackId;
        if (next && !this._destroyed) this.playMusic(next, { fadeMs: 2500 });
      };
      source.start(Number.isFinite(ctx.currentTime) ? ctx.currentTime + 0.25 : 0);
    };
    if (this.audioContext.state === "suspended") {
      this._pendingGestureActions.push({ queuedAt: Infinity, run });
      return { ok: true, code: "QUEUED_FOR_GESTURE" };
    }
    run();
    return { ok: true, code: "PLAYED" };
  }

  stopMusic({ fadeMs = 800 } = {}) {
    this._music.desiredTrackId = null;
    if (this._music.voice) this._retireVoice(this._music.voice, fadeMs);
    this._music.voice = null;
    if (this._music.stinger) {
      try { this._music.stinger.source.stop(); } catch { /* 이미 끝남 */ }
      this._music.stinger = null;
    }
    this._bgmPlaying = false;
  }

  get currentMusicTrackId() {
    return this._music.stinger?.stingerId ?? this._music.voice?.trackId ?? null;
  }

  /** 예전 단일 배경음악 API. 이제는 playMusic(TAVERN_BGM_TRACK_ID)와 같다. */
  startBgm() {
    const entry = this.cues.get(TAVERN_BGM_TRACK_ID);
    if (!entry || entry.status !== CUE_STATUS.READY) return { ok: false, code: entry?.status ?? CUE_STATUS.UNAVAILABLE };
    return this.playMusic(TAVERN_BGM_TRACK_ID, { fadeMs: 800 });
  }

  stopBgm() {
    if (this._music.voice) {
      try {
        this._music.voice.source.stop();
      } catch {
        // 이미 정지된 source를 다시 멈추는 것은 무해하다.
      }
      this._music.voice = null;
    }
    this._bgmPlaying = false;
  }

  /** AC7: autoplay 차단 시 domain state는 그대로 두고, 첫 사용자 gesture에서 재개를 시도한다. */
  resumeOnFirstGesture(target) {
    if (this._gestureBound || !target || typeof target.addEventListener !== "function") return;
    this._gestureBound = true;
    this._gestureTarget = target;
    const onGesture = () => {
      target.removeEventListener("pointerdown", onGesture);
      target.removeEventListener("keydown", onGesture);
      this._gestureBound = false;
      this._gestureTarget = null;
      this._onGesture = null;
      if (this.audioContext?.state === "suspended" && typeof this.audioContext.resume === "function") {
        this.audioContext.resume().catch(() => undefined);
      }
      const queued = this._pendingGestureActions.splice(0, this._pendingGestureActions.length);
      const now = this._clock();
      for (const action of queued) {
        if (typeof action === "function") action();
        else if (now - action.queuedAt <= QUEUED_SFX_MAX_AGE_MS || action.queuedAt === Infinity) action.run();
      }
    };
    this._onGesture = onGesture;
    target.addEventListener("pointerdown", onGesture);
    target.addEventListener("keydown", onGesture);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this.stopMusic({ fadeMs: 0 });
    this.stopBgm();
    if (this._gestureTarget && this._onGesture) {
      this._gestureTarget.removeEventListener("pointerdown", this._onGesture);
      this._gestureTarget.removeEventListener("keydown", this._onGesture);
    }
    this._gestureTarget = null;
    this._onGesture = null;
    this._gestureBound = false;
    this._pendingGestureActions = [];
    this.dedupeRing.clear();
    const close = this.audioContext?.close;
    if (typeof close === "function") close.call(this.audioContext).catch?.(() => undefined);
  }

  getStatus() {
    return Object.freeze({
      contextAvailable: this.audioContext !== null,
      contextState: this.audioContext?.state ?? "UNAVAILABLE",
      settingsLoadCode: this.settingsLoadCode,
      bgmPlaying: this._bgmPlaying,
      musicTrackId: this.currentMusicTrackId,
      cues: Object.freeze(Object.fromEntries(
        [...this.cues.entries()].map(([id, entry]) => [id, entry.status]),
      )),
    });
  }
}

const VARIED_CUES = new Set([AUDIO_CUE.COIN, AUDIO_CUE.ORDER_COMPLETE, AUDIO_CUE.UI_CLICK, AUDIO_CUE.ORDER_ARRIVE,
  AUDIO_CUE.PURCHASE, AUDIO_CUE.COOK_START]);
const VARIATION_STEPS = Object.freeze([1, 1.02, 0.985, 1.01, 0.995]);

export { AUDIO_CUE, DEFAULT_AUDIO_SETTINGS, MUSIC_TRACK, STINGER, TAVERN_BGM_TRACK_ID };
