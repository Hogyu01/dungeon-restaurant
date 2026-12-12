import { freezeDeep } from "../core/result.js";
import { VfxSystem } from "../render/vfx-system.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function runCase(id, description, validates, execute) {
  try {
    const details = await execute();
    return Object.freeze({ id, description, validates, status: "PASS", details });
  } catch (error) {
    return Object.freeze({
      id, description, validates, status: "FAIL", error: error instanceof Error ? error.message : String(error),
    });
  }
}

const SHEET = {
  vfxSheet: { width: 768, height: 512, columns: 3, rows: 2, frameWidth: 256, frameHeight: 256, frameCount: 6 },
  vfx: [{ id: "vfx.sale_success", fps: 12, anchor: "CENTER" }],
};

export async function runVfxSystemProbe() {
  const results = [];

  results.push(await runCase(
    "spawn-and-immediate-update-shows-frame-0",
    "spawn 직후(0ms 경과)에는 첫 프레임을 돌려준다",
    "design 11.1 vfxContainer",
    () => {
      const vfx = new VfxSystem(SHEET);
      vfx.spawn({ vfxId: "vfx.sale_success", x: 100, y: 200, atMs: 1000 });
      const active = vfx.update(1000);
      assert(active.length === 1, "활성 vfx가 1개여야 합니다.");
      assert(active[0].frame.x === 0 && active[0].frame.y === 0, "첫 프레임이 아닙니다.");
      assert(active[0].x === 100 && active[0].y === 200, "위치가 다릅니다.");
      return { active };
    },
  ));

  results.push(await runCase(
    "expires-after-duration",
    "frameCount/fps로 계산한 재생 시간이 지나면 목록에서 사라진다",
    "design 11.1 결과 중립 VFX",
    () => {
      const vfx = new VfxSystem(SHEET);
      vfx.spawn({ vfxId: "vfx.sale_success", x: 0, y: 0, atMs: 0 });
      const durationMs = Math.ceil((6 / 12) * 1000);
      const beforeEnd = vfx.update(durationMs - 1);
      const afterEnd = vfx.update(durationMs + 1);
      assert(beforeEnd.length === 1, "재생 시간 안에는 살아있어야 합니다.");
      assert(afterEnd.length === 0, "재생 시간이 지났는데 남아 있습니다.");
      return { durationMs };
    },
  ));

  results.push(await runCase(
    "multiple-instances-independent",
    "여러 개를 동시에 spawn해도 서로 다른 instanceId로 독립적으로 관리된다",
    "design 11.1",
    () => {
      const vfx = new VfxSystem(SHEET);
      const a = vfx.spawn({ vfxId: "vfx.sale_success", x: 0, y: 0, atMs: 0 });
      const b = vfx.spawn({ vfxId: "vfx.sale_success", x: 10, y: 10, atMs: 0 });
      assert(a !== b, "instanceId가 겹칩니다.");
      assert(vfx.update(0).length === 2, "둘 다 활성 상태여야 합니다.");
      return { a, b };
    },
  ));

  results.push(await runCase(
    "unknown-vfx-id-is-noop",
    "정의되지 않은 vfxId는 조용히 무시하고(null) 아무것도 추가하지 않는다",
    "design 11.1",
    () => {
      const vfx = new VfxSystem(SHEET);
      const result = vfx.spawn({ vfxId: "vfx.unknown", x: 0, y: 0, atMs: 0 });
      assert(result === null, "null이 아닙니다.");
      assert(vfx.update(0).length === 0, "아무것도 없어야 합니다.");
      return { result };
    },
  ));

  results.push(await runCase(
    "floating-text-rises-fades-and-expires",
    "판매 금액 글자는 위로 떠오르며 흐려지고, 지속 시간이 지나면 사라진다",
    "design 11.1",
    () => {
      const vfx = new VfxSystem(SHEET);
      const id = vfx.spawnText({ text: "+42G", x: 50, y: 100, atMs: 1000, durationMs: 1000 });
      const start = vfx.update(1000)[0];
      const late = vfx.update(1900)[0];
      assert(start.kind === "text" && start.text === "+42G", "글자 항목이 아닙니다.");
      assert(start.y === 100 && start.alpha === 1, "시작 위치나 투명도가 다릅니다.");
      assert(late.y < start.y && late.alpha < 0.5, "떠오르거나 흐려지지 않았습니다.");
      assert(vfx.update(2001).length === 0, "지속 시간이 지났는데 남아 있습니다.");
      assert(vfx.spawnText({ text: "", x: 0, y: 0, atMs: 0 }) === null, "빈 글자는 무시해야 합니다.");
      return { id };
    },
  ));

  results.push(await runCase(
    "code-drawn-shapes-progress-and-expire",
    "코드로 그리는 판매 연출(요리·번쩍임·빛살)은 0→1 진행도를 내주고 지속 시간이 지나면 사라진다",
    "design 11.1",
    () => {
      const vfx = new VfxSystem(SHEET);
      vfx.spawnShape({ shape: "plate", recipeId: "recipe.slime_stew", x: 10, y: 20, atMs: 0, durationMs: 800 });
      vfx.spawnShape({ shape: "burst", x: 10, y: 20, atMs: 0, durationMs: 400 });
      vfx.spawnText({ text: "+26", icon: "coin", size: 15, x: 10, y: 0, atMs: 0 });
      const half = vfx.update(400).filter((entry) => entry.kind === "shape");
      assert(half.length === 1 && half[0].shape === "plate" && half[0].progress === 0.5, "진행도가 다릅니다.");
      assert(half[0].recipeId === "recipe.slime_stew", "요리 id가 빠졌습니다.");
      assert(vfx.update(400).some((entry) => entry.kind === "text" && entry.icon === "coin"), "금화 표시가 빠졌습니다.");
      assert(vfx.update(801).every((entry) => entry.kind !== "shape"), "지속 시간이 지났는데 남아 있습니다.");
      assert(vfx.spawnShape({ shape: "unknown", x: 0, y: 0, atMs: 0 }) === null, "모르는 모양은 무시해야 합니다.");
      return { half };
    },
  ));

  results.push(await runCase(
    "stacked-text-appears-in-turn-and-keeps-owner",
    "여러 줄 글자는 delayMs가 지나야 나타나고, 묶음 시작(atMs)부터 같이 떠올라 줄 간격이 그대로이며 ownerId를 넘긴다",
    "design 11.1",
    () => {
      const vfx = new VfxSystem(SHEET);
      vfx.spawnText({ text: "+26", x: 0, y: 100, atMs: 0, ownerId: "guest.1" });
      vfx.spawnText({ text: "Tip!", x: 0, y: 80, atMs: 0, delayMs: 200, ownerId: "guest.1" });
      const early = vfx.update(100);
      assert(early.length === 1 && early[0].ownerId === "guest.1", "늦게 나올 줄이 먼저 보이거나 주인이 빠졌습니다.");
      const later = vfx.update(400);
      assert(later.length === 2, "늦게 나올 줄이 나타나지 않았습니다.");
      const gap = later[0].y - later[1].y;
      assert(Math.abs(gap - 20) < 1e-9, `줄 간격이 바뀌었습니다(${gap}).`);
      assert(vfx.update(1101).length === 0, "묶음이 끝났는데 남아 있습니다.");
      return { gap };
    },
  ));

  const passed = results.filter((result) => result.status === "PASS").length;
  return freezeDeep({
    status: passed === results.length ? "PASS" : "FAIL",
    passed,
    total: results.length,
    results,
  });
}
