import * as PIXI from "../libs/pixijs/pixi.min.js";

/**
 * 설비가 일하는 모습(표시 전용, 그림 파일 없이 코드로 그린다).
 * - 화로: 조리 중이면 불빛이 커지고 냄비에서 김이 오르며, 화로 위에 작은 타이밍 막대(완벽 구간 초록, 탐 빨강)와
 *   바늘이 움직인다. 조리가 끝나면 판정에 맞는 짧은 연출(완벽: 빛 고리, 보통: 김 한 번, 탐: 검은 연기).
 * - 보관고: 선반 오른쪽 위에 재고 수 표시. 재고가 적으면 빨갛게 바뀌고 느낌표가 붙는다. 수가 바뀌거나
 *   재료 아이콘이 날아와 닿으면(pulse) 톡 튄다.
 * - (r11) 보관고 표시에는 많이 가진 재료 아이콘 세 개가 수와 함께 붙는다. 영업 중에는 팔 접시가 하나 이하로
 *   남으면 빨갛게 바뀐다(곧 만들 수 없게 된다는 경고).
 * - (r11) 조리를 시작하면 그 요리의 재료 아이콘이 보관고 선반에서 하나씩 튀어나와 화로 냄비로 포물선을 그리며
 *   떨어지고(풍덩), 화로 위에는 지금 끓이는 요리 아이콘이 타이밍 막대 옆에 뜬다.
 * 움직임은 렌더 틱으로만 계산하고(게임 상태·시간과 무관), "동작 줄이기"면 튀는 연출을 건너뛴다.
 */

// 화로 그림(64px을 0.8배, anchor 0.5/0.8) 안에서 냄비 입구와 불구멍의 위치(설비 칸 기준 오프셋).
const STOVE_POT = Object.freeze({ dx: 1, dy: -17 });
const STOVE_MOUTH = Object.freeze({ dx: 0, dy: 7 });
const GAUGE = Object.freeze({ width: 36, height: 5, dy: -42 });
const STEAM_PUFFS = 4;
const STEAM_CYCLE_TICKS = 48;
const POP_TICKS = 14;

// 재료가 보관고에서 냄비로 날아가는 연출(실제 ms, 느린 화면에서도 같은 길이): 한 개가 날아가는 시간,
// 다음 개까지의 간격, 풍덩 시간, 포물선 높이.
const HOP_MS = 520;
const HOP_STAGGER_MS = 120;
const HOP_SPLASH_MS = 220;
const HOP_LIFT = 30;

function nowMs() {
  return globalThis.performance?.now?.() ?? Date.now();
}
const STOCK_ICON_PX = 10;

const PHASE_NEEDLE_COLOR = Object.freeze({ raw: 0xfff7e0, normal: 0xffe39a, perfect: 0xd8ffb0, burnt: 0xffa090 });

function easeOutCubic(t) {
  return 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
}

export class StationFx {
  /** textureFor(path): 불러 둔 텍스처를 돌려주고, 아직이면 불러오기를 시작하고 null(다음 틱에 다시 묻는다). */
  constructor({ container, glowTexture = null, textureFor = null }) {
    this.container = container;
    this.glowTexture = glowTexture;
    this.textureFor = typeof textureFor === "function" ? textureFor : () => null;
    // 재료가 냄비로 날아가는 중인 아이콘들, 마지막으로 본 조리 id, 날아갈 출발점(보관고 선반).
    this.hops = [];
    this.hopLayer = null;
    this.seenCookId = undefined;
    this.shelfPoint = null;
    // QA 캡처 전용: 첫 재료가 출발하고 이만큼(ms) 지난 모습에서 멈춰 둔다(null이면 평소처럼).
    this.holdHopAt = null;
    this.stove = null;
    this.storage = null;
    this.stoveLight = null;
    this.stoveMarker = null;
    this.potPoint = null;
  }

  /** 화로 근처 조명과 화로 위 상호작용 표시. 조리 중에는 빛을 키우고 표시를 잠시 숨긴다. */
  bindStove({ light = null, marker = null } = {}) {
    this.stoveLight = light;
    this.stoveMarker = marker;
  }

  sync(stations, tick, calm) {
    this.#syncStorage(stations?.storage ?? null, tick, calm);
    this.#syncStove(stations?.stove ?? null, tick, calm);
    this.#syncHops(calm);
  }

  #ensureStove() {
    if (this.stove) return this.stove;
    const root = new PIXI.Container();
    root.label = "station.stove.fx";
    let glow = null;
    if (this.glowTexture) {
      glow = new PIXI.Sprite(this.glowTexture);
      glow.anchor.set(0.5);
      glow.tint = 0xff8a3a;
      glow.blendMode = "add";
      glow.alpha = 0;
    }
    const steam = new PIXI.Graphics();
    const burst = new PIXI.Graphics();
    const gauge = new PIXI.Graphics();
    // 지금 끓이는 요리: 타이밍 막대 왼쪽의 작은 둥근 칸에 요리 아이콘.
    const dishFrame = new PIXI.Graphics();
    dishFrame.roundRect(-8, -8, 16, 16, 4).fill({ color: 0x1e140e, alpha: 0.92 }).stroke({ width: 1, color: 0xc99a3e });
    const dish = new PIXI.Sprite();
    dish.anchor.set(0.5);
    const dishBadge = new PIXI.Container();
    dishBadge.addChild(dishFrame, dish);
    dishBadge.visible = false;
    if (glow) root.addChild(glow);
    root.addChild(steam, burst, gauge, dishBadge);
    this.container.addChild(root);
    this.stove = { root, glow, steam, burst, gauge, dishBadge, dish, dishSrc: null, heat: 0 };
    return this.stove;
  }

  #syncStove(stove, tick, calm) {
    if (!stove) {
      if (this.stove) this.stove.root.visible = false;
      this.potPoint = null;
      return;
    }
    const fx = this.#ensureStove();
    fx.root.visible = true;
    const cx = stove.x + stove.w / 2;
    const cy = stove.y + stove.h / 2;
    this.potPoint = { x: cx + STOVE_POT.dx, y: cy + STOVE_POT.dy };
    const cooking = stove.cooking ?? null;
    const result = stove.result ?? null;
    // 새 조리가 시작되면 재료가 보관고에서 냄비로 날아온다(처음 본 화면이 이미 조리 중이면 날리지 않는다).
    const cookId = cooking?.cookId ?? null;
    if (cookId !== null && cookId !== this.seenCookId) {
      if (this.seenCookId !== undefined && !calm) this.#spawnHops(cooking.ingredients ?? []);
    }
    if (cookId !== null || this.seenCookId === undefined) this.seenCookId = cookId;
    // 불 세기: 조리 중이면 1, 끝나면 천천히 0으로.
    fx.heat += ((cooking ? 1 : 0) - fx.heat) * (cooking ? 0.2 : 0.06);
    if (fx.heat < 0.01) fx.heat = 0;
    // r13-light: 조리 중 화로 빛을 더 세게(1.9 → 2.2배). 렌더러가 boost만큼 웅덩이를 넓히고 빠르게 일렁이게 한다.
    if (this.stoveLight) this.stoveLight.boost = 1 + fx.heat * 1.2;
    if (this.stoveMarker) this.stoveMarker.visible = !cooking && !result;

    if (fx.glow) {
      const flicker = calm ? 0 : Math.sin(tick * 0.31) * 0.08 + Math.sin(tick * 0.83) * 0.05;
      fx.glow.x = Math.round(cx + STOVE_MOUTH.dx);
      fx.glow.y = Math.round(cy + STOVE_MOUTH.dy);
      const size = 40 + fx.heat * 18;
      fx.glow.width = size;
      fx.glow.height = size * 0.8;
      fx.glow.alpha = fx.heat * (0.55 + flicker);
      fx.glow.visible = fx.heat > 0;
    }

    // 김: 냄비 입구에서 작은 구름이 올라가며 커지고 옅어진다.
    fx.steam.clear();
    if (fx.heat > 0.05) {
      for (let index = 0; index < STEAM_PUFFS; index += 1) {
        const cycle = calm ? 0.45 : ((tick + index * (STEAM_CYCLE_TICKS / STEAM_PUFFS)) % STEAM_CYCLE_TICKS) / STEAM_CYCLE_TICKS;
        const sway = calm ? 0 : Math.sin((tick + index * 13) * 0.09) * 3;
        const x = this.potPoint.x + (index - 1.5) * 3 + sway;
        const y = this.potPoint.y - cycle * 22;
        const radius = 2 + cycle * 4;
        const alpha = fx.heat * 0.75 * (cycle < 0.2 ? cycle / 0.2 : 1 - (cycle - 0.2) / 0.8);
        fx.steam.circle(Math.round(x), Math.round(y), radius).fill({ color: 0xf2ece4, alpha: Math.max(0, alpha) });
      }
    }

    // 타이밍 막대: 화로 위. 판정 구간은 패널과 같은 비율이다.
    fx.gauge.clear();
    if (cooking) {
      const left = Math.round(cx - GAUGE.width / 2);
      const top = Math.round(stove.y + GAUGE.dy);
      const at = (ratio) => left + Math.round(ratio * GAUGE.width);
      const { zones } = cooking;
      fx.gauge.rect(left - 2, top - 2, GAUGE.width + 4, GAUGE.height + 4).fill({ color: 0x140c0a });
      fx.gauge.rect(left, top, GAUGE.width, GAUGE.height).fill({ color: 0x4a3a2c });
      fx.gauge.rect(at(zones.normalStart), top, Math.max(1, at(zones.normalEnd) - at(zones.normalStart)), GAUGE.height).fill({ color: 0xc8963c });
      fx.gauge.rect(at(zones.successStart), top, Math.max(1, at(zones.successEnd) - at(zones.successStart)), GAUGE.height).fill({ color: 0x8ad850 });
      fx.gauge.rect(at(zones.normalEnd), top, Math.max(0, left + GAUGE.width - at(zones.normalEnd)), GAUGE.height).fill({ color: 0x8a2f22 });
      const needleX = at(cooking.progress);
      const needleColor = PHASE_NEEDLE_COLOR[cooking.phase] ?? 0xffffff;
      fx.gauge.rect(needleX - 2, top - 3, 4, GAUGE.height + 6).fill({ color: 0x140c0a });
      fx.gauge.rect(needleX - 1, top - 2, 2, GAUGE.height + 4).fill({ color: needleColor });
      if (cooking.phase === "perfect" && !calm) {
        const pulse = 0.35 + 0.35 * Math.abs(Math.sin(tick * 0.25));
        fx.gauge.rect(left - 3, top - 3, GAUGE.width + 6, GAUGE.height + 6).stroke({ width: 1, color: 0xd8ffb0, alpha: pulse });
      }
    }

    // 지금 끓이는 요리 아이콘(막대 왼쪽). 김 속에서 살짝 들썩인다.
    const dishSrc = cooking?.dishSrc ?? null;
    const dishTexture = dishSrc ? this.textureFor(dishSrc) : null;
    if (dishTexture && fx.dishSrc !== dishSrc) {
      fx.dish.texture = dishTexture;
      fx.dish.width = 13;
      fx.dish.height = 13;
      fx.dishSrc = dishSrc;
    }
    fx.dishBadge.visible = Boolean(cooking && dishTexture);
    if (fx.dishBadge.visible) {
      const bob = calm ? 0 : Math.round(Math.sin(tick * 0.12) * 1);
      fx.dishBadge.position.set(Math.round(cx - GAUGE.width / 2 - 12), Math.round(stove.y + GAUGE.dy + GAUGE.height / 2 + bob));
    }

    // 조리가 끝난 순간(ageMs: 끝난 뒤 흐른 시뮬레이션 시간).
    fx.burst.clear();
    if (result && !calm) this.#drawResult(fx.burst, result, this.potPoint);
  }

  #drawResult(graphics, result, pot) {
    const p = Math.max(0, Math.min(1, result.ageMs / 600));
    if (p >= 1) return;
    if (result.judgment === "SUCCESS") {
      // 완벽: 연둣빛 고리가 퍼지고 빛살 여섯 줄이 튄다.
      const radius = 4 + 18 * easeOutCubic(p);
      graphics.circle(pot.x, pot.y - 4, radius).stroke({ width: 2, color: 0xd8ffb0, alpha: 1 - p });
      const inner = 6 + 14 * easeOutCubic(p);
      const length = 6 * (1 - p);
      for (let index = 0; index < 6; index += 1) {
        const angle = (index / 6) * Math.PI * 2 - Math.PI / 2;
        graphics.moveTo(pot.x + Math.cos(angle) * inner, pot.y - 4 + Math.sin(angle) * inner)
          .lineTo(pot.x + Math.cos(angle) * (inner + length), pot.y - 4 + Math.sin(angle) * (inner + length));
      }
      graphics.stroke({ width: 2, color: 0xfff2b0, alpha: 1 - p });
      return;
    }
    if (result.judgment === "NORMAL") {
      // 보통: 따뜻한 김 한 번.
      graphics.circle(pot.x, pot.y - 6 - 10 * p, 4 + 6 * p).fill({ color: 0xffe8c8, alpha: 0.7 * (1 - p) });
      return;
    }
    // 탐: 검은 연기 세 덩이가 올라간다.
    for (let index = 0; index < 3; index += 1) {
      const local = Math.max(0, Math.min(1, p * 1.3 - index * 0.15));
      if (local <= 0) continue;
      graphics.circle(pot.x + (index - 1) * 6, pot.y - 4 - local * 20, 3 + local * 5)
        .fill({ color: 0x2c2826, alpha: 0.85 * (1 - local) });
    }
  }

  #ensureStorage() {
    if (this.storage) return this.storage;
    const root = new PIXI.Container();
    root.label = "station.storage.stock";
    const background = new PIXI.Graphics();
    const crate = new PIXI.Graphics();
    crate.rect(0, 0, 7, 6).fill({ color: 0xb07a3c });
    crate.rect(0, 0, 7, 1).fill({ color: 0xe0a85c });
    crate.rect(0, 2, 7, 1).fill({ color: 0x6e4422 });
    crate.rect(3, 0, 1, 6).fill({ color: 0x6e4422 });
    // 많이 가진 재료 아이콘 세 칸(텍스처가 아직이면 상자 그림만 보인다).
    const icons = [];
    for (let index = 0; index < 3; index += 1) {
      const icon = new PIXI.Sprite();
      icon.anchor.set(0, 0.5);
      icon.visible = false;
      icons.push(icon);
    }
    const label = new PIXI.Text({
      text: "0",
      style: {
        fontFamily: "Pixelify Sans, monospace",
        fontSize: 9,
        fontWeight: "bold",
        fill: 0xfff1d6,
        stroke: { color: 0x140c0a, width: 2, join: "round" },
      },
    });
    label.anchor.set(0, 0.5);
    const warning = new PIXI.Graphics();
    warning.circle(0, 0, 4.5).fill({ color: 0xe0685c }).stroke({ width: 1, color: 0x140c0a });
    warning.rect(-0.75, -2.8, 1.5, 3.4).fill({ color: 0xffffff });
    warning.rect(-0.75, 1.4, 1.5, 1.4).fill({ color: 0xffffff });
    root.addChild(background, crate, ...icons, label, warning);
    this.container.addChild(root);
    this.storage = { root, background, crate, icons, label, warning, units: null, low: null, key: null, pulse: null, popTick: -Infinity, popTone: 0 };
    return this.storage;
  }

  #syncStorage(storage, tick, calm) {
    if (!storage) {
      if (this.storage) this.storage.root.visible = false;
      this.shelfPoint = null;
      return;
    }
    const fx = this.#ensureStorage();
    fx.root.visible = true;
    // 재료가 튀어나올 곳: 선반 그림 위쪽 가운데.
    this.shelfPoint = { x: storage.x + storage.w / 2, y: storage.y + storage.h / 2 - 18 };
    if (fx.units !== null && storage.units !== fx.units) {
      fx.popTick = tick;
      fx.popTone = storage.units > fx.units ? 1 : -1;
    }
    if (fx.pulse !== null && storage.pulse !== fx.pulse) {
      fx.popTick = tick;
      fx.popTone = 1;
    }
    fx.pulse = storage.pulse;
    const textures = (storage.stock ?? []).slice(0, 3).map((entry) => (entry?.src ? this.textureFor(entry.src) : null));
    const key = textures.map((texture) => (texture ? texture.uid ?? "t" : "-")).join(",");
    if (storage.units !== fx.units || storage.low !== fx.low || key !== fx.key) {
      fx.units = storage.units;
      fx.low = storage.low;
      fx.key = key;
      fx.label.text = String(storage.units);
      const shown = textures.filter(Boolean);
      fx.crate.visible = shown.length === 0;
      const lead = shown.length > 0 ? shown.length * (STOCK_ICON_PX + 1) - 1 : 7;
      const width = 3 + lead + 3 + Math.ceil(fx.label.width) + 5;
      fx.background.clear();
      fx.background.roundRect(-width / 2, -7, width, 14, 3)
        .fill({ color: storage.low ? 0x6e231a : 0x1e140e, alpha: 0.92 })
        .stroke({ width: 1, color: storage.low ? 0xff9a86 : 0xc99a3e });
      fx.crate.position.set(-width / 2 + 3, -3);
      fx.icons.forEach((icon, index) => {
        const texture = shown[index] ?? null;
        icon.visible = Boolean(texture);
        if (!texture) return;
        icon.texture = texture;
        icon.width = STOCK_ICON_PX;
        icon.height = STOCK_ICON_PX;
        icon.position.set(-width / 2 + 3 + index * (STOCK_ICON_PX + 1), 0);
      });
      fx.label.position.set(-width / 2 + 3 + lead + 3, 0);
      fx.warning.position.set(width / 2, -6);
      fx.width = width;
    }
    fx.warning.visible = storage.low;
    if (storage.low && !calm) fx.warning.alpha = 0.65 + 0.35 * Math.abs(Math.sin(tick * 0.08));
    else fx.warning.alpha = 1;
    // 선반 그림 오른쪽 위(상호작용 표시와 겹치지 않게).
    fx.root.x = Math.round(storage.x + storage.w / 2 + 20);
    fx.root.y = Math.round(storage.y - 18);
    const age = tick - fx.popTick;
    if (!calm && age >= 0 && age < POP_TICKS) {
      const grow = 4;
      const scale = age < grow ? 1 + 0.4 * (age / grow) : 1 + 0.4 * (1 - easeOutCubic((age - grow) / (POP_TICKS - grow)));
      fx.root.scale.set(scale);
      fx.label.tint = fx.popTone > 0 ? 0xb6f27c : 0xff9a86;
    } else {
      fx.root.scale.set(1);
      fx.label.tint = 0xffffff;
    }
  }

  /** 조리 시작: 재료 아이콘(최대 5개)이 보관고 선반에서 냄비로 하나씩 날아간다. 선반이나 냄비가 안 보이면 건너뛴다. */
  #spawnHops(sources) {
    const startMs = nowMs();
    if (!this.shelfPoint || !this.potPoint || sources.length === 0) return;
    if (!this.hopLayer) {
      this.hopLayer = new PIXI.Container();
      this.hopLayer.label = "station.ingredient.hops";
      this.container.addChild(this.hopLayer);
    }
    sources.slice(0, 5).forEach((src, index) => {
      const sprite = new PIXI.Sprite();
      sprite.anchor.set(0.5);
      sprite.visible = false;
      const splash = new PIXI.Graphics();
      this.hopLayer.addChild(sprite, splash);
      this.hops.push({ src, sprite, splash, startMs: startMs + index * HOP_STAGGER_MS, from: { ...this.shelfPoint }, sized: false });
    });
  }

  #syncHops(calm) {
    if (this.hops.length === 0) return;
    const clock = nowMs();
    const now = Number.isFinite(this.holdHopAt) ? Math.min(clock, this.hops[0].startMs + this.holdHopAt) : clock;
    const pot = this.potPoint;
    const keep = [];
    for (const hop of this.hops) {
      const age = now - hop.startMs;
      const done = calm || !pot || age >= HOP_MS + HOP_SPLASH_MS;
      if (done) {
        hop.sprite.destroy();
        hop.splash.destroy();
        continue;
      }
      keep.push(hop);
      const texture = this.textureFor(hop.src);
      if (texture && !hop.sized) {
        hop.sprite.texture = texture;
        hop.sprite.width = 13;
        hop.sprite.height = 13;
        hop.base = hop.sprite.scale.y;
        hop.sized = true;
      }
      hop.splash.clear();
      if (age < 0) {
        hop.sprite.visible = false;
        continue;
      }
      if (age < HOP_MS) {
        // 선반에서 톡 튀어나와 포물선으로 날아가고, 냄비에 가까워지면 작아지며 들어간다.
        const t = age / HOP_MS;
        const arcAt = (k) => {
          const e = k * k * (3 - 2 * k);
          return {
            x: hop.from.x + (pot.x - hop.from.x) * e,
            y: hop.from.y + (pot.y - 2 - hop.from.y) * e - Math.sin(k * Math.PI) * HOP_LIFT,
          };
        };
        const at = arcAt(t);
        hop.sprite.visible = hop.sized;
        hop.sprite.x = Math.round(at.x);
        hop.sprite.y = Math.round(at.y);
        // 지나온 길에 옅은 점 세 개(선반에서 냄비까지 이어져 보이게).
        for (let back = 1; back <= 3 && hop.sized; back += 1) {
          const k = t - back * 0.07;
          if (k <= 0) break;
          const dot = arcAt(k);
          hop.splash.circle(Math.round(dot.x), Math.round(dot.y), 1.6 - back * 0.3).fill({ color: 0xfff2d8, alpha: 0.5 - back * 0.13 });
        }
        hop.sprite.rotation = (t - 0.5) * 0.9;
        const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.5 : t > 0.8 ? 1.1 - ((t - 0.8) / 0.2) * 0.5 : 1.1;
        if (hop.base) hop.sprite.scale.set(hop.base * pop);
        continue;
      }
      // 풍덩: 냄비 입구에서 물방울 고리가 퍼진다.
      hop.sprite.visible = false;
      const p = (age - HOP_MS) / HOP_SPLASH_MS;
      hop.splash.ellipse(pot.x, pot.y, 3 + 7 * p, 1.5 + 2.5 * p).stroke({ width: 1, color: 0xfff2d8, alpha: 0.9 * (1 - p) });
      for (let index = 0; index < 3; index += 1) {
        const dx = (index - 1) * (3 + 5 * p);
        hop.splash.circle(pot.x + dx, pot.y - 3 - Math.sin(p * Math.PI) * 6 + (index === 1 ? -2 : 0), 1.2)
          .fill({ color: 0xfff2d8, alpha: 0.9 * (1 - p) });
      }
    }
    this.hops = keep;
  }

  destroy() {
    for (const hop of this.hops) {
      hop.sprite.destroy();
      hop.splash.destroy();
    }
    this.hops = [];
    this.hopLayer?.destroy({ children: true });
    this.hopLayer = null;
    this.stove?.root.destroy({ children: true });
    this.storage?.root.destroy({ children: true });
    this.stove = null;
    this.storage = null;
    this.stoveLight = null;
    this.stoveMarker = null;
  }
}
