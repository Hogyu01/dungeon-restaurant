import * as PIXI from "../libs/pixijs/pixi.min.js";

/**
 * 설비가 일하는 모습(표시 전용, 그림 파일 없이 코드로 그린다).
 * - 화로: 조리 중이면 불빛이 커지고 냄비에서 김이 오르며, 화로 위에 작은 타이밍 막대(완벽 구간 초록, 탐 빨강)와
 *   바늘이 움직인다. 조리가 끝나면 판정에 맞는 짧은 연출(완벽: 빛 고리, 보통: 김 한 번, 탐: 검은 연기).
 * - 보관고: 선반 오른쪽 위에 재고 수 표시. 재고가 적으면 빨갛게 바뀌고 느낌표가 붙는다. 수가 바뀌거나
 *   재료 아이콘이 날아와 닿으면(pulse) 톡 튄다.
 * 움직임은 렌더 틱으로만 계산하고(게임 상태·시간과 무관), "동작 줄이기"면 튀는 연출을 건너뛴다.
 */

// 화로 그림(64px을 0.8배, anchor 0.5/0.8) 안에서 냄비 입구와 불구멍의 위치(설비 칸 기준 오프셋).
const STOVE_POT = Object.freeze({ dx: 1, dy: -17 });
const STOVE_MOUTH = Object.freeze({ dx: 0, dy: 7 });
const GAUGE = Object.freeze({ width: 36, height: 5, dy: -42 });
const STEAM_PUFFS = 4;
const STEAM_CYCLE_TICKS = 48;
const POP_TICKS = 14;

const PHASE_NEEDLE_COLOR = Object.freeze({ raw: 0xfff7e0, normal: 0xffe39a, perfect: 0xd8ffb0, burnt: 0xffa090 });

function easeOutCubic(t) {
  return 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
}

export class StationFx {
  constructor({ container, glowTexture = null }) {
    this.container = container;
    this.glowTexture = glowTexture;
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
    this.#syncStove(stations?.stove ?? null, tick, calm);
    this.#syncStorage(stations?.storage ?? null, tick, calm);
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
    if (glow) root.addChild(glow);
    root.addChild(steam, burst, gauge);
    this.container.addChild(root);
    this.stove = { root, glow, steam, burst, gauge, heat: 0 };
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
    // 불 세기: 조리 중이면 1, 끝나면 천천히 0으로.
    fx.heat += ((cooking ? 1 : 0) - fx.heat) * (cooking ? 0.2 : 0.06);
    if (fx.heat < 0.01) fx.heat = 0;
    if (this.stoveLight) this.stoveLight.boost = 1 + fx.heat * 0.9;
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
    root.addChild(background, crate, label, warning);
    this.container.addChild(root);
    this.storage = { root, background, crate, label, warning, units: null, low: null, pulse: null, popTick: -Infinity, popTone: 0 };
    return this.storage;
  }

  #syncStorage(storage, tick, calm) {
    if (!storage) {
      if (this.storage) this.storage.root.visible = false;
      return;
    }
    const fx = this.#ensureStorage();
    fx.root.visible = true;
    if (fx.units !== null && storage.units !== fx.units) {
      fx.popTick = tick;
      fx.popTone = storage.units > fx.units ? 1 : -1;
    }
    if (fx.pulse !== null && storage.pulse !== fx.pulse) {
      fx.popTick = tick;
      fx.popTone = 1;
    }
    fx.pulse = storage.pulse;
    if (storage.units !== fx.units || storage.low !== fx.low) {
      fx.units = storage.units;
      fx.low = storage.low;
      fx.label.text = String(storage.units);
      const width = 7 + 3 + Math.ceil(fx.label.width) + 6;
      fx.background.clear();
      fx.background.roundRect(-width / 2, -6.5, width, 13, 3)
        .fill({ color: storage.low ? 0x6e231a : 0x1e140e, alpha: 0.92 })
        .stroke({ width: 1, color: storage.low ? 0xff9a86 : 0xc99a3e });
      fx.crate.position.set(-width / 2 + 3, -3);
      fx.label.position.set(-width / 2 + 3 + 7 + 3, 0);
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

  destroy() {
    this.stove?.root.destroy({ children: true });
    this.storage?.root.destroy({ children: true });
    this.stove = null;
    this.storage = null;
    this.stoveLight = null;
    this.stoveMarker = null;
  }
}
