/**
 * 식당 안 하루의 빛(표시 전용). 0은 아침, 1은 깊은 밤이다.
 * - 준비(PLANNING): 아침 빛.
 * - 영업(SERVICE·PAUSED): 3분 동안 오후 → 저녁 노을 → 밤으로 흐른다(남은 시간 비율로 계산).
 * - 결산 이후: 밤.
 * 게임 판정·시간에는 손대지 않고, 이미 계산된 영업 시계(남은 시간)만 읽는다.
 */

export const DAYLIGHT = Object.freeze({ MORNING: 0, AFTERNOON: 0.25, EVENING: 0.62, NIGHT: 1 });

/** 현재 단계와 영업 시계로 하루 중 위치(0..1)를 정한다. 식당 화면이 아니면 null. */
export function daylightFor({ phase, serviceClock = null } = {}) {
  if (phase === "PLANNING") return DAYLIGHT.MORNING;
  if (phase === "SERVICE" || phase === "PAUSED") {
    const duration = serviceClock?.durationMs ?? 0;
    if (!(duration > 0)) return DAYLIGHT.AFTERNOON;
    const elapsed = 1 - Math.max(0, Math.min(1, serviceClock.remainingMs / duration));
    return DAYLIGHT.AFTERNOON + (DAYLIGHT.NIGHT - DAYLIGHT.AFTERNOON) * elapsed;
  }
  if (phase === "SETTLEMENT" || phase === "TERMINAL") return DAYLIGHT.NIGHT;
  return null;
}

/**
 * 하루의 열쇠 장면. 숫자는 모두 표시용이다.
 * - ambient: 곱하기 조명판의 바탕 밝기(빛이 닿지 않는 곳). 밤에도 캐릭터가 묻히지 않게 바닥을 둔다.
 * - sky: 창 유리에 비치는 하늘색, skyCover: 그 하늘이 원래 밤 그림(별)을 덮는 정도.
 * - shaft: 창으로 들어와 바닥에 떨어지는 빛줄기 색과 세기, slant: 빛줄기가 기우는 정도(px, +는 오른쪽).
 * - artificial: 횃불·촛불·벽난로 밝기 배율. 어두워질수록 상대적으로 세진다.
 * - fill: 방 안을 고르게 채우는 반사광 배율. 낮에는 세고 밤에는 거의 사라져 빛 웅덩이 사이가 어두워진다.
 * - lift: 캐릭터 발밑을 은은하게 밝혀 밤에도 잘 보이게 하는 세기.
 * - vignette: 화면 가장자리 어둡기.
 * - haze: 방 전체에 아주 옅게 더하는 공기 색(오후는 먼지 낀 금빛, 저녁은 호박색, 밤은 푸른 기운).
 */
const KEYS = Object.freeze([
  { t: 0, ambient: 0xd6cdbf, sky: 0xcfe6ff, skyCover: 1, shaft: 0xfff2d6, shaftAlpha: 0.2, slant: 34, artificial: 0.5, fill: 1.6, lift: 0, vignette: 0.7, haze: 0x080604 },
  { t: 0.25, ambient: 0xcfbca6, sky: 0xa8d4ff, skyCover: 1, shaft: 0xffd890, shaftAlpha: 0.22, slant: 14, artificial: 0.62, fill: 1.4, lift: 0, vignette: 0.75, haze: 0x0a0602 },
  { t: 0.62, ambient: 0xa98a7c, sky: 0xffa45a, skyCover: 0.95, shaft: 0xff9a48, shaftAlpha: 0.22, slant: -30, artificial: 0.98, fill: 0.55, lift: 0.08, vignette: 0.85, haze: 0x100602 },
  { t: 0.82, ambient: 0x887a92, sky: 0x7a5a96, skyCover: 0.7, shaft: 0xd890a0, shaftAlpha: 0.08, slant: -44, artificial: 1.05, fill: 0.4, lift: 0.16, vignette: 0.92, haze: 0x090714 },
  { t: 1, ambient: 0x6c7298, sky: 0x2a3a6a, skyCover: 0, shaft: 0x9fb4ff, shaftAlpha: 0.07, slant: 18, artificial: 1.1, fill: 0.2, lift: 0.22, vignette: 1, haze: 0x040816 },
]);

function lerp(a, b, k) {
  return a + (b - a) * k;
}

export function lerpColor(a, b, k) {
  const r = Math.round(lerp((a >> 16) & 0xff, (b >> 16) & 0xff, k));
  const g = Math.round(lerp((a >> 8) & 0xff, (b >> 8) & 0xff, k));
  const bl = Math.round(lerp(a & 0xff, b & 0xff, k));
  return (r << 16) | (g << 8) | bl;
}

/** t(0..1)에서의 빛 상태. 열쇠 장면 사이는 부드럽게 섞는다. */
export function sampleDaylight(t) {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : DAYLIGHT.AFTERNOON));
  let index = 0;
  while (index < KEYS.length - 2 && x > KEYS[index + 1].t) index += 1;
  const a = KEYS[index];
  const b = KEYS[index + 1];
  const raw = (x - a.t) / (b.t - a.t);
  const k = raw * raw * (3 - 2 * raw);
  return {
    t: x,
    ambient: lerpColor(a.ambient, b.ambient, k),
    sky: lerpColor(a.sky, b.sky, k),
    skyCover: lerp(a.skyCover, b.skyCover, k),
    shaft: lerpColor(a.shaft, b.shaft, k),
    shaftAlpha: lerp(a.shaftAlpha, b.shaftAlpha, k),
    slant: lerp(a.slant, b.slant, k),
    artificial: lerp(a.artificial, b.artificial, k),
    fill: lerp(a.fill, b.fill, k),
    lift: lerp(a.lift, b.lift, k),
    vignette: lerp(a.vignette, b.vignette, k),
    haze: lerpColor(a.haze, b.haze, k),
  };
}
