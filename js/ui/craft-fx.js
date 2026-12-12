import { prefersReducedMotion, restartClass } from "./juice.js";

/**
 * 장보기·의뢰 입고 연출: 산 재료(또는 모험가가 가져온 재료) 아이콘이 보관고 쪽으로 포물선을 그리며 날아간다.
 * 화면 맨 위 투명 레이어에 그리고 클릭은 그대로 통과한다. 게임 상태·규칙·시간과 무관한 표시 전용이다.
 * "동작 줄이기"면 날리지 않고 바로 onLand를 부른다. 한 아이콘의 비행은 600ms 아래다.
 */
const FLIGHT_MS = 430;
const STAGGER_MS = 60;
const MAX_ICONS = 4;

let layerByDocument = new WeakMap();

function layerFor(root) {
  const held = layerByDocument.get(root);
  if (held?.isConnected) return held;
  const layer = root.createElement("div");
  layer.className = "craft-fx-layer";
  layer.setAttribute("aria-hidden", "true");
  root.body.append(layer);
  layerByDocument.set(root, layer);
  return layer;
}

function canAnimate(root) {
  const win = root?.defaultView ?? null;
  return Boolean(root?.body && typeof win?.Element?.prototype?.animate === "function") && !prefersReducedMotion(win);
}

function validPoint(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** 요소의 화면 중심. 화면에 없으면(크기 0) null. */
export function centerOf(element) {
  const rect = element?.getBoundingClientRect?.();
  if (!rect || (rect.width === 0 && rect.height === 0)) return null;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * from → to로 아이콘 count개(최대 4)를 날린다. 마지막이 닿으면 onLand. 반환: 마지막이 닿는 데 걸리는 ms.
 * size: 아이콘 크기(px). lift: 포물선 높이(px).
 */
export function flyIcons({ root, src, from, to, count = 1, delayMs = 0, size = 30, lift = 70, onLand = null }) {
  if (!src || !validPoint(from) || !validPoint(to) || !canAnimate(root)) {
    onLand?.();
    return 0;
  }
  const layer = layerFor(root);
  const total = Math.max(1, Math.min(MAX_ICONS, Math.round(count)));
  let landed = 0;
  for (let index = 0; index < total; index += 1) {
    const node = root.createElement("img");
    node.className = "craft-fx-icon";
    node.src = src;
    node.alt = "";
    node.style.width = `${size}px`;
    node.style.height = `${size}px`;
    layer.append(node);
    // 아이콘마다 조금씩 다른 출발점·높이(순번으로 정한다, 난수 없음).
    const spread = total === 1 ? 0 : index / (total - 1) - 0.5;
    const start = { x: from.x + spread * 18, y: from.y };
    const peak = { x: (start.x + to.x) / 2 + spread * 24, y: Math.min(start.y, to.y) - lift - (index % 2) * 10 };
    const frames = [];
    const steps = 12;
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const u = 1 - t;
      const x = u * u * start.x + 2 * u * t * peak.x + t * t * to.x;
      const y = u * u * start.y + 2 * u * t * peak.y + t * t * to.y;
      const scale = step === 0 ? 0.5 : step === steps ? 0.55 : 1.1 - t * 0.35;
      frames.push({
        transform: `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%) scale(${scale.toFixed(2)})`,
        opacity: step === steps ? 0.4 : 1,
        offset: t,
      });
    }
    const animation = node.animate(frames, {
      duration: FLIGHT_MS,
      delay: delayMs + index * STAGGER_MS,
      easing: "cubic-bezier(0.35, 0, 0.65, 1)",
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
  return delayMs + FLIGHT_MS + (total - 1) * STAGGER_MS;
}

/**
 * 보관고 칸(재고 수 글자)을 예전 값으로 두었다가 아이콘이 닿는 순간 새 값으로 바꾸며 튀게 한다.
 * chip: [data-stock-ingredient] 요소, countEl: 그 안의 수 글자.
 */
export function holdStockCount(chip, countEl, previousText) {
  if (!chip || !countEl) return () => undefined;
  const finalText = countEl.textContent;
  countEl.textContent = previousText;
  return () => {
    countEl.textContent = finalText;
    restartClass(chip, "is-landed");
  };
}

/** 테스트용: 레이어 기억을 비운다. */
export function resetCraftFxForTesting() {
  layerByDocument = new WeakMap();
}
