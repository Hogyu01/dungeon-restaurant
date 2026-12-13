import * as PIXI from "../libs/pixijs/pixi.min.js";
import { drawContactShadow } from "./ambience.js";

/**
 * 캐릭터 몸짓(표시 전용, 그림 파일 없이 코드로 그린다). 주인장과 손님 시트(64×64, 4방향 × 9칸:
 * 0칸 서 있기, 1~8칸 걷기)를 그대로 쓰고, 그 위에 위치·크기·기울기만 바꿔 살아 있는 느낌을 더한다.
 *
 * - 걷기: 걸음마다 1px 들썩임과 발이 닿을 때의 작은 눌림, 발밑 먼지, 방향을 바꿀 때 몸이 살짝 좁아졌다 돌아옴,
 *   옆으로 걸을 때 진행 방향으로 기울기. 화가 나서 나가는 손님은 쿵쿵 걷는다.
 * - 깡충(hop), 앉을 때 털썩(settle), 몸 떨기(shake) 같은 짧은 몸짓의 모양을 순수 함수로 계산한다.
 * - CharacterMotionFx: 발밑 그림자, 먼지, 하트, 김(화남), 손 흔들기, 탁자에 남긴 동전을 그린다.
 *
 * 모두 렌더 틱으로만 움직이고 게임 상태·시간·규칙에는 손대지 않는다. 걷는 속도·인내심·먹는 시간은 그대로다.
 * "동작 줄이기"(prefers-reduced-motion)면 호출자가 calm=true를 넘기고, 이 파일은 흔들림·먼지·튐을 그리지 않는다.
 */

export const WALK_FRAMES = 8;
/** 주인장 걷기 그림은 걸은 거리로 넘긴다(발이 바닥에서 미끄러지지 않게). 걷기 한 바퀴 = 8칸 × 이 값. */
export const PLAYER_STRIDE_PX = 9;
/** 손님 그림은 주인장보다 작아(44px 대 48px) 한 칸 걸음도 그만큼 짧다. */
export const GUEST_STRIDE_PX = 8;
export const TURN_TICKS = 7;
export const SETTLE_TICKS = 16;
export const HOP_TICKS = 12;
export const SHAKE_TICKS = 22;
export const WAVE_TICKS = 64;
export const LOOK_AROUND_TICKS = 72;
const COIN_STAY_TICKS = 300;
const COIN_FADE_TICKS = 40;
const MAX_PARTICLES = 64;

const DUST_COLOR = 0xc9b394;
const STEAM_COLOR = 0xf1e9e0;
const HEART_COLOR = 0xff5d8a;
const OUTLINE = 0x2a1712;
const HAND_COLOR = 0xf6d7b0;
const HEART_GLYPH = Object.freeze([".X.X.", "XXXXX", "XXXXX", ".XXX.", "..X.."]);

const clamp01 = (value) => Math.max(0, Math.min(1, value));

/**
 * 걷기 한 칸(0~7)의 몸 모양. 발이 닿는 칸(0, 4)에서 눌리고, 그 사이에는 들린다.
 * stomp(화난 손님)는 더 높이 들었다가 더 세게 내려찍는다.
 */
export function walkStepPose(walkIndex, { stomp = false } = {}) {
  const index = ((walkIndex % WALK_FRAMES) + WALK_FRAMES) % WALK_FRAMES;
  const contact = index % 4 === 0;
  const between = index % 4 === 2;
  if (stomp) {
    return { contact, lift: contact ? 0 : between ? 3 : 2, squashY: contact ? 0.86 : between ? 1.05 : 1 };
  }
  return { contact, lift: contact ? 0 : 1, squashY: contact ? 0.95 : between ? 1.02 : 1 };
}

/**
 * 앉은 자세(r12). 서 있는 그림을 그대로 쓰되, 앉는 순간 몸을 의자 높이까지 내리고 엉덩이 아래 줄(다리)을
 * 감춰 의자에 앉은 것처럼 보이게 한다. 의자 그림(32px)마다 앉는 면이 위에서 몇 번째 줄인지 적어 둔다.
 */
export const SEAT_TOP_TEXEL = Object.freeze({ chair: 16, chairCushion: 12, stool: 12, stoolCushion: 11, armchair: 12 });
/** 캐릭터 그림(64px)에서 발이 닿는 줄(anchor 0.9)과 앉을 때 남기는 마지막 줄(엉덩이·허벅지 위). */
export const SPRITE_FOOT_TEXEL = 57.6;
export const SIT_HIP_TEXEL = 45;
/** 다리가 없는 손님(슬라임)은 몸 끝까지 남기고 조금만 내린다. */
export const SIT_HIP_TEXEL_BY_ARCHETYPE = Object.freeze({ "guest.slime_gourmand": 55 });
export const SIT_TICKS = 7;
export const STAND_TICKS = 10;
/** 캐릭터 둘레의 어두운 윤곽(1px): 같은 그림을 검게 칠해 네 방향으로 한 칸씩 밀어 뒤에 깐다. */
export const OUTLINE_OFFSETS = Object.freeze([
  Object.freeze([1, 0]), Object.freeze([-1, 0]), Object.freeze([0, 1]), Object.freeze([0, -1]),
]);
export const OUTLINE_ALPHA = 0.8;

/**
 * 의자에 앉을 때 그림을 얼마나 내리고(sink, px) 몇 번째 줄 아래를 감출지(cropRow, 그림 줄)를 정한다.
 * footY는 손님 발 위치, seatY는 의자 앉는 면, scale은 그림 1줄이 몇 px인지, progress(0~1)는 앉는 동작의
 * 진행이다. 감추는 선은 늘 앉는 면에 맞춘다: 몸이 들썩이면(lift) 그만큼 다리가 조금 드러난다.
 */
export function seatedSitPose(footY, seatY, scale, { progress = 1, lift = 0, squashY = 1, hipTexel = SIT_HIP_TEXEL, frameHeight = 64 } = {}) {
  const s = Math.max(0.01, scale);
  const fullSink = Math.max(0, seatY + 1 + (SPRITE_FOOT_TEXEL - hipTexel) * s - footY);
  const sink = Math.round(fullSink * clamp01(progress));
  const shown = SPRITE_FOOT_TEXEL - (footY + sink - lift - seatY - 1) / (s * Math.max(0.5, squashY));
  const cropRow = Math.max(Math.min(hipTexel, frameHeight), Math.min(frameHeight, Math.ceil(shown)));
  return { sink, cropRow };
}

/** 의자에서 일어나 걷기 시작할 때: 살짝 눌렸다가(준비) 위로 늘어나며(일어남) 돌아온다. */
export function standUpPose(age) {
  if (!(age >= 0) || age >= STAND_TICKS) return { squashY: 1 };
  const t = age / STAND_TICKS;
  return { squashY: t < 0.3 ? 1 - 0.1 * Math.sin((t / 0.3) * Math.PI) : 1 + 0.07 * Math.sin(((t - 0.3) / 0.7) * Math.PI) };
}

/**
 * 손님 종류마다 앉은 자세(기울기, 키): 급한 손님은 탁자 쪽으로 몸을 내밀고, 단골은 등을 기대 편히 앉고,
 * 평론가는 꼿꼿하게 앉는다. side는 탁자 쪽(오른쪽 1, 왼쪽 -1). skew는 PIXI skew.x 값이다.
 */
export function seatedPosture(kind, side) {
  switch (kind) {
    case "hurried": return { skew: -0.07 * side, squashY: 0.98 };
    case "regular": return { skew: 0.05 * side, squashY: 1 };
    case "critic": return { skew: 0.015 * side, squashY: 1.035 };
    default: return { skew: 0, squashY: 1 };
  }
}

/** 걸은 거리로 걷기 칸(0~7)을 정한다(발이 바닥에서 덜 미끄러지게). stride는 한 칸에 걷는 px. */
export function strideWalkIndex(distance, stride) {
  return Math.floor(Math.max(0, distance) / Math.max(1, stride)) % WALK_FRAMES;
}

/** 방향을 바꾼 직후 몸이 좁아졌다가(뒤집히는 느낌) 돌아오는 정도. 1이면 원래 폭이다. */
export function turnSquash(age) {
  if (!(age >= 0) || age >= TURN_TICKS) return { scaleX: 1, scaleY: 1 };
  const k = 1 - age / TURN_TICKS;
  return { scaleX: 1 - 0.28 * k, scaleY: 1 + 0.05 * k };
}

/** 의자에 앉는 순간 털썩 눌렸다가 살짝 늘어나며 자리 잡는다. */
export function settlePose(age) {
  if (!(age >= 0) || age >= SETTLE_TICKS) return { squashY: 1 };
  const t = age / SETTLE_TICKS;
  return { squashY: 1 - Math.sin(t * Math.PI * 2 - 0.3) * 0.12 * (1 - t) };
}

/** hops번 깡충 뛰기. 뜨는 높이(px)와 착지 때의 눌림을 돌려준다. 다 뛰면 null. */
export function hopPose(age, { hops = 1, height = 4, ticks = HOP_TICKS } = {}) {
  if (!(age >= 0) || age >= hops * ticks) return null;
  const t = (age % ticks) / ticks;
  const lift = Math.round(height * 4 * t * (1 - t));
  const squashY = t < 0.18 ? 0.88 : t > 0.86 ? 0.92 : 1.06;
  return { lift, squashY };
}

/** 화가 나서 부르르 떠는 좌우 흔들림(px). */
export function shakeOffset(age) {
  if (!(age >= 0) || age >= SHAKE_TICKS) return 0;
  const strength = 1 - age / SHAKE_TICKS;
  return Math.round(Math.sin(age * 1.9) * 2 * strength);
}

/**
 * 요리를 기다리는 손님의 조바심. 인내심이 줄수록 발을 더 자주 까딱이고(1px), 거의 바닥이면
 * 몸을 좌우로 들썩인다. 주방 쪽을 힐끔 보는 간격도 짧아진다. t는 손님마다 다른 위상의 렌더 틱이다.
 */
export function impatience(patienceRatio, t) {
  if (!Number.isFinite(patienceRatio)) return { lift: 0, dx: 0, glance: false };
  const ratio = clamp01(patienceRatio);
  const glancePeriod = Math.round(140 + 260 * ratio);
  const glance = (t % glancePeriod) < 34;
  if (ratio >= 0.6) return { lift: 0, dx: 0, glance };
  const tapPeriod = Math.max(10, Math.round(12 + 50 * (ratio / 0.6)));
  const lift = (t % tapPeriod) < 3 ? 1 : 0;
  const dx = ratio < 0.28 && (t % 48) < 18 ? (Math.floor(t / 6) % 2 === 0 ? 1 : -1) : 0;
  return { lift, dx, glance };
}

/** 앉은 자리에서 주방(왼쪽 위) 쪽을 보는 방향. 테이블을 오른쪽으로 보는 자리는 왼쪽, 아니면 위를 본다. */
export function kitchenGlanceDirection(facing) {
  return String(facing ?? "").toUpperCase() === "RIGHT" ? "LEFT" : "UP";
}

/** 앉자마자 식당을 둘러보는 순서: 원래 방향 → 아래(손님 쪽) → 반대쪽 → 원래 방향. */
export function lookAroundDirection(age, facing) {
  if (!(age >= 0) || age >= LOOK_AROUND_TICKS) return null;
  const face = String(facing ?? "DOWN").toUpperCase();
  const opposite = { LEFT: "RIGHT", RIGHT: "LEFT", UP: "DOWN", DOWN: "UP" }[face] ?? "DOWN";
  if (age < 14) return null;
  if (age < 36) return "DOWN";
  if (age < 58) return opposite;
  return null;
}

/** from에서 to를 볼 때의 방향(손님이 주인장에게 손 흔들 때). */
export function directionToward(from, to) {
  const dx = (to?.x ?? 0) - (from?.x ?? 0);
  const dy = (to?.y ?? 0) - (from?.y ?? 0);
  if (Math.abs(dx) >= Math.abs(dy) * 0.8) return dx >= 0 ? "RIGHT" : "LEFT";
  return dy >= 0 ? "DOWN" : "UP";
}

export function directionVector(direction) {
  switch (String(direction ?? "").toUpperCase()) {
    case "LEFT": return { x: -1, y: 0 };
    case "RIGHT": return { x: 1, y: 0 };
    case "UP": return { x: 0, y: -1 };
    default: return { x: 0, y: 1 };
  }
}

/**
 * 발밑 그림자·먼지·하트·김·손 흔들기·탁자 동전. 그림자와 먼지는 캐릭터 아래 층(shadow), 탁자 동전은
 * 머리 위 층(overlay), 하트·김·손은 말풍선 위 층(gesture, 기본은 overlay)에 그린다. 매 프레임 begin() → 그리기 요청 → end()로 한 번에 다시 그린다.
 */
export class CharacterMotionFx {
  constructor({ shadowLayer, overlayLayer, gestureLayer = overlayLayer, coinTexture = null }) {
    this.shadowGraphics = new PIXI.Graphics();
    this.shadowGraphics.label = "character-shadows";
    this.dustGraphics = new PIXI.Graphics();
    this.dustGraphics.label = "character-dust";
    shadowLayer.addChild(this.shadowGraphics, this.dustGraphics);
    this.overlayGraphics = new PIXI.Graphics();
    this.overlayGraphics.label = "character-gestures";
    // 하트·김·손은 말풍선보다 위에 그린다(말풍선이 같은 순간에 뜨기 때문).
    gestureLayer.addChild(this.overlayGraphics);
    this.coinLayer = new PIXI.Container();
    this.coinLayer.label = "table-coins";
    overlayLayer.addChild(this.coinLayer);
    this.coinTexture = coinTexture;
    this.particles = [];
    this.coins = [];
    this.shadows = [];
    this.waves = [];
    this.tick = 0;
    this.calm = false;
  }

  begin(tick, calm) {
    this.tick = tick;
    this.calm = calm;
    this.shadows.length = 0;
    this.waves.length = 0;
  }

  /** 발밑 타원 그림자. 몸이 뜨면 작고 옅어져 뛰는 높이가 읽힌다. */
  shadow(x, y, { lift = 0, width = 9, alpha } = {}) {
    this.shadows.push({ x, y, lift, width, alpha });
  }

  /** 발이 닿을 때 뒤쪽에 이는 작은 먼지. heavy면 더 크고 많다(쿵쿵 걸음). */
  dust(x, y, { dirX = 0, dirY = 0, heavy = false } = {}) {
    if (this.calm) return;
    const count = heavy ? 3 : 2;
    for (let index = 0; index < count; index += 1) {
      const side = index - (count - 1) / 2;
      this.#push({
        kind: "dust",
        born: this.tick,
        ticks: heavy ? 22 : 16,
        x: x - dirX * 4 + side * (dirY !== 0 ? 4 : 2),
        y: y - dirY * 2 + 1,
        vx: -dirX * 0.18 + side * 0.22,
        vy: -0.12,
        size: heavy ? 2.2 : 1.5,
      });
    }
  }

  /** 화가 났을 때 머리 양옆에서 오르는 김. */
  steam(x, y) {
    if (this.calm) return;
    for (const side of [-1, 1]) {
      for (let puff = 0; puff < 2; puff += 1) {
        this.#push({ kind: "steam", born: this.tick + puff * 5, ticks: 24, x: x + side * 7, y, vx: side * 0.35, vy: -0.55, size: 2 });
      }
    }
  }

  /** 좋아하는 요리를 받았을 때 위로 떠오르는 하트 몇 개. */
  hearts(x, y, count = 3) {
    if (this.calm) return;
    for (let index = 0; index < count; index += 1) {
      const side = index - (count - 1) / 2;
      this.#push({ kind: "heart", born: this.tick + index * 6, ticks: 56, x: x + side * 12, y: y + 6, vx: side * 0.3, vy: -0.4, size: 1, phase: index * 1.7 });
    }
  }

  /** 손 흔들기(한 프레임). side는 머리 오른쪽(1)/왼쪽(-1), age는 흔든 지 몇 틱째인지. */
  wave(x, y, side, age) {
    this.waves.push({ x, y, side, age });
  }

  /** 기분 좋게 떠난 손님이 탁자에 남긴 동전 몇 닢. 잠시 반짝이다 사라진다. */
  leaveCoins(x, y, seed = 0) {
    if (!this.coinTexture) return;
    const layout = [[-4, 0], [2, 1], [-1, -2]];
    layout.forEach(([dx, dy], index) => {
      const sprite = new PIXI.Sprite(this.coinTexture);
      sprite.anchor.set(0.5, 1);
      sprite.width = 7;
      sprite.height = 7;
      sprite._base = sprite.scale.y;
      sprite.x = Math.round(x + dx + ((seed >> index) & 1));
      sprite.y = Math.round(y + dy);
      this.coinLayer.addChild(sprite);
      this.coins.push({ sprite, born: this.tick + index * 3, baseY: sprite.y, index });
    });
  }

  #push(particle) {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push(particle);
  }

  end() {
    this.#drawShadows();
    this.#drawParticles();
    this.#drawWaves();
    this.#updateCoins();
  }

  #drawShadows() {
    const g = this.shadowGraphics;
    g.clear();
    // r13-light: 겹 타원 접지 그림자(ambience.js와 같은 모양). 몸이 뜨면 작고 옅어져 뛰는 높이가 읽힌다.
    for (const shadow of this.shadows) {
      const shrink = Math.min(4, shadow.lift) * 0.12;
      const rx = Math.max(4, (shadow.width + 2) * (1 - shrink));
      const alpha = Math.max(0.24, (shadow.alpha ?? 0.7) - shadow.lift * 0.06);
      drawContactShadow(g, Math.round(shadow.x), Math.round(shadow.y) + 1, rx, 3.6 * (1 - shrink * 0.5), alpha, 0x120a08);
    }
  }

  #drawParticles() {
    const dust = this.dustGraphics;
    const over = this.overlayGraphics;
    dust.clear();
    over.clear();
    const alive = [];
    for (const p of this.particles) {
      const age = this.tick - p.born;
      if (age >= p.ticks) continue;
      alive.push(p);
      if (age < 0) continue;
      const t = age / p.ticks;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age;
      if (p.kind === "dust") {
        dust.circle(Math.round(x), Math.round(y), p.size + t * 2).fill({ color: DUST_COLOR, alpha: 0.5 * (1 - t) });
      } else if (p.kind === "steam") {
        over.circle(Math.round(x), Math.round(y), p.size + t * 2.5).fill({ color: STEAM_COLOR, alpha: 0.85 * (1 - t * t) });
      } else if (p.kind === "heart") {
        const sway = Math.round(Math.sin(age * 0.18 + p.phase) * 2);
        const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const pop = age < 6 ? 0.5 + age / 12 : 1;
        this.#drawGlyph(over, HEART_GLYPH, Math.round(x + sway - 2), Math.round(y - 4), HEART_COLOR, alpha, pop);
      }
    }
    this.particles = alive;
  }

  #drawGlyph(g, glyph, left, top, color, alpha, scale = 1) {
    const px = scale >= 1 ? 1 : scale;
    glyph.forEach((row, gy) => {
      [...row].forEach((cell, gx) => {
        if (cell === "X") g.rect(left + gx * px - 1, top + gy * px - 1, px + 2, px + 2).fill({ color: OUTLINE, alpha });
      });
    });
    glyph.forEach((row, gy) => {
      [...row].forEach((cell, gx) => {
        if (cell === "X") g.rect(left + gx * px, top + gy * px, px, px).fill({ color, alpha });
      });
    });
  }

  /** 얼굴 옆에서 좌우로 흔드는 작은 손(벙어리장갑 모양: 손바닥, 붙은 손가락, 엄지, 팔 한 칸). */
  #drawWaves() {
    const g = this.overlayGraphics;
    for (const wave of this.waves) {
      const fade = wave.age > WAVE_TICKS - 10 ? (WAVE_TICKS - wave.age) / 10 : 1;
      if (fade <= 0) continue;
      const swing = this.calm ? 0 : Math.round(Math.sin(wave.age * 0.45) * 2);
      const x = Math.round(wave.x + wave.side * 12 + swing);
      const y = Math.round(wave.y + 9);
      const alpha = fade;
      // 팔: 손목에서 몸쪽 아래로.
      g.rect(x - 2 - wave.side, y + 3, 4, 5).fill({ color: OUTLINE, alpha });
      g.rect(x - 1 - wave.side, y + 3, 2, 4).fill({ color: HAND_COLOR, alpha });
      // 손 테두리(위쪽 모서리는 둥글게 한 칸씩 깎는다).
      g.rect(x - 3, y - 3, 7, 7).fill({ color: OUTLINE, alpha });
      g.rect(x - 2, y - 4, 5, 1).fill({ color: OUTLINE, alpha });
      g.rect(x - 2, y - 3, 5, 6).fill({ color: HAND_COLOR, alpha });
      // 손가락 사이 짧은 금 두 줄.
      g.rect(x - 1, y - 3, 1, 2).fill({ color: 0xc89a78, alpha });
      g.rect(x + 1, y - 3, 1, 2).fill({ color: 0xc89a78, alpha });
      // 엄지(몸 쪽).
      const thumbX = wave.side > 0 ? x - 4 : x + 4;
      g.rect(thumbX - 1, y - 1, 3, 3).fill({ color: OUTLINE, alpha });
      g.rect(thumbX, y, 1, 1).fill({ color: HAND_COLOR, alpha });
    }
  }

  #updateCoins() {
    const alive = [];
    for (const coin of this.coins) {
      const age = this.tick - coin.born;
      if (age >= COIN_STAY_TICKS) {
        coin.sprite.destroy();
        continue;
      }
      alive.push(coin);
      const sprite = coin.sprite;
      sprite.visible = age >= 0;
      if (age < 0) continue;
      const drop = this.calm ? 0 : Math.max(0, 6 - age) * 1.2;
      const leaving = age > COIN_STAY_TICKS - COIN_FADE_TICKS ? (age - (COIN_STAY_TICKS - COIN_FADE_TICKS)) / COIN_FADE_TICKS : 0;
      sprite.y = Math.round(coin.baseY - drop - (this.calm ? 0 : leaving * 5));
      sprite.alpha = 1 - leaving;
      // 가끔 동전 하나가 빛을 받아 반짝인다(가로 폭이 잠깐 줄었다 돌아옴).
      const glint = !this.calm && (age + coin.index * 13) % 46 < 6;
      sprite.scale.set(sprite._base);
      if (glint) sprite.scale.x = sprite._base * Math.max(0.3, Math.abs(Math.cos(((age + coin.index * 13) % 46) * 0.5)));
    }
    this.coins = alive;
  }

  destroy() {
    for (const coin of this.coins) coin.sprite.destroy();
    this.coins = [];
    this.particles = [];
    this.shadowGraphics.destroy();
    this.dustGraphics.destroy();
    this.overlayGraphics.destroy();
    this.coinLayer.destroy({ children: true });
  }
}
