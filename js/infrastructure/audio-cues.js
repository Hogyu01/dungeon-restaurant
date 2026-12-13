/**
 * Task 34 / Requirement 22 AC1~2 — the 5 Must SFX cue IDs, the Tavern_BGM track ID, and the
 * domain event → cue bindings that fire them. The extended cues (UI, order arrival, cook start,
 * perfect cook, reputation, …) live in EXTENDED_CUE_EVENT_BINDINGS so the five Must cue IDs and
 * their routing stay exactly as they were.
 *
 * 소리 파일은 tools/audio-gen/build.py가 합성해 assets/generated/audio/에 OGG로 만든다.
 * 경로는 AUDIO_ASSET_PATHS 한 곳에만 적고, tools/validate-audio-assets.mjs가 index.json과 맞춰 본다.
 */

export const AUDIO_CUE = Object.freeze({
  PURCHASE: "sfx.purchase",
  COOK_SUCCESS: "sfx.cook_success",
  COOK_FAILURE: "sfx.cook_failure",
  ORDER_COMPLETE: "sfx.order_complete",
  SETTLEMENT: "sfx.settlement",
  // extended
  UI_CLICK: "sfx.ui_click",
  UI_HOVER: "sfx.ui_hover",
  PANEL_OPEN: "sfx.panel_open",
  PANEL_CLOSE: "sfx.panel_close",
  ORDER_ARRIVE: "sfx.order_arrive",
  COOK_START: "sfx.cook_start",
  COOK_PERFECT: "sfx.cook_perfect",
  COIN: "sfx.coin",
  UPGRADE: "sfx.upgrade",
  CARD_PICK: "sfx.card_pick",
  GUEST_ANGRY: "sfx.guest_angry",
  REPUTATION_UP: "sfx.reputation_up",
  REPUTATION_DOWN: "sfx.reputation_down",
  ORDER_FAIL: "sfx.order_fail",
  DAY_START: "sfx.day_start",
});

export const TAVERN_BGM_TRACK_ID = "bgm.tavern";

/** 단계별 배경음악. 모두 이음매 없는 반복곡이다. */
export const MUSIC_TRACK = Object.freeze({
  TITLE: "bgm.title",
  PLANNING: "bgm.planning",
  SERVICE: "bgm.service",
  RUSH: "bgm.rush",
  SETTLEMENT: "bgm.settlement",
});

/** 한 번만 울리고 끝나는 짧은 곡(캠페인 결과). */
export const STINGER = Object.freeze({
  VICTORY: "stinger.victory",
  BANKRUPTCY: "stinger.bankruptcy",
});

export const AUDIO_ASSET_PATHS = Object.freeze({
  [AUDIO_CUE.PURCHASE]: "assets/generated/audio/sfx-purchase.ogg",
  [AUDIO_CUE.COOK_SUCCESS]: "assets/generated/audio/sfx-cook-success.ogg",
  [AUDIO_CUE.COOK_FAILURE]: "assets/generated/audio/sfx-cook-failure.ogg",
  [AUDIO_CUE.ORDER_COMPLETE]: "assets/generated/audio/sfx-order-complete.ogg",
  [AUDIO_CUE.SETTLEMENT]: "assets/generated/audio/sfx-settlement.ogg",
  [AUDIO_CUE.UI_CLICK]: "assets/generated/audio/sfx-ui-click.ogg",
  [AUDIO_CUE.UI_HOVER]: "assets/generated/audio/sfx-ui-hover.ogg",
  [AUDIO_CUE.PANEL_OPEN]: "assets/generated/audio/sfx-panel-open.ogg",
  [AUDIO_CUE.PANEL_CLOSE]: "assets/generated/audio/sfx-panel-close.ogg",
  [AUDIO_CUE.ORDER_ARRIVE]: "assets/generated/audio/sfx-order-arrive.ogg",
  [AUDIO_CUE.COOK_START]: "assets/generated/audio/sfx-cook-start.ogg",
  [AUDIO_CUE.COOK_PERFECT]: "assets/generated/audio/sfx-cook-perfect.ogg",
  [AUDIO_CUE.COIN]: "assets/generated/audio/sfx-coin.ogg",
  [AUDIO_CUE.UPGRADE]: "assets/generated/audio/sfx-upgrade.ogg",
  [AUDIO_CUE.CARD_PICK]: "assets/generated/audio/sfx-card-pick.ogg",
  [AUDIO_CUE.GUEST_ANGRY]: "assets/generated/audio/sfx-guest-angry.ogg",
  [AUDIO_CUE.REPUTATION_UP]: "assets/generated/audio/sfx-reputation-up.ogg",
  [AUDIO_CUE.REPUTATION_DOWN]: "assets/generated/audio/sfx-reputation-down.ogg",
  [AUDIO_CUE.ORDER_FAIL]: "assets/generated/audio/sfx-order-fail.ogg",
  [AUDIO_CUE.DAY_START]: "assets/generated/audio/sfx-day-start.ogg",
  [MUSIC_TRACK.TITLE]: "assets/generated/audio/music-title.ogg",
  [MUSIC_TRACK.PLANNING]: "assets/generated/audio/music-planning.ogg",
  [MUSIC_TRACK.SERVICE]: "assets/generated/audio/music-service.ogg",
  [MUSIC_TRACK.RUSH]: "assets/generated/audio/music-rush.ogg",
  [MUSIC_TRACK.SETTLEMENT]: "assets/generated/audio/music-settlement.ogg",
  [STINGER.VICTORY]: "assets/generated/audio/stinger-victory.ogg",
  [STINGER.BANKRUPTCY]: "assets/generated/audio/stinger-bankruptcy.ogg",
});

/**
 * 반복곡의 정확한 반복 끝(초). 디코더가 끝에 몇 샘플을 덧붙여도 박자가 밀리지 않도록
 * loopEnd를 직접 지정한다. index.json의 loopEndSec과 같아야 한다(검사기가 확인).
 */
export const MUSIC_LOOP_END_SEC = Object.freeze({
  [MUSIC_TRACK.TITLE]: 72,
  [MUSIC_TRACK.PLANNING]: 87.272721,
  [MUSIC_TRACK.SERVICE]: 73.846145,
  [MUSIC_TRACK.RUSH]: 54.857143,
  [MUSIC_TRACK.SETTLEMENT]: 53.333333,
});

/** event.type → cue ID. bootstrap.js가 commandBus.subscribeEvent로 정확히 한 번씩만 연결한다. */
export const MUST_CUE_EVENT_BINDINGS = Object.freeze({
  "market.offer-purchased": AUDIO_CUE.PURCHASE,
  "direct-service.cook-completed": AUDIO_CUE.COOK_SUCCESS,
  "direct-service.cook-failed": AUDIO_CUE.COOK_FAILURE,
  "direct-service.sale-committed": AUDIO_CUE.ORDER_COMPLETE,
  "settlement.day-sealed": AUDIO_CUE.SETTLEMENT,
});

/**
 * Must 바인딩 위에 얹는 추가 효과음. 값은 event → [{ cueId, delayMs }] 함수다.
 * 같은 event에 Must cue가 있으면 그 cue는 그대로 울리고, 여기 cue가 덧붙는다.
 */
export const EXTENDED_CUE_EVENT_BINDINGS = Object.freeze({
  "order.created": () => [{ cueId: AUDIO_CUE.ORDER_ARRIVE }],
  "direct-service.cook-started": () => [{ cueId: AUDIO_CUE.COOK_START }],
  "direct-service.sale-committed": (event) =>
    (event?.payload?.cookJudgment === "SUCCESS" && event.payload.reputationDelta > 0
      ? [{ cueId: AUDIO_CUE.REPUTATION_UP, delayMs: 240 }]
      : []),
  "direct-service.wrong-served": () => [{ cueId: AUDIO_CUE.ORDER_FAIL }],
  "direct-service.wrong-serve-timeout": () => [{ cueId: AUDIO_CUE.REPUTATION_DOWN }],
  "direct-service.dish-wasted": () => [{ cueId: AUDIO_CUE.ORDER_FAIL }],
  "order.stockout": () => [{ cueId: AUDIO_CUE.ORDER_FAIL }],
  "order.timed-out": () => [{ cueId: AUDIO_CUE.GUEST_ANGRY }],
  "facility.stage-purchased": () => [{ cueId: AUDIO_CUE.UPGRADE }],
  "tavern.decor-purchased": () => [{ cueId: AUDIO_CUE.UPGRADE }],
  "run-upgrade.picked": () => [{ cueId: AUDIO_CUE.CARD_PICK }],
  "contract.accepted": () => [{ cueId: AUDIO_CUE.CARD_PICK }],
  "day-loop.service-started": () => [{ cueId: AUDIO_CUE.DAY_START }],
  "progression.unlock-available": () => [{ cueId: AUDIO_CUE.REPUTATION_UP, delayMs: 120 }],
});

/**
 * r13-craft: 게임 사건이 아니라 화면 연출에 맞춰 내는 소리(이름 → 기존 cue). 새 소리 파일 없이 있던 효과음을 쓴다.
 * 하루 마감 장면의 간판 뒤집힘·동전, 새로 들인 시설·장식이 방에 나타날 때(명성 단계는 명성 오름 소리).
 */
export const PRESENTATION_CUE = Object.freeze({
  "day-close.sign": AUDIO_CUE.PANEL_CLOSE,
  "day-close.coin": AUDIO_CUE.COIN,
  "growth.reveal": AUDIO_CUE.UPGRADE,
  "growth.renown": AUDIO_CUE.REPUTATION_UP,
});

/**
 * 완벽한 타이밍으로 끝낸 요리는 보통 성공음 대신 더 반짝이는 소리를 낸다. Must 바인딩의
 * cue ID는 그대로 두고, 재생할 때만 바꿔 끼운다(파일이 없으면 원래 cue로 돌아간다).
 */
export function resolveMustCue(event) {
  const cueId = MUST_CUE_EVENT_BINDINGS[event?.type];
  if (cueId === AUDIO_CUE.COOK_SUCCESS && event?.payload?.judgment === "SUCCESS") {
    return { cueId: AUDIO_CUE.COOK_PERFECT, fallbackCueId: cueId };
  }
  return cueId ? { cueId, fallbackCueId: null } : null;
}

/** 같은 cue가 너무 촘촘히 겹치면 귀가 피곤하다. cue별 최소 간격(ms). */
export const CUE_MIN_INTERVAL_MS = Object.freeze({
  [AUDIO_CUE.UI_HOVER]: 70,
  [AUDIO_CUE.UI_CLICK]: 40,
  [AUDIO_CUE.PANEL_OPEN]: 80,
  [AUDIO_CUE.PANEL_CLOSE]: 80,
  [AUDIO_CUE.ORDER_ARRIVE]: 150,
  [AUDIO_CUE.COIN]: 60,
  [AUDIO_CUE.ORDER_FAIL]: 120,
  [AUDIO_CUE.GUEST_ANGRY]: 200,
  [AUDIO_CUE.REPUTATION_UP]: 150,
  [AUDIO_CUE.REPUTATION_DOWN]: 150,
});

/**
 * commit event가 중복 전달되거나(재시도, 이중 구독 등) 같은 eventId가 두 번 들어와도 cue는
 * 정확히 한 번만 재생하기 위한 고정 용량 ring. capacity를 넘으면 가장 오래된 key부터 밀려난다.
 */
export class CueDedupeRing {
  constructor({ capacity = 64 } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new TypeError("capacity는 1 이상의 정수여야 합니다.");
    this.capacity = capacity;
    this._seen = new Set();
    this._order = [];
  }

  shouldPlay(key) {
    if (typeof key !== "string" || key.length === 0) return true;
    if (this._seen.has(key)) return false;
    this._seen.add(key);
    this._order.push(key);
    if (this._order.length > this.capacity) {
      const evicted = this._order.shift();
      this._seen.delete(evicted);
    }
    return true;
  }

  clear() {
    this._seen.clear();
    this._order = [];
  }
}
