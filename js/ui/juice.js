import { GOLD_ICON_PATH, REPUTATION_ICON_PATH, setMoneyText } from "./ui-icons.js";

/**
 * 화면 연출(juice) 도우미. 모두 보여 주기만 하고 게임 상태·규칙·시간에는 손대지 않는다.
 *
 * - 운영체제의 "동작 줄이기"(prefers-reduced-motion)를 켜면 날아가는 동전·숫자 올라가기를 건너뛰고
 *   최종 값을 바로 보여 준다. CSS 애니메이션은 style.css 끝의 같은 미디어 쿼리가 줄인다.
 * - 연출은 짧게(한 동작 600ms 아래) 두고, 입력을 막지 않는다(레이어는 pointer-events: none).
 */

export function prefersReducedMotion(win) {
  try {
    return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function nowMs(win) {
  return win?.performance?.now?.() ?? Date.now();
}

/** 이미 붙은 애니메이션 클래스를 떼고 다시 붙여 처음부터 다시 돌게 한다. */
export function restartClass(element, className, removeClasses = [className]) {
  if (!element?.classList) return;
  element.classList.remove(...removeClasses);
  void element.offsetWidth;
  element.classList.add(className);
}

const easeOutCubic = (t) => 1 - (1 - t) ** 3;

/* ------------------------------------------------------------------ HUD 숫자 */

const STAT_TWEEN_MS = 420;
const STAT_TONES = ["is-bumped", "is-dropped"];

/**
 * HUD 숫자(현금·부채·평판)를 바뀐 값까지 짧게 굴려 올리고, 좋아졌는지 나빠졌는지 색으로 튀게 한다.
 * updateCampaignHud가 매 프레임 부르므로 따로 타이머를 돌리지 않고 부를 때마다 현재 값을 계산한다.
 * element.dataset.holdUntil(performance.now 기준)이 있으면 그때까지는 예전 값을 보여 준다 —
 * 판매 동전이 날아와 닿는 순간 숫자가 올라가게 하려는 것이다.
 * better(next, previous): 새 값이 좋은 쪽이면 true(부채는 줄어야 좋다).
 */
export function setStatCounter(element, value, format, { better = (next, previous) => next > previous } = {}) {
  if (!element) return;
  const win = element.ownerDocument?.defaultView ?? null;
  const now = nowMs(win);
  let state = element._statCounter;
  if (!state) {
    state = { from: value, to: value, startMs: now };
    element._statCounter = state;
  } else if (state.to !== value) {
    const previous = state.to;
    state.from = statShown(state, now);
    state.to = value;
    const holdUntil = Number(element.dataset.holdUntil) || 0;
    state.startMs = Math.max(now, holdUntil);
    const tone = better(value, previous) ? "is-bumped" : "is-dropped";
    if (holdUntil > now) {
      // 동전이 닿을 때 pulseStat()이 튀게 한다.
      element.dataset.pendingTone = tone;
    } else {
      restartClass(element, tone, STAT_TONES);
    }
  }
  if (prefersReducedMotion(win)) state.startMs = -Infinity;
  setMoneyText(element, format(statShown(state, now)));
}

function statShown(state, now) {
  if (state.from === state.to) return state.to;
  const progress = (now - state.startMs) / STAT_TWEEN_MS;
  if (progress <= 0) return state.from;
  if (progress >= 1) {
    state.from = state.to;
    return state.to;
  }
  return Math.round(state.from + (state.to - state.from) * easeOutCubic(progress));
}

/** 날아온 동전·별이 닿았을 때 HUD 칸을 튀게 한다. */
export function pulseStat(element, fallbackTone = "is-bumped") {
  if (!element) return;
  const tone = element.dataset.pendingTone || fallbackTone;
  delete element.dataset.pendingTone;
  restartClass(element, tone, STAT_TONES);
  const holder = element.closest?.(".hud-stat") ?? element;
  restartClass(holder, "is-landed");
}

/* ------------------------------------------------------------------ 날아가는 동전·별 */

const FLIGHT_MS = 520;
const FLIGHT_STAGGER_MS = 55;

/**
 * 탁자에서 HUD 칸으로 동전(또는 별)이 포물선을 그리며 날아간다. 화면 맨 위 투명 레이어에 그리고
 * 클릭은 그대로 통과한다. 마지막 동전이 닿으면 onLand를 부른다.
 */
export class PayoutFx {
  constructor({ root }) {
    this.root = root;
    this.win = root?.defaultView ?? null;
    this.layer = null;
  }

  get enabled() {
    const ElementCtor = this.win?.Element;
    return Boolean(this.root?.body && typeof ElementCtor?.prototype?.animate === "function");
  }

  #layer() {
    if (this.layer?.isConnected) return this.layer;
    const layer = this.root.createElement("div");
    layer.className = "payout-fx-layer";
    layer.setAttribute("aria-hidden", "true");
    this.root.body.append(layer);
    this.layer = layer;
    return layer;
  }

  /**
   * from: 화면(client) 좌표 {x, y}. target: 닿을 HUD 요소. count: 날릴 개수.
   * kind: "coin" | "tip" | "star". 반환값: 마지막이 닿는 데 걸리는 ms(연출을 건너뛰면 0).
   */
  fly({ from, target, count = 3, kind = "coin", delayMs = 0, onLand = null }) {
    if (!target || !from || !Number.isFinite(from.x) || !Number.isFinite(from.y)) return 0;
    if (!this.enabled || prefersReducedMotion(this.win)) {
      onLand?.();
      return 0;
    }
    // 숫자 위가 아니라 칸의 아이콘(동전·별)으로 빨려 들어가게 한다. 아이콘이 없으면 칸 왼쪽.
    const landing = target.closest?.(".hud-stat")?.querySelector("img") ?? target;
    const rect = landing.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      onLand?.();
      return 0;
    }
    const to = { x: rect.left + Math.min(rect.width / 2, 16), y: rect.top + rect.height / 2 };
    // HUD 줄의 다른 칸(부채 등) 위를 지나가지 않게, 동전은 HUD 줄 아래로 날아와 목표 아이콘 바로
    // 밑에서 위로 빨려 들어간다. guardY는 HUD 줄 아래 여백선이다.
    const hud = landing.closest?.(".campaign-hud");
    const hudRect = hud?.getBoundingClientRect?.();
    const guardY = Math.max(to.y + 24, (hudRect && hudRect.height > 0 ? hudRect.bottom : rect.bottom) + 22);
    const layer = this.#layer();
    const icon = kind === "star" ? REPUTATION_ICON_PATH : GOLD_ICON_PATH;
    const total = Math.max(1, Math.min(6, Math.round(count)));
    let landed = 0;
    for (let index = 0; index < total; index += 1) {
      const node = this.root.createElement("img");
      node.className = `payout-fx payout-fx--${kind}`;
      node.src = icon;
      node.alt = "";
      layer.append(node);
      // 동전마다 조금씩 다른 시작점·높이. 난수 없이 순번으로 정한다(표시 전용).
      const spread = total === 1 ? 0 : (index / (total - 1)) - 0.5;
      const start = { x: from.x + spread * 26, y: from.y - Math.abs(spread) * 6 };
      const lift = 46 + (index % 3) * 12;
      // 3차 곡선: 탁자에서 목표 쪽으로 톡 튀어 오르고(p1), HUD 아래 여백선에서 아이콘 밑으로 모인 뒤(p2) 닿는다.
      // p1·p2는 여백선보다 아래에 두므로 곡선이 HUD 줄로 올라가는 건 마지막에 아이콘 바로 밑에서뿐이다.
      const p1 = {
        x: start.x + (to.x - start.x) * 0.22 + spread * 30,
        y: Math.max(start.y - lift, Math.min(start.y, guardY)),
      };
      const p2 = { x: to.x + spread * 10, y: guardY + Math.abs(spread) * 8 };
      const frames = [];
      const steps = 14;
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const u = 1 - t;
        const x = u ** 3 * start.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * to.x;
        const y = u ** 3 * start.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t ** 3 * to.y;
        const scale = step === 0 ? 0.4 : step === 1 ? 1.15 : step === steps ? 0.55 : 1 - t * 0.3;
        frames.push({
          transform: `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%) scale(${scale.toFixed(2)})`,
          opacity: step === steps ? 0.6 : 1,
          offset: t,
        });
      }
      const animation = node.animate(frames, {
        duration: FLIGHT_MS,
        delay: delayMs + index * FLIGHT_STAGGER_MS,
        easing: "cubic-bezier(0.45, 0, 0.75, 1)",
        fill: "both",
      });
      const finish = () => {
        node.remove();
        landed += 1;
        if (landed === total) onLand?.();
      };
      animation.onfinish = finish;
      animation.oncancel = finish;
    }
    return delayMs + FLIGHT_MS + (total - 1) * FLIGHT_STAGGER_MS;
  }

  /**
   * 판매 금액을 HUD 현금 칸으로 보낸다. 동전이 닿을 때까지 현금 숫자는 예전 값으로 두었다가
   * 닿는 순간 올라가며 튄다.
   */
  payout({ from, target, amountG, kind = "coin", delayMs = 120 }) {
    if (!target) return;
    const count = amountG >= 40 ? 5 : amountG >= 20 ? 4 : 3;
    const landInMs = this.fly({
      from, target, count: kind === "tip" ? count + 1 : count, kind, delayMs,
      onLand: () => pulseStat(target),
    });
    if (landInMs > 0) target.dataset.holdUntil = String(nowMs(this.win) + landInMs - 60);
  }

  /** 완벽 조리: 별 하나가 평판 칸으로 날아간다. */
  star({ from, target, delayMs = 200 }) {
    if (!target) return;
    const landInMs = this.fly({ from, target, count: 1, kind: "star", delayMs, onLand: () => pulseStat(target) });
    if (landInMs > 0) target.dataset.holdUntil = String(nowMs(this.win) + landInMs - 40);
  }

  destroy() {
    this.layer?.remove();
    this.layer = null;
  }
}

/* ------------------------------------------------------------------ 유물 가져가기 */

const TAKE_MS = 620;

/**
 * 고른 카드·유물 그림(source, <img>)을 HUD 자리(target: 화면 좌표 {x, y, size})로 날린다.
 * 위로 살짝 떠올랐다가 작아지며 빨려 들어간다. 화면 맨 위 투명 레이어에 그리고 클릭은 통과한다.
 * 반환: 닿으면(또는 연출을 건너뛰면 바로) resolve되는 Promise.
 */
export function flyToHud(root, { source, target, durationMs = TAKE_MS }) {
  const win = root?.defaultView ?? null;
  const ElementCtor = win?.Element;
  const from = source?.getBoundingClientRect?.();
  if (!root?.body || !target || !from || from.width === 0 || prefersReducedMotion(win) ||
      typeof ElementCtor?.prototype?.animate !== "function") {
    return Promise.resolve();
  }
  const node = root.createElement("img");
  node.className = "relic-take-fx";
  node.src = source.currentSrc || source.src;
  node.alt = "";
  node.setAttribute("aria-hidden", "true");
  Object.assign(node.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
  });
  root.body.append(node);
  const dx = target.x - (from.left + from.width / 2);
  const dy = target.y - (from.top + from.height / 2);
  const end = Math.max(0.15, (target.size ?? 32) / from.width);
  const frames = [
    { transform: "translate(0, 0) scale(1)", opacity: 1, offset: 0 },
    { transform: `translate(${Math.round(dx * 0.08)}px, ${Math.round(dy * 0.08 - 46)}px) scale(1.18) rotate(-6deg)`, opacity: 1, offset: 0.3 },
    { transform: `translate(${Math.round(dx)}px, ${Math.round(dy)}px) scale(${end.toFixed(3)}) rotate(0deg)`, opacity: 0.95, offset: 1 },
  ];
  return new Promise((resolve) => {
    const animation = node.animate(frames, { duration: durationMs, easing: "cubic-bezier(0.5, 0, 0.75, 0.9)", fill: "both" });
    const done = () => {
      node.remove();
      resolve();
    };
    animation.onfinish = done;
    animation.oncancel = done;
  });
}

/* ------------------------------------------------------------------ 결산 집계 */

const NUMBER_PATTERN = /[+\-−]?\d[\d,]*/;
const TALLY_STAGGER_MS = 70;
const TALLY_COUNT_MS = 320;
const TALLY_NET_PAUSE_MS = 140;

/** "412G" → 0부터 412까지 올라가며 그리는 함수. 숫자가 없으면 null. */
function countUpWriter(element, finalText, { money = true } = {}) {
  const match = NUMBER_PATTERN.exec(finalText);
  if (!match) return null;
  const raw = match[0];
  const sign = /^[+\-−]/.test(raw) ? raw[0] : "";
  const digits = raw.slice(sign.length);
  const target = Number(digits.replace(/,/g, ""));
  if (!Number.isFinite(target) || target === 0) return null;
  const grouped = digits.includes(",");
  const write = (value) => {
    const body = grouped ? value.toLocaleString("en-US") : String(value);
    const text = finalText.slice(0, match.index) + sign + body + finalText.slice(match.index + raw.length);
    if (money) setMoneyText(element, text);
    else element.textContent = text;
  };
  return { target, write };
}

/**
 * 결산 줄을 하나씩 들어오게 하고 숫자를 0부터 굴려 올린다(Slay the Spire 보상 창처럼).
 * rows: [{ dt, dd, text, target?, money?, net? }]. target(기본 dd)에는 이미 최종 글이 들어 있어야 한다 —
 * 연출을 건너뛰거나 도중에 닫아도 최종 값이 남는다. net 줄은 맨 마지막에 강조해서 내려앉는다.
 * 창 안을 누르거나 키를 누르면 바로 끝까지 채운다. 입력은 막지 않는다.
 * 반환: { done: Promise, finish() }.
 */
export function tallyRows(container, rows, { win = container?.ownerDocument?.defaultView } = {}) {
  const reduced = prefersReducedMotion(win);
  const raf = win?.requestAnimationFrame?.bind(win);
  if (reduced || !raf || rows.length === 0) {
    for (const row of rows) row.dd?.classList.toggle("is-net", Boolean(row.net));
    return { done: Promise.resolve(), finish() {} };
  }
  const ordered = [...rows.filter((row) => !row.net), ...rows.filter((row) => row.net)];
  const startedAt = nowMs(win);
  const jobs = ordered.map((row, index) => {
    const netPause = row.net ? TALLY_NET_PAUSE_MS : 0;
    const startMs = index * TALLY_STAGGER_MS + netPause;
    const writer = countUpWriter(row.target ?? row.dd, row.text, { money: row.money !== false });
    for (const node of [row.dt, row.dd]) {
      if (!node) continue;
      node.classList.add("is-tallying");
      node.style.setProperty("--tally-delay", `${startMs}ms`);
    }
    if (row.net) row.dd.classList.add("is-net");
    writer?.write(0);
    return { row, startMs, writer, done: false };
  });
  container.classList.add("is-tallying");
  let finished = false;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  const settle = (job) => {
    if (job.done) return;
    job.done = true;
    if (job.writer) {
      const target = job.row.target ?? job.row.dd;
      if (job.row.money !== false) setMoneyText(target, job.row.text);
      else target.textContent = job.row.text;
    }
    if (job.row.net) restartClass(job.row.dd, "is-net-landed");
  };
  const cleanup = () => {
    container.classList.remove("is-tallying");
    container.removeEventListener("pointerdown", finish, true);
    win?.removeEventListener?.("keydown", finish, true);
    for (const job of jobs) {
      for (const node of [job.row.dt, job.row.dd]) {
        node?.classList.remove("is-tallying");
        node?.style.removeProperty("--tally-delay");
      }
    }
    resolveDone();
  };
  function finish() {
    if (finished) return;
    finished = true;
    for (const job of jobs) settle(job);
    cleanup();
  }
  const tick = () => {
    if (finished) return;
    const elapsed = nowMs(win) - startedAt;
    let pending = false;
    for (const job of jobs) {
      if (job.done) continue;
      const progress = (elapsed - job.startMs) / TALLY_COUNT_MS;
      if (progress >= 1) {
        settle(job);
        continue;
      }
      pending = true;
      if (progress > 0 && job.writer) job.writer.write(Math.round(job.writer.target * easeOutCubic(progress)));
    }
    if (pending) raf(tick);
    else finish();
  };
  // 누르면 건너뛴다. capture 단계라 버튼 클릭은 그대로 버튼에 간다.
  container.addEventListener("pointerdown", finish, true);
  win?.addEventListener?.("keydown", finish, true);
  raf(tick);
  return { done, finish };
}
