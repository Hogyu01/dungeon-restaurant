import * as PIXI from "../libs/pixijs/pixi.min.js";

/**
 * 방의 공기(표시 전용, 그림 파일 없이 코드로 그린다). pixi-world-renderer가 맵을 세울 때 한 번 build하고
 * 매 프레임 update한다. 게임 상태·판정은 읽지도 바꾸지도 않는다.
 * - 창: 유리에 하늘색을 덮어 아침·오후·노을·밤을 보여 주고(밤에는 원래 별 그림이 드러난다), 창으로 들어온
 *   빛줄기와 바닥에 떨어진 창살 모양 빛을 그린다. 빛줄기 속에는 먼지가 떠다닌다.
 * - 그림자: 테이블·통·상자 밑의 고정 그림자와 주인장·손님 발밑의 부드러운 그림자.
 * - 밤 가독성: 어두워질수록 캐릭터 발밑을 조명판에서 은은하게 밝혀 손님이 묻히지 않게 한다.
 * - 벽난로 불티와 화로 냄비의 김(쉬는 동안). 벽난로 가까운 캐릭터에는 불 쪽으로 따뜻한 빛이 맺힌다.
 * "동작 줄이기"면 먼지는 멈추고 불티·김은 그리지 않는다.
 */

// window.png(32×32) 안에서 유리(하늘) 칸. 행마다 [시작 x, 끝 x(포함)] 구간이다. 아래 왼쪽 칸의 화분은 비워 둔다.
const WINDOW_PANES = Object.freeze([
  [5, [[7, 14], [17, 24]]], [6, [[7, 14], [17, 24]]], [7, [[7, 14], [17, 24]]],
  [8, [[7, 14], [17, 24]]], [9, [[7, 14], [17, 24]]], [10, [[7, 14], [17, 24]]],
  [13, [[7, 14], [17, 24]]], [14, [[7, 9], [11, 14], [17, 24]]], [15, [[7, 8], [10, 10], [12, 14], [17, 24]]],
  [16, [[7, 9], [11, 14], [17, 24]]], [17, [[7, 7], [12, 14], [17, 24]]], [18, [[7, 7], [12, 14], [17, 24]]],
]);
const SHADOW_COLOR = 0x1a0e08;
const MOTES_PER_WINDOW = 14;
const EMBER_COUNT = 12;
const STEAM_COUNT = 5;
// 벽난로 빛이 캐릭터에 맺히는 거리(px).
const HEARTH_RIM_RANGE = 170;
// 빛줄기: 창 유리 가운데에서 시작해 바닥의 창 모양 빛까지 내려온다(월드 px, 창 왼쪽 위 기준).
const SHAFT = Object.freeze({ topY: 9, left: 7, right: 25, patchTop: 46, patchBottom: 108, widen: 6 });

/*
 * r13-light 접지 그림자: 캐릭터·탁자·의자·통·화분 밑에 까는 부드러운 타원. 바깥은 옅고 가운데로 갈수록 진해지는
 * 겹 타원 넷이라 그림 파일 없이 Travellers Rest처럼 물건이 바닥에 "앉아" 보인다. alpha는 가운데 진하기에 가깝다
 * (겹친 결과 가운데 ≈ alpha × 0.78, 가장자리 ≈ alpha × 0.36). 고정 소품은 한 번만 그리고, 캐릭터는 매 프레임 다시 그린다.
 */
const CONTACT_RINGS = Object.freeze([[1, 0.36], [0.78, 0.4], [0.52, 0.44]]);
export function drawContactShadow(graphics, x, y, rx, ry, alpha = 0.4, color = SHADOW_COLOR) {
  for (const [scale, share] of CONTACT_RINGS) {
    graphics.ellipse(x, y, rx * scale, ry * scale).fill({ color, alpha: alpha * share });
  }
}

function rand(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class RoomAmbience {
  constructor({ glowTexture = null } = {}) {
    this.glowTexture = glowTexture;
    this.parts = null;
  }

  /**
   * containers: 렌더러의 고정 층. lightmap: { scene, downscale } — 조명판에 빛 웅덩이를 더한다.
   * windows: 창 그림 왼쪽 위 좌표(px). hearth: 벽난로 불 입구 가운데(px). furniture: 고정 그림자 [{x, y, rx, ry}].
   */
  build({ containers, lightmap = null, windows = [], hearth = null, furniture = [], worldSize = null }) {
    this.destroy();
    const below = new PIXI.Container();
    below.label = "ambience.below";
    const panes = new PIXI.Graphics();
    const panesTop = new PIXI.Graphics();
    for (const win of windows) {
      for (const [row, runs] of WINDOW_PANES) {
        const target = row === 5 || row === 6 || row === 13 || row === 14 ? panesTop : panes;
        for (const [x0, x1] of runs) target.rect(win.x + x0, win.y + row, x1 - x0 + 1, 1);
      }
    }
    panes.fill(0xffffff);
    panesTop.fill(0xffffff);
    const shafts = new PIXI.Graphics();
    shafts.blendMode = "add";
    below.addChild(panes, panesTop, shafts);
    containers.tileBelow.addChild(below);

    const staticShadows = new PIXI.Graphics();
    staticShadows.label = "ambience.furniture-shadows";
    for (const item of furniture) drawContactShadow(staticShadows, item.x, item.y, item.rx, item.ry, item.alpha ?? 0.6);
    const characterShadows = new PIXI.Graphics();
    characterShadows.label = "ambience.character-shadows";
    containers.shadow.addChild(staticShadows, characterShadows);

    const fx = new PIXI.Container();
    fx.label = "ambience.fx";
    // 공기: 방 전체에 아주 옅은 색을 더한다(조명판 위). 밤에는 푸른 기운이 어둠에 깔린다.
    const haze = new PIXI.Graphics();
    if (worldSize) haze.rect(0, 0, worldSize.width, worldSize.height).fill(0xffffff);
    haze.blendMode = "add";
    fx.addChild(haze);
    const motes = [];
    windows.forEach((win, w) => {
      for (let i = 0; i < MOTES_PER_WINDOW; i += 1) {
        const sprite = new PIXI.Sprite(PIXI.Texture.WHITE);
        sprite.blendMode = "add";
        const big = rand(w * 31 + i * 7.7) > 0.8;
        sprite.width = big ? 2 : 1;
        sprite.height = big ? 2 : 1;
        fx.addChild(sprite);
        motes.push({ sprite, win, u: rand(w * 13 + i * 3.1), v: rand(w * 17 + i * 5.3) - 0.5, speed: 0.0007 + rand(i * 9.1 + w) * 0.0009, phase: rand(i * 2.7 + w * 4) * Math.PI * 2 });
      }
    });
    const embers = [];
    const steam = new PIXI.Graphics();
    fx.addChild(steam);
    if (hearth) {
      for (let i = 0; i < EMBER_COUNT; i += 1) {
        const sprite = new PIXI.Sprite(PIXI.Texture.WHITE);
        sprite.blendMode = "add";
        const size = rand(i * 4.3) > 0.6 ? 2 : 1;
        sprite.width = size;
        sprite.height = size;
        sprite.visible = false;
        fx.addChild(sprite);
        embers.push({ sprite, born: -Math.floor(rand(i * 5.5) * 120), life: 70, seed: i });
      }
    }
    containers.above.addChild(fx);

    // 조명판: 창에서 바닥에 떨어진 빛, 캐릭터 발밑 밝힘. 저해상도 장면에 더한다.
    const sunPools = [];
    const liftPools = [];
    if (lightmap && this.glowTexture) {
      for (const win of windows) {
        const pool = new PIXI.Sprite(this.glowTexture);
        pool.anchor.set(0.5);
        pool.blendMode = "add";
        pool.width = 120 / lightmap.downscale;
        pool.height = 90 / lightmap.downscale;
        lightmap.scene.addChild(pool);
        sunPools.push({ pool, win });
      }
    }
    this.parts = { rims: [], haze, below, panes, panesTop, shafts, staticShadows, characterShadows, fx, motes, embers, steam, sunPools, sunPatches: [], liftPools, lightmap, windows, hearth, lastSlant: null, lastWidthKey: "" };
  }

  #softEllipse(graphics, x, y, rx, ry, alpha) {
    // 겹친 타원 셋으로 가장자리는 옅고 가운데는 진한 그림자를 만든다.
    graphics.ellipse(x, y, rx, ry).fill({ color: SHADOW_COLOR, alpha: alpha * 0.5 });
    graphics.ellipse(x, y, rx * 0.75, ry * 0.75).fill({ color: SHADOW_COLOR, alpha: alpha * 0.6 });
    graphics.ellipse(x, y, rx * 0.48, ry * 0.5).fill({ color: SHADOW_COLOR, alpha: alpha * 0.7 });
  }

  /** 빛줄기 모양(바닥의 창 모양 빛 포함). 기울기가 바뀔 때만 다시 그린다. */
  #drawShafts(slant) {
    const { shafts, windows } = this.parts;
    shafts.clear();
    const bands = 9;
    for (const win of windows) {
      const x0 = win.x + SHAFT.left;
      const x1 = win.x + SHAFT.right;
      const top = win.y + SHAFT.topY;
      const bottom = win.y + SHAFT.patchBottom;
      const at = (y) => (y - top) / (bottom - top);
      // 넓고 옅은 빛줄기 위에 좁고 밝은 심을 겹친다. 아래로 갈수록 옅어지고 조금 넓어진다.
      for (const [inset, strength] of [[-3, 0.18], [1, 0.22], [5, 0.22]]) {
        for (let band = 0; band < bands; band += 1) {
          const ya = top + ((bottom - top) * band) / bands;
          const yb = top + ((bottom - top) * (band + 1)) / bands;
          const ka = at(ya);
          const kb = at(yb);
          const fade = (1 - (band + 0.5) / bands) * 0.8 + 0.2;
          shafts.poly([
            x0 + inset - SHAFT.widen * ka + slant * ka, ya,
            x1 - inset + SHAFT.widen * ka + slant * ka, ya,
            x1 - inset + SHAFT.widen * kb + slant * kb, yb,
            x0 + inset - SHAFT.widen * kb + slant * kb, yb,
          ]).fill({ color: 0xffffff, alpha: strength * fade });
        }
      }
      // 바닥의 창 모양 빛: 창살(가운데 십자)로 나뉜 네 칸. 바닥에 누워 있으니 아래로 길게 늘인다.
      const pTop = win.y + SHAFT.patchTop;
      const pBottom = bottom;
      const pMid = (pTop + pBottom) / 2;
      const kTop = at(pTop);
      const kBottom = at(pBottom);
      const left = (k) => x0 - SHAFT.widen * k + slant * k;
      const right = (k) => x1 + SHAFT.widen * k + slant * k;
      const gap = 2;
      const quad = (ya, yb, ka, kb, side) => {
        const la = left(ka);
        const ra = right(ka);
        const lb = left(kb);
        const rb = right(kb);
        const ma = (la + ra) / 2;
        const mb = (lb + rb) / 2;
        const pts = side === 0
          ? [la, ya, ma - gap / 2, ya, mb - gap / 2, yb, lb, yb]
          : [ma + gap / 2, ya, ra, ya, rb, yb, mb + gap / 2, yb];
        shafts.poly(pts).fill({ color: 0xffffff, alpha: 0.45 });
        // 가장자리를 부드럽게: 같은 칸을 조금 줄여 한 번 더 겹친다.
        const cx = (pts[0] + pts[2] + pts[4] + pts[6]) / 4;
        const cy = (ya + yb) / 2;
        shafts.poly(pts.map((value, index) => (index % 2 === 0 ? cx + (value - cx) * 0.7 : cy + (value - cy) * 0.7))).fill({ color: 0xffffff, alpha: 0.3 });
      };
      for (const side of [0, 1]) {
        quad(pTop, pMid - gap / 2, kTop, at(pMid - gap / 2), side);
        quad(pMid + gap / 2, pBottom, at(pMid + gap / 2), kBottom, side);
      }
    }
  }

  /**
   * daylight: sampleDaylight() 결과. entities: 캐릭터 발밑 좌표 [{x, y, size}]. stovePot: 쉬는 화로 냄비 입구
   * 좌표(조리 중이면 null). hearthGlow: 벽난로 불빛 세기(0..1 근처).
   */
  update({ daylight, tick, calm, entities = [], characterShadows = true, stovePot = null, hearthGlow = 1 }) {
    const parts = this.parts;
    if (!parts || !daylight) return;
    const skyTop = lerpToWhite(daylight.sky, 0.28);
    parts.panes.tint = daylight.sky;
    parts.panesTop.tint = skyTop;
    parts.panes.alpha = daylight.skyCover;
    parts.haze.tint = daylight.haze ?? 0x000000;
    parts.panesTop.alpha = daylight.skyCover;

    const slant = Math.round(daylight.slant);
    if (slant !== parts.lastSlant) {
      parts.lastSlant = slant;
      this.#drawShafts(slant);
    }
    // r13-light: 구름이 지나가듯 창빛이 아주 천천히(약 25초 주기) 옅어졌다 돌아온다. 동작 줄이기면 멈춘다.
    const cloud = calm ? 1 : 0.84 + 0.16 * Math.sin(tick * 0.0042) * Math.sin(tick * 0.0017 + 1.3);
    parts.shafts.tint = daylight.shaft;
    parts.shafts.alpha = Math.min(1, daylight.shaftAlpha * 2.4 * cloud);

    // 바닥에 떨어진 창빛 자리(월드 px). 렌더러가 그 속을 지나는 캐릭터를 하늘빛으로 밝히는 데 읽는다.
    parts.sunPatches.length = 0;
    for (const win of parts.windows) {
      parts.sunPatches.push({
        x: win.x + (SHAFT.left + SHAFT.right) / 2 + daylight.slant * 0.62,
        y: win.y + (SHAFT.patchTop + SHAFT.patchBottom) / 2,
        color: daylight.shaft,
        strength: Math.min(0.6, daylight.shaftAlpha * 1.6 * cloud),
      });
    }
    for (const { pool, win } of parts.sunPools) {
      const k = 0.62;
      pool.x = (win.x + (SHAFT.left + SHAFT.right) / 2 + daylight.slant * k) / parts.lightmap.downscale;
      pool.y = (win.y + (SHAFT.patchTop + SHAFT.patchBottom) / 2) / parts.lightmap.downscale;
      pool.tint = daylight.shaft;
      pool.alpha = Math.min(1, daylight.shaftAlpha * 2.6 * cloud);
    }

    this.#updateMotes(daylight, tick, calm);
    this.#updateShadows(characterShadows ? entities : []);
    this.#updateLift(entities, daylight.lift);
    this.#updateRims(entities, hearthGlow, daylight);
    this.#updateEmbers(tick, calm, hearthGlow);
    this.#updateSteam(tick, calm, stovePot);
  }

  /** 바닥의 창빛 자리 [{x, y, color, strength}](월드 px). 마지막 update 기준. */
  sunPatches() {
    return this.parts?.sunPatches ?? [];
  }

  #updateMotes(daylight, tick, calm) {
    const t = calm ? 0 : tick;
    const strength = Math.min(1, daylight.shaftAlpha * 4);
    for (const mote of this.parts.motes) {
      const u = (mote.u + t * mote.speed) % 1;
      const sway = calm ? 0 : Math.sin(t * 0.02 + mote.phase) * 2.5;
      const top = mote.win.y + SHAFT.topY + 6;
      const bottom = mote.win.y + SHAFT.patchBottom - 8;
      const y = top + (bottom - top) * u;
      const k = (y - mote.win.y - SHAFT.topY) / (SHAFT.patchBottom - SHAFT.topY);
      const width = SHAFT.right - SHAFT.left + SHAFT.widen * 2 * k - 4;
      const x = mote.win.x + (SHAFT.left + SHAFT.right) / 2 + daylight.slant * k + mote.v * width + sway;
      mote.sprite.x = Math.round(x);
      mote.sprite.y = Math.round(y);
      const twinkle = 0.55 + 0.45 * Math.sin(t * 0.05 + mote.phase * 3);
      // 위아래 끝에서는 사라지게 해 둘레가 끊기지 않게 한다.
      const edge = Math.min(1, u * 5, (1 - u) * 5);
      mote.sprite.tint = daylight.shaft;
      mote.sprite.alpha = strength * twinkle * edge * 0.85;
    }
  }

  #updateShadows(entities) {
    const graphics = this.parts.characterShadows;
    graphics.clear();
    for (const entity of entities) {
      const size = entity.size ?? 1;
      this.#softEllipse(graphics, Math.round(entity.x), Math.round(entity.y) - 1, 10 * size, 3.6 * size, 0.42);
    }
  }

  #updateLift(entities, lift) {
    const parts = this.parts;
    if (!parts.lightmap || !this.glowTexture) return;
    const downscale = parts.lightmap.downscale;
    while (parts.liftPools.length < entities.length) {
      const pool = new PIXI.Sprite(this.glowTexture);
      pool.anchor.set(0.5);
      pool.blendMode = "add";
      pool.width = 84 / downscale;
      pool.height = 84 / downscale;
      pool.tint = 0xffe8cc;
      parts.lightmap.scene.addChild(pool);
      parts.liftPools.push(pool);
    }
    parts.liftPools.forEach((pool, index) => {
      const entity = entities[index];
      pool.visible = Boolean(entity) && lift > 0.001;
      if (!pool.visible) return;
      pool.x = entity.x / downscale;
      pool.y = (entity.y - 14) / downscale;
      pool.alpha = lift;
    });
  }

  /** 벽난로 쪽 몸 옆에 작은 따뜻한 번짐을 더해, 불빛이 캐릭터에 닿는 느낌을 준다. */
  #updateRims(entities, hearthGlow, daylight) {
    const { rims, hearth, fx } = this.parts;
    if (!hearth || !this.glowTexture) return;
    let used = 0;
    for (const entity of entities) {
      const dx = hearth.x - entity.x;
      const dy = hearth.y - (entity.y - 14);
      const distance = Math.hypot(dx, dy);
      if (distance > HEARTH_RIM_RANGE) continue;
      if (used >= rims.length) {
        const sprite = new PIXI.Sprite(this.glowTexture);
        sprite.anchor.set(0.5);
        sprite.blendMode = "add";
        sprite.width = 22;
        sprite.height = 26;
        sprite.tint = 0xff8a3c;
        fx.addChild(sprite);
        rims.push(sprite);
      }
      const sprite = rims[used];
      used += 1;
      const near = (1 - distance / HEARTH_RIM_RANGE) ** 1.5;
      sprite.visible = true;
      sprite.x = Math.round(entity.x + (dx / Math.max(1, distance)) * 4);
      sprite.y = Math.round(entity.y - 15 + (dy / Math.max(1, distance)) * 3);
      sprite.alpha = Math.min(0.5, near * (0.24 + 0.1 * hearthGlow) * (0.6 + daylight.artificial * 0.45));
    }
    for (let index = used; index < rims.length; index += 1) rims[index].visible = false;
  }

  #updateEmbers(tick, calm, hearthGlow) {
    const { embers, hearth } = this.parts;
    for (const ember of embers) {
      if (calm || !hearth) {
        ember.sprite.visible = false;
        continue;
      }
      let age = tick - ember.born;
      if (age >= ember.life || age < 0) {
        if (age < 0) {
          ember.sprite.visible = false;
          continue;
        }
        ember.born = tick;
        ember.seed += EMBER_COUNT;
        ember.life = 60 + Math.floor(rand(ember.seed * 1.3) * 60);
        age = 0;
      }
      const k = age / ember.life;
      const drift = (rand(ember.seed * 2.1) - 0.5) * 18;
      const rise = 18 + rand(ember.seed * 3.7) * 26;
      ember.sprite.visible = true;
      ember.sprite.x = Math.round(hearth.x + (rand(ember.seed) - 0.5) * 16 + drift * k + Math.sin(age * 0.12 + ember.seed) * 1.5);
      ember.sprite.y = Math.round(hearth.y - rise * k);
      ember.sprite.tint = k < 0.4 ? 0xffe08a : 0xff8a3a;
      ember.sprite.alpha = Math.max(0, (1 - k) * (0.6 + 0.4 * hearthGlow));
    }
  }

  #updateSteam(tick, calm, stovePot) {
    const graphics = this.parts.steam;
    graphics.clear();
    if (calm || !stovePot) return;
    for (let i = 0; i < STEAM_COUNT; i += 1) {
      const cycle = 150;
      const age = (tick + i * (cycle / STEAM_COUNT)) % cycle;
      const k = age / cycle;
      const x = stovePot.x + Math.sin(k * 5 + i * 1.7) * (2 + k * 4);
      const y = stovePot.y - 2 - k * 22;
      graphics.circle(x, y, 1.5 + k * 3.5).fill({ color: 0xe8e2dc, alpha: 0.16 * Math.sin(k * Math.PI) });
    }
  }

  destroy() {
    const parts = this.parts;
    if (!parts) return;
    for (const node of [parts.below, parts.staticShadows, parts.characterShadows, parts.fx]) {
      if (!node.destroyed) node.destroy({ children: true });
    }
    for (const { pool } of parts.sunPools) if (!pool.destroyed) pool.destroy();
    for (const pool of parts.liftPools) if (!pool.destroyed) pool.destroy();
    this.parts = null;
  }
}

function lerpToWhite(color, k) {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return (Math.round(r + (255 - r) * k) << 16) | (Math.round(g + (255 - g) * k) << 8) | Math.round(b + (255 - b) * k);
}
