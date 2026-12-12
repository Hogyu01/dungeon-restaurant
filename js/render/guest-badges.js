/**
 * 손님 종류 표시(머리 왼쪽 작은 배지)와 손님마다 살짝 다른 색조. 화면 연출 전용이며,
 * 그림 파일 없이 5×5 점 그림을 코드로 그린다(직접 만든 그림, assets/ASSET_SOURCES.md 참고).
 * 평범한 손님(normal)은 배지가 없다.
 */
export const GUEST_BADGE = Object.freeze({
  hurried: Object.freeze({
    color: 0xe0902a,
    // 번개: 급한 손님
    glyph: Object.freeze(["...X.", "..X..", ".XXX.", "..X..", ".X..."]),
  }),
  regular: Object.freeze({
    color: 0xd85a8a,
    // 하트: 단골
    glyph: Object.freeze([".X.X.", "XXXXX", "XXXXX", ".XXX.", "..X.."]),
  }),
  critic: Object.freeze({
    color: 0x7a5ac8,
    // 별: 미식 평론가
    glyph: Object.freeze(["..X..", ".XXX.", "XXXXX", ".XXX.", ".X.X."]),
  }),
  party: Object.freeze({
    color: 0x3a9a8a,
    // 두 사람: 일행
    glyph: Object.freeze([".....", "X...X", ".X.X.", "XX.XX", "XX.XX"]),
  }),
});

export const GUEST_BADGE_PIXEL = 1;
export const GUEST_BADGE_SIZE = 9;

/**
 * 같은 그림 손님이 여럿이어도 구별되게 하는 옅은 색조. 원본 그림(팀원 제공)은 그대로 두고
 * Pixi tint로 곱하기만 한다. 첫 번째 값(흰색)은 원래 색 그대로다.
 */
export const GUEST_TINT_VARIANTS = Object.freeze([0xffffff, 0xffeedd, 0xe4eeff, 0xf0e4ff, 0xe6f8e2, 0xfff6cc]);

function hash32(text) {
  let h = 2166136261;
  for (const char of String(text)) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

export function guestTintFor(guestId) {
  return GUEST_TINT_VARIANTS[hash32(`tint:${guestId}`) % GUEST_TINT_VARIANTS.length];
}

export function guestBadgeFor(kind) {
  return GUEST_BADGE[kind] ?? null;
}
