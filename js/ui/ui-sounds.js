import { AUDIO_CUE } from "../infrastructure/audio-cues.js";

/** 자기 음악 신호(정산 징글·결과 스팅어)가 따로 있는 창은 열고 닫는 소리를 내지 않는다. */
const SELF_SCORED_DIALOGS = new Set(["settlement-overlay", "campaign-result-overlay"]);

const CLICKABLE = "button, [role='button'], summary, input[type='checkbox'], input[type='radio'], select";

/**
 * 버튼 누름·올림, 대화 창 열기·닫기 소리. 문서 전체에 위임 리스너 하나씩만 건다.
 * - 같은 순간에 창이 열리거나 닫히면 버튼 '톡' 대신 창 소리만 낸다.
 * - 터치 입력에는 올림 소리를 내지 않는다.
 * data-sfx="none"이 붙은 요소는 조용하다.
 * 돌려주는 함수를 부르면 리스너와 관찰자를 모두 뗀다.
 */
export function installUiSounds({ root, audioSystem }) {
  const win = root?.defaultView;
  if (!root || !win || !audioSystem || typeof root.addEventListener !== "function") return () => undefined;
  let panelSoundAt = -1;
  let tick = 0;
  let lastHovered = null;

  const quiet = (el) => el.closest("[data-sfx='none']") !== null;
  const asElement = (target) => (typeof win.Element === "function" && target instanceof win.Element ? target : null);

  const onClick = (event) => {
    const el = asElement(event.target)?.closest(CLICKABLE) ?? null;
    if (!el || el.disabled || el.getAttribute("aria-disabled") === "true" || quiet(el)) return;
    const clickTick = ++tick;
    win.setTimeout(() => {
      if (panelSoundAt === clickTick) return;
      audioSystem.playCue(AUDIO_CUE.UI_CLICK);
    }, 0);
  };

  const onPointerOver = (event) => {
    if (event.pointerType === "touch") return;
    const el = asElement(event.target)?.closest("button, [role='button']") ?? null;
    if (el === lastHovered) return;
    lastHovered = el;
    if (!el || el.disabled || quiet(el)) return;
    audioSystem.playCue(AUDIO_CUE.UI_HOVER);
  };

  const dialogs = [...root.querySelectorAll("[role='dialog']")];
  const wasHidden = new Map(dialogs.map((el) => [el, el.classList.contains("hidden")]));
  const observer = typeof win.MutationObserver === "function"
    ? new win.MutationObserver((records) => {
      for (const record of records) {
        const el = record.target;
        const hidden = el.classList.contains("hidden");
        if (wasHidden.get(el) === hidden) continue;
        wasHidden.set(el, hidden);
        panelSoundAt = tick;
        if (quiet(el) || SELF_SCORED_DIALOGS.has(el.id)) continue;
        audioSystem.playCue(hidden ? AUDIO_CUE.PANEL_CLOSE : AUDIO_CUE.PANEL_OPEN);
      }
    })
    : null;
  for (const el of dialogs) observer?.observe(el, { attributes: true, attributeFilter: ["class"] });
  root.addEventListener("click", onClick, true);
  root.addEventListener("pointerover", onPointerOver, true);
  return () => {
    observer?.disconnect();
    root.removeEventListener("click", onClick, true);
    root.removeEventListener("pointerover", onPointerOver, true);
  };
}
