#!/usr/bin/env node
// 첫날 안내 힌트: 게시판 → 화로 → 손님 순서, 한 번 한 행동은 다시 안내하지 않기, 모두 끄기와
// 다시 켜기, 창을 처음 열 때 한 줄 설명은 한 번만, 기록은 설정 저장소에만(캠페인 저장 밖).
import { readFileSync } from "node:fs";
import {
  activeWorldHint,
  attachFirstTimeTips,
  completedStepIds,
  FIRST_TIME_TIPS,
  hintFacts,
  HINTS_STORAGE_KEY,
  normalizeHintSettings,
  OnboardingHints,
  readHintSettings,
  WORLD_HINT_STEPS,
} from "../js/ui/onboarding-hints.js";
import { EN_STRINGS } from "../js/ui/locale-en.js";
import { InMemoryStorage, SAVE_STORAGE_KEYS, saveStorageKeysForSlot } from "../js/infrastructure/storage-adapter.js";

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** 힌트가 읽는 부분만 가진 게임 상태. */
function snapshot({ phase = "PLANNING", locked = false, orders = [], carried = null } = {}) {
  return {
    runtimePhase: phase,
    menu: { locked },
    service: { orders, carriedDishId: carried },
  };
}
const ACTIVE = { orderId: "o1", state: "ACTIVE" };
const DONE = { orderId: "o1", state: "COMPLETED" };

await check("day-one-pointers-follow-the-loop", () => {
  const hints = new OnboardingHints({ storage: new InMemoryStorage() });
  const seen = [];
  const step = (state) => {
    const hint = hints.update(state);
    seen.push(hint?.id ?? "-");
    return hint;
  };
  assert(step(snapshot())?.anchor === "board", "메뉴 전에는 게시판을 가리켜야 합니다.");
  assert(step(snapshot({ locked: true }))?.id === "board-start", "메뉴를 정하면 영업 시작을 안내해야 합니다.");
  assert(step(snapshot({ phase: "SERVICE", locked: true })) === null, "주문이 없으면 가리킬 곳이 없어야 합니다.");
  assert(step(snapshot({ phase: "SERVICE", locked: true, orders: [ACTIVE] }))?.anchor === "stove", "주문이 오면 화로를 가리켜야 합니다.");
  assert(step(snapshot({ phase: "SERVICE", locked: true, orders: [ACTIVE], carried: "d1" }))?.anchor === "guest", "요리를 들면 손님을 가리켜야 합니다.");
  assert(step(snapshot({ phase: "SERVICE", locked: true, orders: [DONE] })) === null, "서빙 뒤에는 화살표가 없어야 합니다.");
  return seen.join(" → ");
});

await check("each-pointer-goes-away-after-the-action-once", () => {
  const storage = new InMemoryStorage();
  const hints = new OnboardingHints({ storage });
  hints.update(snapshot({ phase: "SERVICE", locked: true, orders: [DONE] }));
  // 다음 날(같은 저장소로 다시 연 게임)에도 끝난 안내는 다시 안 나온다.
  const nextDay = new OnboardingHints({ storage });
  for (const state of [
    snapshot(),
    snapshot({ locked: true }),
    snapshot({ phase: "SERVICE", locked: true, orders: [ACTIVE] }),
    snapshot({ phase: "SERVICE", locked: true, orders: [ACTIVE], carried: "d2" }),
  ]) {
    assert(nextDay.update(state) === null, `끝난 안내가 다시 나왔습니다: ${state.runtimePhase}`);
  }
  assert(!nextDay.hasPendingWorldHints, "끝났는데 끄기 버튼이 남습니다.");
  return `seen=${readHintSettings(storage).seen.join(",")}`;
});

await check("skipping-a-step-by-doing-a-later-one-counts", () => {
  // 화로 안내를 보기 전에 이미 요리를 들었다면 화로 안내는 끝난 것으로 본다.
  const done = completedStepIds(hintFacts(snapshot({ phase: "SERVICE", locked: true, orders: [ACTIVE], carried: "d1" })));
  assert(done.includes("hearth") && done.includes("board-menu") && done.includes("board-start"), `끝난 단계: ${done.join(",")}`);
  assert(!done.includes("serve"), "아직 서빙 전입니다.");
});

await check("skip-all-and-turn-back-on", () => {
  const storage = new InMemoryStorage();
  const hints = new OnboardingHints({ storage });
  let changes = 0;
  hints.onChange(() => { changes += 1; });
  hints.update(snapshot({ locked: true }));
  hints.skipAll();
  assert(!hints.enabled && hints.update(snapshot()) === null, "끈 뒤에도 힌트가 나옵니다.");
  assert(hints.takeTip("route-map") === null, "끈 뒤에도 한 줄 설명이 나옵니다.");
  assert(!hints.hasPendingWorldHints, "끈 뒤에도 끄기 버튼이 보입니다.");
  assert(new OnboardingHints({ storage }).enabled === false, "끈 설정이 저장되지 않았습니다.");
  hints.setEnabled(true);
  assert(hints.enabled && hints.update(snapshot())?.id === "board-menu", "다시 켜면 처음부터 보여야 합니다.");
  assert(changes >= 3, "설정 변화 알림이 오지 않았습니다.");
});

await check("first-time-tips-show-once-per-window", () => {
  const hints = new OnboardingHints({ storage: new InMemoryStorage() });
  for (const kind of Object.keys(FIRST_TIME_TIPS)) {
    assert(typeof hints.takeTip(kind) === "string", `${kind} 설명이 처음에 안 나옵니다.`);
    assert(hints.takeTip(kind) === null, `${kind} 설명이 두 번 나옵니다.`);
  }
  assert(hints.takeTip("unknown") === null, "모르는 창에 설명이 나옵니다.");
  return Object.keys(FIRST_TIME_TIPS).join(",");
});

await check("first-time-tip-is-inserted-and-removed-with-its-window", () => {
  const listeners = new Map();
  const created = [];
  const makeElement = (tag) => {
    const element = {
      tag, className: "", textContent: "", dataset: {}, attributes: {}, parentElement: null, children: [],
      setAttribute(name, value) { this.attributes[name] = value; },
      remove() {
        const parent = this.parentElement;
        if (parent) parent.children = parent.children.filter((child) => child !== this);
        this.parentElement = null;
      },
      after(node) {
        const parent = this.parentElement;
        parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
        node.parentElement = parent;
      },
      prepend(node) { this.children.unshift(node); node.parentElement = this; },
      querySelector(selector) {
        if (selector === ".first-time-tip") return this.children.find((child) => child.className === "first-time-tip") ?? null;
        if (selector === ".credits-panel") return this.panel ?? null;
        return this.children.find((child) => child.tag === "h2") ?? null;
      },
    };
    created.push(element);
    return element;
  };
  const panel = makeElement("div");
  const heading = makeElement("h2");
  panel.children.push(heading);
  heading.parentElement = panel;
  const overlay = makeElement("div");
  overlay.panel = panel;
  overlay.dataset.treasure = "true";
  const root = {
    createElement: makeElement,
    querySelector: (selector) => (selector === "#upgrade-overlay" ? overlay : null),
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };
  const hints = new OnboardingHints({ storage: new InMemoryStorage() });
  const detach = attachFirstTimeTips(root, hints);
  const fire = (open) => listeners.get("ui:modal-context-change")({ detail: { modal: "upgrade", open } });
  fire(true);
  const tip = panel.querySelector(".first-time-tip");
  assert(tip?.dataset.tip === "relic", "보물 상자 창에 유물 설명이 없습니다.");
  assert(panel.children.indexOf(tip) === 1, "설명이 제목 바로 아래가 아닙니다.");
  fire(false);
  assert(!panel.querySelector(".first-time-tip"), "창을 닫아도 설명이 남았습니다.");
  fire(true);
  assert(!panel.querySelector(".first-time-tip"), "두 번째로 열었는데 설명이 또 나왔습니다.");
  detach();
  assert(!listeners.has("ui:modal-context-change"), "연결이 끊기지 않았습니다.");
});

await check("seen-flags-live-in-settings-not-in-the-run-save", () => {
  assert(HINTS_STORAGE_KEY.startsWith("dungeonRestaurant.settings."), `설정 키가 아닙니다: ${HINTS_STORAGE_KEY}`);
  const saveKeys = new Set([...Object.values(SAVE_STORAGE_KEYS), ...[0, 1, 2].flatMap((slot) => Object.values(saveStorageKeysForSlot(slot)))]);
  assert(!saveKeys.has(HINTS_STORAGE_KEY), "힌트 기록이 저장 슬롯 키와 겹칩니다.");
  const storage = new InMemoryStorage();
  new OnboardingHints({ storage }).update(snapshot({ locked: true }));
  const written = [...storage._map.keys()];
  assert(written.length === 1 && written[0] === HINTS_STORAGE_KEY, `쓴 키: ${written.join(",")}`);
  // 힌트 모듈은 게임 상태를 바꾸는 command나 store.commit을 쓰지 않는다.
  const source = readFileSync(new URL("../js/ui/onboarding-hints.js", import.meta.url), "utf8");
  assert(!/\.commit\(|commandBus|dispatch\(\s*\{/.test(source), "힌트 모듈이 게임 상태를 바꿉니다.");
  return HINTS_STORAGE_KEY;
});

await check("bad-stored-settings-fall-back-safely", () => {
  const storage = new InMemoryStorage();
  storage.setItem(HINTS_STORAGE_KEY, "{not json");
  assert(readHintSettings(storage).enabled === true, "깨진 기록이면 기본(켜짐)이어야 합니다.");
  const normalized = normalizeHintSettings({ enabled: "no", seen: ["hearth", "hearth", "bogus", 3] });
  assert(normalized.enabled === true && normalized.seen.join(",") === "hearth", `정리 결과: ${JSON.stringify(normalized)}`);
  assert(activeWorldHint(hintFacts(snapshot({ phase: "TITLE" })), normalized) === null, "시작 화면에서 화살표가 나옵니다.");
});

await check("hint-lines-are-short-and-translated", () => {
  const lines = [...WORLD_HINT_STEPS.map((step) => step.text), ...Object.values(FIRST_TIME_TIPS)];
  for (const line of lines) {
    assert(line in EN_STRINGS, `영어가 없습니다: ${line}`);
    assert(line.length <= 40, `한 줄이 너무 깁니다(${line.length}자): ${line}`);
  }
  for (const step of WORLD_HINT_STEPS) assert(step.text.length <= 22, `화살표 문장이 깁니다: ${step.text}`);
  return `${lines.length} lines`;
});

await check("hints-are-wired-into-the-game", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const html = read("index.html");
  for (const id of ["btn-hints-skip", "hints-enabled", "btn-onboarding-skip-hints"]) {
    assert(html.includes(`id="${id}"`), `index.html에 #${id}가 없습니다.`);
  }
  assert(/hint:\s*runtimeSnapshot \?/.test(read("js/ui/prototype-hub-adapter.js")), "월드 렌더에 힌트가 넘어가지 않습니다.");
  assert(read("js/render/pixi-world-renderer.js").includes("_syncHintPointer(snapshot.hint"), "렌더러가 힌트를 그리지 않습니다.");
  assert(read("js/app/bootstrap.js").includes("attachFirstTimeTips(this.root"), "창 설명이 연결되지 않았습니다.");
  assert(read("js/qa/store-showcase.js").includes("onboardingHints?.skipAll()"), "스토어 스크린샷에서 힌트를 끄지 않습니다.");
});

const passed = results.filter(Boolean).length;
console.log(`Onboarding hints validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
