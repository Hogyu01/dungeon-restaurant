import { AUDIO_CUE, MUSIC_TRACK, STINGER } from "../infrastructure/audio-cues.js";

/**
 * 게임 단계 → 배경음악. 순수 함수라 probe에서 그대로 검사한다.
 * - 시작 화면: 타이틀
 * - 준비: 길드 게시판 곡, 영업: 지그, 영업 중 '손님 몰림' 구간: 빠른 곡
 * - 정산: 정산 곡, 캠페인이 끝난 뒤 결과 스팅어가 울리면 타이틀로 돌아간다
 */
export function selectMusicTrack({ onStartScreen = false, runtimePhase = null, rush = false, endingShown = false } = {}) {
  if (onStartScreen) return MUSIC_TRACK.TITLE;
  switch (runtimePhase) {
    case "PLANNING":
      return MUSIC_TRACK.PLANNING;
    case "SERVICE":
    case "PAUSED":
      return rush ? MUSIC_TRACK.RUSH : MUSIC_TRACK.SERVICE;
    case "SETTLEMENT":
      return MUSIC_TRACK.SETTLEMENT;
    case "TERMINAL":
      return endingShown ? MUSIC_TRACK.TITLE : MUSIC_TRACK.SETTLEMENT;
    case "TITLE":
    default:
      return MUSIC_TRACK.TITLE;
  }
}

/** 곡 사이 크로스페이드 길이(ms). 영업↔몰림은 짧게, 나머지는 여유 있게. */
export function crossfadeMs(fromTrack, toTrack) {
  const busy = new Set([MUSIC_TRACK.SERVICE, MUSIC_TRACK.RUSH]);
  if (busy.has(fromTrack) && busy.has(toTrack)) return 1200;
  if (toTrack === MUSIC_TRACK.SETTLEMENT) return 2200;
  return 1600;
}

export function stingerForResult(resultType) {
  return resultType === "VICTORY" ? STINGER.VICTORY : STINGER.BANKRUPTCY;
}

/**
 * 몇백 ms마다 화면 상태를 읽어 음악을 맞춘다. 게임 규칙·저장 상태는 건드리지 않는다.
 * readState()는 { onStartScreen, runtimePhase, rush }를 돌려준다.
 */
export class AudioDirector {
  constructor({ audioSystem, readState, setIntervalImpl, clearIntervalImpl }) {
    this.audioSystem = audioSystem;
    this.readState = readState;
    this.setIntervalImpl = setIntervalImpl;
    this.clearIntervalImpl = clearIntervalImpl;
    this.track = null;
    this.endingShown = false;
    this.timer = null;
  }

  sync() {
    if (!this.audioSystem) return null;
    let state;
    try {
      state = this.readState();
    } catch {
      return null;
    }
    if (state.runtimePhase !== "TERMINAL") this.endingShown = false;
    const next = selectMusicTrack({ ...state, endingShown: this.endingShown });
    if (next !== this.track) {
      this.audioSystem.playMusic(next, { fadeMs: crossfadeMs(this.track, next) });
      this.track = next;
    }
    this.audioSystem.setMusicDucked(state.runtimePhase === "PAUSED");
    return next;
  }

  /** 캠페인 결과 창이 열릴 때 한 번: 결과 스팅어 → 타이틀 곡. */
  onCampaignResult(resultType) {
    if (!this.audioSystem) return;
    this.endingShown = true;
    this.track = MUSIC_TRACK.TITLE;
    this.audioSystem.playStinger(stingerForResult(resultType), { thenTrackId: MUSIC_TRACK.TITLE });
  }

  start(intervalMs = 250) {
    this.sync();
    if (this.timer === null && typeof this.setIntervalImpl === "function") {
      this.timer = this.setIntervalImpl(() => this.sync(), intervalMs);
    }
  }

  stop() {
    if (this.timer !== null && typeof this.clearIntervalImpl === "function") this.clearIntervalImpl(this.timer);
    this.timer = null;
  }
}

export { AUDIO_CUE };
