import * as PIXI from "../libs/pixijs/pixi.min.js";

/**
 * 손님 버릇(표시 전용, 그림 파일 없이 코드로 그린다). 앉아 있는 손님이 종류마다 다른 작은 버릇을 보여
 * 홀이 단골집처럼 보이게 한다(docs/quality-rubric.md 6번 기둥).
 *
 * - 평론가(critic): 수첩을 꺼내 연필로 적는다. 요리를 받으면 한 번 더 길게 적는다.
 * - 일행(party): 같은 테이블 둘이 잔을 들어 건배한다(쨍 반짝임). 둘이 같은 테이블 시계를 써 동시에 든다.
 * - 급한 손님(hurried): 회중시계를 꺼내 보고 문 쪽을 힐끔 본다. 인내심이 줄수록 자주 본다.
 * - 단골(regular): 잔을 홀짝인다. 주인장이 곁을 지나가면 돌아보고 손을 흔들며 이름을 건 인사를 한다(렌더러).
 * - 보통(normal): 방을 구경한다. 벽난로 쪽을 보며 몸을 녹이거나, 새로 들인 장식을 보며 감탄한다.
 *
 * 모두 렌더 틱과 guestId 해시로만 정해진다. 게임 상태·RNG·시간에는 손대지 않는다.
 * "동작 줄이기"면 호출자가 calm=true를 넘기고, 소품은 그리되 흔들림(연필 움직임·잔 흔들기)은 멈춘다.
 */

export const GUEST_HABIT = Object.freeze({
  NOTES: "notes",
  TOAST: "toast",
  WATCH: "watch",
  SIP: "sip",
  FIRE: "fire",
  DECOR: "decor",
});

/** 버릇마다 한 바퀴 길이(period)와 그중 버릇을 보이는 틱 수(active). 약 60틱 = 1초. */
export const HABIT_TIMING = Object.freeze({
  [GUEST_HABIT.NOTES]: Object.freeze({ period: 300, active: 130 }),
  [GUEST_HABIT.TOAST]: Object.freeze({ period: 660, active: 64 }),
  [GUEST_HABIT.WATCH]: Object.freeze({ period: 260, active: 56 }),
  [GUEST_HABIT.SIP]: Object.freeze({ period: 380, active: 60 }),
  [GUEST_HABIT.FIRE]: Object.freeze({ period: 560, active: 96 }),
  [GUEST_HABIT.DECOR]: Object.freeze({ period: 600, active: 96 }),
});

/** 건배 때 잔이 부딪히는 순간(버릇 나이). */
export const TOAST_CLINK_AGE = 24;
/** QA 사진(&habits=show)에서 버릇을 멈춰 보여 줄 나이: 가장 알아보기 쉬운 순간. */
export const HABIT_SHOWCASE_AGE = Object.freeze({
  [GUEST_HABIT.NOTES]: 40,
  [GUEST_HABIT.TOAST]: TOAST_CLINK_AGE + 2,
  [GUEST_HABIT.WATCH]: 18,
  [GUEST_HABIT.SIP]: 26,
  [GUEST_HABIT.FIRE]: 40,
  [GUEST_HABIT.DECOR]: 40,
});
/** 주인장이 이만큼(px) 가까이 지나가면 단골이 돌아보고 인사한다. 한 번 인사하면 GREET_COOLDOWN_TICKS 쉰다. */
export const GREET_RADIUS_PX = 60;
export const GREET_COOLDOWN_TICKS = 900;

function hash32(text) {
  let h = 2166136261;
  for (const char of String(text)) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * 앉은 손님의 버릇. hasMate: 같은 테이블에 다른 손님이 앉아 있다. nearDecor: 볼 만한 새 장식이 가까이 있다.
 * 보통 손님은 guestId 해시로 벽난로파와 장식 구경파로 나뉜다(장식이 없으면 모두 벽난로).
 */
export function seatedHabitFor({ kind, guestId = "", hasMate = false, nearDecor = false }) {
  switch (kind) {
    case "critic": return GUEST_HABIT.NOTES;
    case "party": return hasMate ? GUEST_HABIT.TOAST : GUEST_HABIT.SIP;
    case "hurried": return GUEST_HABIT.WATCH;
    case "regular": return GUEST_HABIT.SIP;
    default:
      return nearDecor && hash32(`habit:${guestId}`) % 2 === 0 ? GUEST_HABIT.DECOR : GUEST_HABIT.FIRE;
  }
}

/**
 * 버릇 시계 t(손님 위상이 더해진 렌더 틱)에서 지금 버릇을 보이는 중인지와 그 나이.
 * hurry(0~1)가 크면 급한 손님의 시계 보기 간격이 짧아진다. 보이지 않는 동안은 null.
 */
export function habitPhase(habit, t, { hurry = 0 } = {}) {
  const timing = HABIT_TIMING[habit];
  if (!timing || !Number.isFinite(t)) return null;
  const squeeze = habit === GUEST_HABIT.WATCH ? 1 - 0.45 * Math.max(0, Math.min(1, hurry)) : 1;
  const period = Math.max(timing.active + 20, Math.round(timing.period * squeeze));
  const age = ((Math.floor(t) % period) + period) % period;
  return age < timing.active ? Object.freeze({ habit, age, length: timing.active }) : null;
}

/** 건배 잔 높이(0 = 손에 든 채, 1 = 머리 위로 높이). 들고 → 부딪히고 → 내리고 → 한 모금. */
export function toastRaise(age) {
  if (!(age >= 0)) return 0;
  if (age < 12) return age / 12;
  if (age < 40) return 1;
  if (age < 50) return 1 - ((age - 40) / 10) * 0.45;
  if (age < 64) return 0.55;
  return 0;
}

/** 홀짝임: 잔을 입 높이(0.55)까지 들었다 내린다. */
export function sipRaise(age) {
  if (!(age >= 0) || age >= HABIT_TIMING[GUEST_HABIT.SIP].active) return 0;
  if (age < 10) return (age / 10) * 0.55;
  if (age < 46) return 0.55;
  return 0.55 * (1 - (age - 46) / 14);
}

/**
 * 구경(벽난로·새 장식) 때 돌아보는 방향. 뒤통수(UP)는 등짐만 보여 무엇을 하는지 읽히지 않으므로
 * 옆으로만 돌아본다. 볼거리가 거의 바로 위아래(가로 차이 minDx 미만)면 앉은 방향 그대로 둔다.
 */
export function sideGlance(from, to, current, minDx = 24) {
  const dx = (to?.x ?? 0) - (from?.x ?? 0);
  if (!Number.isFinite(dx) || Math.abs(dx) < minDx) return current;
  return dx > 0 ? "RIGHT" : "LEFT";
}

/** 고양이가 찾아가는 손님: 느긋한 손님만(수첩에 바쁜 평론가와 시계 보는 급한 손님은 빼고). */
export function catWelcomes(kind) {
  return kind !== "critic" && kind !== "hurried";
}

/** 앉은 방향(테이블 쪽)에서 소품을 드는 쪽: 오른쪽을 보면 +1, 왼쪽이면 -1, 위아래면 +1. */
export function propSide(direction) {
  return String(direction ?? "").toUpperCase() === "LEFT" ? -1 : 1;
}

const OUTLINE = 0x2a1712;
const CREAM = 0xfff4dc;
const PAGE = 0xf1e2bd;
const PAGE_LINE = 0x9c8768;
const NOTEBOOK_COVER = 0x6a4cb0;
const PENCIL = 0xe7b43a;
const MUG = 0xc9822c;
const MUG_DARK = 0x8a5220;
const GOLD = 0xf2c14e;
const HAND = 0xf6d7b0;

/**
 * 손님 소품(수첩·잔·회중시계·쨍 반짝임·고양이를 쓰다듬는 손)을 그리는 층. 매 프레임 begin() → 그리기 요청 →
 * end()로 다시 그린다. 캐릭터 위(overlay 층)에 그려 손에 든 것처럼 보이게 한다.
 */
export class GuestPropsFx {
  constructor({ layer }) {
    this.graphics = new PIXI.Graphics();
    this.graphics.label = "guest-props";
    layer.addChild(this.graphics);
    this.calm = false;
    this.tick = 0;
    this.drawn = [];
  }

  begin(tick, calm) {
    this.tick = tick;
    this.calm = calm;
    this.graphics.clear();
    this.drawn.length = 0;
  }

  /** 펼친 수첩과 적는 연필. (x, y)는 손님 발 위치, side는 소품을 드는 쪽. */
  notebook(x, y, side, age) {
    const g = this.graphics;
    const left = Math.round(x + side * 7 - 4);
    const top = Math.round(y - 19);
    g.rect(left - 1, top - 1, 9, 9).fill({ color: OUTLINE });
    g.rect(left, top, 7, 7).fill({ color: PAGE });
    // 등(손님 쪽)에 표지 색 한 줄.
    g.rect(side > 0 ? left : left + 6, top, 1, 7).fill({ color: NOTEBOOK_COVER });
    // 이미 적은 줄 두 개와 지금 적는 줄(길어진다).
    const writing = this.calm ? 3 : Math.min(4, Math.floor(age / 10) % 5);
    g.rect(left + 2, top + 2, 3, 1).fill({ color: PAGE_LINE });
    g.rect(left + 2, top + 4, 4, 1).fill({ color: PAGE_LINE });
    if (writing > 0) g.rect(left + 2, top + 6, Math.min(4, writing), 1).fill({ color: PAGE_LINE });
    // 연필: 지금 적는 줄 끝에서 살짝 위아래로 움직인다.
    const wiggle = this.calm ? 0 : (Math.floor(age / 3) % 2);
    const tipX = left + 2 + Math.min(4, Math.max(1, writing));
    const tipY = top + 6 - wiggle;
    g.rect(tipX - 1, tipY - 6, 3, 7).fill({ color: OUTLINE });
    g.rect(tipX, tipY - 5, 1, 4).fill({ color: PENCIL });
    g.rect(tipX, tipY - 1, 1, 1).fill({ color: 0x3a2a20 });
    this.drawn.push("notebook");
  }

  /** 맥주잔. raise 0~1로 손 높이에서 머리 위까지 든다. tilt면 상대 쪽으로 기울인다(건배). */
  mug(x, y, side, raise, { tilt = false } = {}) {
    const g = this.graphics;
    const lift = Math.round(Math.max(0, Math.min(1, raise)) * 12);
    const left = Math.round(x + side * 8 - 2 + (tilt ? side * 2 : 0));
    const top = Math.round(y - 18 - lift);
    g.rect(left - 1, top - 1, 6, 8).fill({ color: OUTLINE });
    g.rect(left, top + 2, 4, 4).fill({ color: MUG });
    g.rect(left, top + 5, 4, 1).fill({ color: MUG_DARK });
    // 거품이 잔 위로 살짝 넘친다.
    g.rect(left, top, 4, 2).fill({ color: CREAM });
    g.rect(left + (side > 0 ? 3 : 0), top - 1, 1, 1).fill({ color: CREAM });
    // 손잡이(손님 쪽).
    const handleX = side > 0 ? left - 3 : left + 4;
    g.rect(handleX, top + 2, 3, 4).fill({ color: OUTLINE });
    g.rect(handleX + 1, top + 3, 1, 2).fill({ color: MUG_DARK });
    this.drawn.push("mug");
  }

  /** 두 잔이 부딪힌 자리에서 퍼지는 별(쨍): 가운데 반짝임과 여덟 갈래 빛줄기. age는 부딪힌 뒤 몇 틱째인지. */
  clink(x, y, age) {
    if (age < 0 || age >= 16) return;
    const g = this.graphics;
    const reach = this.calm ? 4 : 3 + Math.floor(age / 3);
    const alpha = age < 9 ? 1 : 1 - (age - 9) / 7;
    const cx = Math.round(x);
    const cy = Math.round(y);
    g.rect(cx - 2, cy - 1, 5, 3).fill({ color: OUTLINE, alpha: alpha * 0.6 });
    g.rect(cx - 1, cy - 2, 3, 5).fill({ color: OUTLINE, alpha: alpha * 0.6 });
    g.rect(cx - 1, cy - 1, 3, 3).fill({ color: CREAM, alpha });
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      // 곧은 빛줄기(2칸)와 대각선 점.
      g.rect(cx + dx * reach - (dy !== 0 ? 0 : (dx > 0 ? 0 : 1)), cy + dy * reach - (dx !== 0 ? 0 : (dy > 0 ? 0 : 1)),
        dx !== 0 ? 2 : 1, dy !== 0 ? 2 : 1).fill({ color: GOLD, alpha });
    }
    const diagonal = Math.max(2, reach - 2);
    for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      g.rect(cx + dx * diagonal, cy + dy * diagonal, 1, 1).fill({ color: CREAM, alpha });
    }
    this.drawn.push("clink");
  }

  /** 회중시계: 금빛 동그라미와 시곗바늘, 몸으로 이어지는 줄. 바늘이 째깍째깍 돈다. */
  watch(x, y, side, age) {
    const g = this.graphics;
    const cx = Math.round(x + side * 7);
    const cy = Math.round(y - 20);
    // 줄: 허리에서 시계까지.
    g.rect(cx - side * 3, cy + 3, 1, 4).fill({ color: GOLD });
    g.circle(cx, cy, 4).fill({ color: OUTLINE });
    g.circle(cx, cy, 3).fill({ color: GOLD });
    g.circle(cx, cy, 2).fill({ color: CREAM });
    g.rect(cx, cy - 5, 1, 2).fill({ color: GOLD });
    const step = this.calm ? 0 : Math.floor(age / 8) % 4;
    const hand = [[0, -1], [1, 0], [0, 1], [-1, 0]][step];
    g.rect(cx, cy, 1, 1).fill({ color: OUTLINE });
    g.rect(cx + hand[0], cy + hand[1], 1, 1).fill({ color: OUTLINE });
    this.drawn.push("watch");
  }

  /** 고양이를 쓰다듬는 손: 고양이 등 위에서 좌우로 천천히 움직인다. */
  pet(x, y, age) {
    const g = this.graphics;
    const stroke = this.calm ? 0 : Math.round(Math.sin(age * 0.12) * 3);
    const left = Math.round(x - 3 + stroke);
    const top = Math.round(y - 4);
    g.rect(left - 1, top - 1, 7, 5).fill({ color: OUTLINE });
    g.rect(left, top, 5, 3).fill({ color: HAND });
    g.rect(left + 1, top + 2, 1, 1).fill({ color: 0xc89a78 });
    g.rect(left + 3, top + 2, 1, 1).fill({ color: 0xc89a78 });
    this.drawn.push("pet");
  }

  end() {}

  destroy() {
    this.graphics.destroy();
  }
}
