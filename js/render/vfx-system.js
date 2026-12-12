/**
 * Task 32 — design.md 11.1 vfxContainer: "committed event에서 파생한 결과 중립 World VFX".
 * simulationTimeMs만으로 age를 계산하는 순수 스폰/정리 큐다 — PixiJS Ticker/RAF/wall-clock을
 * 쓰지 않는다. PixiWorldRenderer가 이 큐를 읽어 스프라이트를 만들고 지운다.
 */
export class VfxSystem {
  constructor(sheetConfig) {
    this.sheetConfig = sheetConfig;
    this._active = [];
    this._nextInstanceId = 0;
  }

  /** bootstrap.js의 committed event 구독이 호출한다. */
  spawn({ vfxId, x, y, atMs }) {
    const definition = this.sheetConfig.vfx.find((entry) => entry.id === vfxId);
    if (!definition) return null;
    const durationMs = Math.ceil((this.sheetConfig.vfxSheet.frameCount / definition.fps) * 1000);
    const instanceId = `vfx:${this._nextInstanceId++}`;
    this._active.push({ instanceId, vfxId, x, y, startedAtMs: atMs, durationMs, fps: definition.fps, anchor: definition.anchor });
    return instanceId;
  }

  /**
   * 판매 금액 같은 떠오르는 글자. 스프라이트 시트 없이 renderer가 글자로 그린다.
   * 위치·시간 계산은 스프라이트 vfx와 같은 simulationTimeMs 기준이다.
   * - delayMs: 여러 줄을 한 묶음으로 띄울 때 이 줄이 나타나는 시점(atMs 기준). 떠오름·사라짐은
   *   묶음 전체가 atMs부터 같이 움직여 줄 간격이 늘 같다. 나타나기 전에는 목록에 나오지 않는다.
   * - ownerId: 글자가 누구 머리 위에 떴는지(손님 guestId). renderer가 그동안 그 손님 말풍선을 잠시 접는다.
   */
  spawnText({ text, x, y, atMs, durationMs = 1100, color = 0xffd45a, icon = null, size = null, delayMs = 0, ownerId = null }) {
    if (typeof text !== "string" || text.length === 0) return null;
    const instanceId = `vfx:${this._nextInstanceId++}`;
    const delay = Number.isFinite(delayMs) && delayMs > 0 ? Math.min(delayMs, durationMs) : 0;
    this._active.push({
      instanceId, kind: "text", text, color, icon, size, x, y, startedAtMs: atMs, durationMs, delayMs: delay, ownerId,
    });
    return instanceId;
  }

  /**
   * 코드로 그리는 짧은 연출(이미지 없음). shape:
   * - "plate": 손님이 받은 요리(recipeId 그림)가 말풍선 자리에서 톡 튀어 탁자로 내려앉는다.
   * - "flash": 완벽 조리 — 하얀 빛이 잠깐 번진다.
   * - "burst": 팁 — 주황 빛살이 작게 터진다.
   * - "puff": 주문 실패 — 붉은 연기가 퍼지고 깨진 접시 조각이 튄다.
   * 모양 계산은 renderer가 하고, 여기서는 시작·만료만 simulationTimeMs로 관리한다.
   */
  spawnShape({ shape, x, y, atMs, durationMs = 560, color = 0xffffff, recipeId = null }) {
    if (!["plate", "flash", "burst", "puff"].includes(shape)) return null;
    const instanceId = `vfx:${this._nextInstanceId++}`;
    this._active.push({ instanceId, kind: "shape", shape, color, recipeId, x, y, startedAtMs: atMs, durationMs });
    return instanceId;
  }

  /** simulationTimeMs 기준으로 만료된 항목을 지우고, 지금 살아있는 항목들의 프레임을 계산해 돌려준다. */
  update(simulationTimeMs) {
    this._active = this._active.filter((entry) => simulationTimeMs - entry.startedAtMs < entry.durationMs);
    const shown = this._active.filter((entry) => !(entry.delayMs > 0) || simulationTimeMs - entry.startedAtMs >= entry.delayMs);
    return shown.map((entry) => {
      const elapsedMs = Math.max(0, simulationTimeMs - entry.startedAtMs);
      if (entry.kind === "text") {
        const progress = Math.min(1, elapsedMs / entry.durationMs);
        return {
          instanceId: entry.instanceId,
          kind: "text",
          text: entry.text,
          color: entry.color,
          icon: entry.icon ?? null,
          size: entry.size ?? null,
          ownerId: entry.ownerId ?? null,
          x: entry.x,
          // 처음엔 빠르게, 끝으로 갈수록 천천히 떠오른다.
          y: entry.y - 22 * (1 - (1 - progress) ** 2),
          alpha: progress < 0.6 ? 1 : 1 - (progress - 0.6) / 0.4,
        };
      }
      if (entry.kind === "shape") {
        return {
          instanceId: entry.instanceId,
          kind: "shape",
          shape: entry.shape,
          color: entry.color,
          recipeId: entry.recipeId,
          x: entry.x,
          y: entry.y,
          progress: Math.min(1, elapsedMs / entry.durationMs),
        };
      }
      const frameIndex = Math.min(
        this.sheetConfig.vfxSheet.frameCount - 1,
        Math.floor((elapsedMs / 1000) * entry.fps),
      );
      const { columns, frameWidth, frameHeight } = this.sheetConfig.vfxSheet;
      const column = frameIndex % columns;
      const row = Math.floor(frameIndex / columns);
      return {
        instanceId: entry.instanceId,
        vfxId: entry.vfxId,
        x: entry.x,
        y: entry.y,
        anchor: entry.anchor,
        progress: Math.min(1, elapsedMs / entry.durationMs),
        frame: { x: column * frameWidth, y: row * frameHeight, width: frameWidth, height: frameHeight },
      };
    });
  }

  clear() {
    this._active = [];
  }
}
