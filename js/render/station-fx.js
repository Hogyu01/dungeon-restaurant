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
 * - (r13) 주인장이 화로 곁에 서 있으면 재료를 직접 나른다: 조리가 시작되면 보관고로 달려가 재료 보따리를 집어
 *   들고(아이콘이 꽂힌 자루) 화로로 돌아와 냄비에 털어 넣는다. 나르는 동안의 위치는 그림에만 쓰고(게임 속
 *   주인장 위치는 그대로), 조리 막대의 "보통" 구간이 오기 전에 끝나도록 조리 진행률에 맞춰 움직인다.
 *   주인장이 움직이거나 멀리 있거나 조리가 먼저 끝나면 그 자리에서 보따리를 냄비로 던지거나, 예전처럼
 *   재료가 선반에서 냄비로 날아간다.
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

// r13: 재료 나르기. 조리 진행률(0~1) 기준으로 "보통" 구간 시작보다 이만큼 앞서 끝낸다. 그만큼의 여유가
// 없으면(아주 짧은 조리) 나르지 않고 날아가는 연출을 쓴다. 단계 경계(나르기 진행률 0~1): 가기, 집기, 오기, 넣기.
const CARRY_LEAD = 0.04;
const CARRY_MIN_SPAN = 0.18;
const CARRY_REACH_PX = 72;
const CARRY_MAX_TRIP_PX = 300;
const CARRY_PHASE = Object.freeze({ grab: 0.36, back: 0.47, drop: 0.87 });
// 보따리를 냄비에 털어 넣을 때 재료 하나가 날아가는 시간·간격·높이(날아가는 연출보다 짧고 낮다).
const TOSS_MS = 300;
const TOSS_STAGGER_MS = 60;
const TOSS_LIFT = 12;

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
    // r13: 주인장이 재료를 나르는 중이면 그 상태(없으면 null), 보따리 그림, 보관고 칸.
    // holdCarryAt(QA 캡처 전용): 나르기 진행률(0~1)을 이 값에 멈춰 둔다.
    this.carry = null;
    this.carryBundle = null;
    this.storageRect = null;
    this.holdCarryAt = null;
    this.carrySerial = 0;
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

  /** chef: 게임 속 주인장 위치({x, y, moving}). 나르기를 시작할 수 있는지와 중간에 멈출지를 본다. */
  sync(stations, tick, calm, chef = null) {
    this.#syncStorage(stations?.storage ?? null, tick, calm);
    this.#syncStove(stations?.stove ?? null, tick, calm, chef);
    this.#syncCarry(stations?.stove ?? null, tick, calm, chef);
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

  #syncStove(stove, tick, calm, chef = null) {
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
      if (this.seenCookId !== undefined && !calm && !this.#startCarry(stove, cooking, chef, tick)) {
        this.#spawnHops(cooking.ingredients ?? []);
      }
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
      this.storageRect = null;
      return;
    }
    this.storageRect = { x: storage.x, y: storage.y, w: storage.w, h: storage.h };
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

  // ------------------------------------------------------------------ r13-craft: 재료 나르기 (begin)

  /**
   * 조리가 막 시작됐을 때 주인장이 직접 재료를 나를 수 있으면 나르기를 시작하고 true. 주인장이 화로 곁에 서
   * 있고, 보관고까지 너무 멀지 않고, "보통" 구간 전까지 나를 여유가 있어야 한다.
   */
  #startCarry(stove, cooking, chef, tick) {
    const rect = this.storageRect;
    if (!chef || chef.moving || !rect || !this.potPoint || !this.shelfPoint) return false;
    const stoveCenter = { x: stove.x + stove.w / 2, y: stove.y + stove.h / 2 };
    if (Math.hypot(chef.x - stoveCenter.x, chef.y - stoveCenter.y) > CARRY_REACH_PX) return false;
    // 보관고 앞 발 디딜 곳. 주인장과 같은 줄이면 옆으로 곧게 달린다.
    const front = rect.y + rect.h;
    const stand = { x: rect.x + rect.w / 2, y: Math.max(front + 10, Math.min(chef.y, front + 24)) };
    const trip = Math.hypot(stand.x - chef.x, stand.y - chef.y);
    if (trip < 16 || trip > CARRY_MAX_TRIP_PX) return false;
    const begin = Math.max(0, cooking.progress ?? 0);
    const end = (cooking.zones?.normalStart ?? 0) - CARRY_LEAD;
    if (end - begin < CARRY_MIN_SPAN) return false;
    this.carrySerial += 1;
    this.carry = {
      cookId: cooking.cookId,
      ingredients: (cooking.ingredients ?? []).filter(Boolean),
      from: { x: chef.x, y: chef.y },
      stand,
      begin,
      end,
      pos: { x: chef.x, y: chef.y },
      dir: stand.x >= chef.x ? "right" : "left",
      moving: false,
      grabbed: false,
      grabTick: null,
      dropped: false,
      hands: null,
      startTick: tick,
    };
    // 보관고 수는 조리 시작 때 줄지만, 톡 튀는 표시는 주인장이 선반에서 집을 때 보인다.
    if (this.storage) this.storage.popTick = -Infinity;
    return true;
  }

  #syncCarry(stove, tick, calm, chef) {
    this.lastTick = tick;
    const carry = this.carry;
    if (!carry) return;
    const cooking = stove?.cooking ?? null;
    if (calm || !cooking || cooking.cookId !== carry.cookId) {
      // 조리가 먼저 끝났거나 바뀌었다: 조용히 그만둔다.
      this.#endCarry(false);
      return;
    }
    // 주인장이 움직이면(손님에게 가는 등) 손에 든 보따리를 냄비로 던지고 그만둔다.
    if (!chef || chef.moving || Math.hypot(chef.x - carry.from.x, chef.y - carry.from.y) > 4) {
      this.#endCarry(true);
      return;
    }
    const span = Math.max(0.0001, carry.end - carry.begin);
    let c = Math.max(0, Math.min(1, ((cooking.progress ?? 0) - carry.begin) / span));
    if (Number.isFinite(this.holdCarryAt)) c = Math.max(0, Math.min(1, this.holdCarryAt));
    const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    // 출발·도착에서 조금 느려지되(반은 곧은 속도) 가장 빠른 순간이 너무 튀지 않게.
    const ease = (k) => 0.5 * k + 0.5 * k * k * (3 - 2 * k);
    const away = carry.stand.x >= carry.from.x ? "right" : "left";
    if (c >= CARRY_PHASE.grab && !carry.grabbed) this.#grabCarry(tick);
    if (c < CARRY_PHASE.grab) {
      carry.pos = lerp(carry.from, carry.stand, ease(c / CARRY_PHASE.grab));
      carry.dir = away;
      carry.moving = true;
    } else if (c < CARRY_PHASE.back) {
      // 선반 앞에서 손을 뻗어 보따리를 집는다(몸 늘이기는 renderer가 grabTick으로 그린다).
      carry.pos = { ...carry.stand };
      carry.dir = "up";
      carry.moving = false;
    } else if (c < CARRY_PHASE.drop) {
      carry.pos = lerp(carry.stand, carry.from, ease((c - CARRY_PHASE.back) / (CARRY_PHASE.drop - CARRY_PHASE.back)));
      carry.dir = away === "right" ? "left" : "right";
      carry.moving = true;
    } else {
      carry.pos = { ...carry.from };
      carry.dir = "up";
      carry.moving = false;
      if (!carry.dropped) this.#dropCarry();
      if (c >= 1) this.carry = null;
    }
  }

  #grabCarry(tick) {
    const carry = this.carry;
    carry.grabbed = true;
    carry.grabTick = tick;
    if (this.storage) {
      this.storage.popTick = tick;
      this.storage.popTone = -1;
    }
  }

  /** 화로 앞: 보따리를 털어 재료를 냄비로 짧게 던진다(풍덩). */
  #dropCarry() {
    const carry = this.carry;
    carry.dropped = true;
    const from = carry.hands ?? { x: carry.pos.x, y: carry.pos.y - 22 };
    this.#spawnHops(carry.ingredients, { from, ms: TOSS_MS, stagger: TOSS_STAGGER_MS, lift: TOSS_LIFT });
  }

  /** 나르기를 멈춘다. toss면 아직 냄비에 넣지 않은 재료를 지금 자리에서 냄비로 보낸다(집기 전이면 선반에서). */
  #endCarry(toss) {
    const carry = this.carry;
    this.carry = null;
    if (!carry || !toss || carry.dropped) return;
    if (carry.grabbed && carry.hands) {
      this.#spawnHops(carry.ingredients, { from: carry.hands, ms: TOSS_MS + 120, stagger: TOSS_STAGGER_MS, lift: TOSS_LIFT + 8 });
    } else {
      this.#spawnHops(carry.ingredients);
    }
  }

  /**
   * renderer가 주인장을 그릴 때 게임 속 위치 대신 쓸 모습(나르는 중이 아니면 null): 위치, 방향, 걷는지,
   * 선반에서 집은 틱(그때 몸을 늘인다). 표시 전용이다.
   */
  carryPose() {
    const carry = this.carry;
    if (!carry) return null;
    return { x: carry.pos.x, y: carry.pos.y, dir: carry.dir, moving: carry.moving, grabTick: carry.grabTick };
  }

  #ensureBundle() {
    if (this.carryBundle) return this.carryBundle;
    const root = new PIXI.Container();
    root.label = "station.carry.bundle";
    // 자루 위로 재료 아이콘 세 개가 삐죽 나온다(아이콘을 먼저 놓고 자루가 아래쪽을 가린다).
    const icons = [];
    for (let index = 0; index < 3; index += 1) {
      const icon = new PIXI.Sprite();
      icon.anchor.set(0.5);
      icon.visible = false;
      icons.push(icon);
      root.addChild(icon);
    }
    const sack = new PIXI.Graphics();
    sack.roundRect(-8, -4, 16, 10, 4).fill({ color: 0xa0723e }).stroke({ width: 1, color: 0x2e1a0c });
    sack.rect(-6, -2, 6, 1).fill({ color: 0xc8955a });
    sack.rect(-5, 3, 10, 1).fill({ color: 0x74491f });
    sack.rect(-1, -1, 1, 5).fill({ color: 0x74491f });
    sack.rect(-6, -5, 12, 2).fill({ color: 0x5a3818 });
    sack.rect(-7, -5, 2, 2).fill({ color: 0xd8b070 });
    sack.rect(5, -5, 2, 2).fill({ color: 0xd8b070 });
    root.addChild(sack);
    this.container.addChild(root);
    this.carryBundle = { root, icons, key: null };
    return this.carryBundle;
  }

  /**
   * 주인장 손에 든 보따리(나르는 중, 집은 뒤 넣기 전). renderer가 주인장을 그린 뒤 그 몸짓(pose.lift)과 함께
   * 부른다. 집는 순간에는 선반에서 손으로 톡 올라온다.
   */
  syncCarryBundle(pose = null) {
    const carry = this.carry;
    if (!carry || !carry.grabbed || carry.dropped) {
      if (this.carryBundle) this.carryBundle.root.visible = false;
      return;
    }
    const bundle = this.#ensureBundle();
    const sources = carry.ingredients.slice(0, 3);
    const key = sources.map((src) => (this.textureFor(src) ? src : "-")).join("|");
    if (key !== bundle.key) {
      bundle.key = key;
      const textures = sources.map((src) => this.textureFor(src)).filter(Boolean);
      bundle.icons.forEach((icon, index) => {
        const texture = textures[index] ?? null;
        icon.visible = Boolean(texture);
        if (!texture) return;
        icon.texture = texture;
        icon.width = 11;
        icon.height = 11;
        const spread = textures.length === 1 ? 0 : (index - (textures.length - 1) / 2) * 6;
        icon.position.set(spread, -5 - (index === 1 ? 1 : 0));
        icon.rotation = (index - 1) * 0.25;
      });
    }
    const lift = pose?.lift ?? 0;
    const facing = carry.dir === "right" ? 1 : carry.dir === "left" ? -1 : 0;
    // 걸을 때는 가슴 앞, 선반·화로 앞에서는 조금 들어 올린다.
    const hands = {
      x: Math.round(carry.pos.x + facing * 7),
      y: Math.round(carry.pos.y - (carry.moving ? 10 : 14) - lift),
    };
    carry.hands = hands;
    bundle.root.visible = true;
    const age = (this.lastTick ?? 0) - (carry.grabTick ?? 0);
    const GRAB_TICKS = 10;
    if (age >= 0 && age < GRAB_TICKS && this.shelfPoint) {
      const t = age / GRAB_TICKS;
      const e = easeOutCubic(t);
      bundle.root.position.set(
        Math.round(this.shelfPoint.x + (hands.x - this.shelfPoint.x) * e),
        Math.round(this.shelfPoint.y + (hands.y - this.shelfPoint.y) * e - Math.sin(t * Math.PI) * 8),
      );
      bundle.root.scale.set(0.6 + 0.4 * e);
      bundle.root.rotation = 0;
      return;
    }
    bundle.root.position.set(hands.x, hands.y);
    bundle.root.scale.set(1);
    // 걸음에 맞춰 살짝 흔들린다.
    bundle.root.rotation = carry.moving ? Math.sin((this.lastTick ?? 0) * 0.5) * 0.08 : 0;
  }

  // ------------------------------------------------------------------ r13-craft: 재료 나르기 (end)

  /** 조리 시작: 재료 아이콘(최대 5개)이 보관고 선반에서 냄비로 하나씩 날아간다. 선반이나 냄비가 안 보이면 건너뛴다. */
  #spawnHops(sources, { from = this.shelfPoint, ms = HOP_MS, stagger = HOP_STAGGER_MS, lift = HOP_LIFT } = {}) {
    const startMs = nowMs();
    if (!from || !this.potPoint || sources.length === 0) return;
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
      this.hops.push({ src, sprite, splash, startMs: startMs + index * stagger, from: { ...from }, sized: false, ms, lift });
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
      const flight = hop.ms ?? HOP_MS;
      const done = calm || !pot || age >= flight + HOP_SPLASH_MS;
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
      if (age < flight) {
        // 선반에서 톡 튀어나와 포물선으로 날아가고, 냄비에 가까워지면 작아지며 들어간다.
        const t = age / flight;
        const arcAt = (k) => {
          const e = k * k * (3 - 2 * k);
          return {
            x: hop.from.x + (pot.x - hop.from.x) * e,
            y: hop.from.y + (pot.y - 2 - hop.from.y) * e - Math.sin(k * Math.PI) * (hop.lift ?? HOP_LIFT),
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
      const p = (age - flight) / HOP_SPLASH_MS;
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
    this.carryBundle?.root.destroy({ children: true });
    this.carryBundle = null;
    this.carry = null;
    this.stove?.root.destroy({ children: true });
    this.storage?.root.destroy({ children: true });
    this.stove = null;
    this.storage = null;
    this.stoveLight = null;
    this.stoveMarker = null;
  }
}
