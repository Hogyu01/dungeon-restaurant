import { PLAYER_DIRECTION } from "../world/player-controller.js";
import { t } from "./i18n.js";

/**
 * 조작키 바꾸기. 키는 event.code(물리 키 자리)로 저장한다. 한글 입력 상태에서는 W를 눌러도
 * event.key가 "ㅈ"로 와서 글자 기준으로는 WASD가 안 먹기 때문이다.
 * 방향키, Enter, Space는 항상 같이 동작하고 다른 동작에 줄 수 없다(키보드만 쓰는 사람이 막히지 않게).
 */
export const KEY_BINDINGS_STORAGE_KEY = "dungeonRestaurant.settings.keys.v1";

export const BINDABLE_ACTIONS = Object.freeze([
  Object.freeze({ action: "up", label: t("위로 이동"), direction: PLAYER_DIRECTION.UP }),
  Object.freeze({ action: "down", label: t("아래로 이동"), direction: PLAYER_DIRECTION.DOWN }),
  Object.freeze({ action: "left", label: t("왼쪽 이동"), direction: PLAYER_DIRECTION.LEFT }),
  Object.freeze({ action: "right", label: t("오른쪽 이동"), direction: PLAYER_DIRECTION.RIGHT }),
  Object.freeze({ action: "interact", label: t("상호작용"), direction: null }),
]);

export const DEFAULT_KEY_BINDINGS = Object.freeze({
  up: "KeyW",
  down: "KeyS",
  left: "KeyA",
  right: "KeyD",
  interact: "KeyE",
});

/** 항상 동작하는 고정 키. 바꿀 수 없고 다른 동작에 줄 수도 없다. */
export const FIXED_KEYS = Object.freeze({
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Enter: "interact",
  NumpadEnter: "interact",
  Space: "interact",
});

const RESERVED_CODES = new Set([
  ...Object.keys(FIXED_KEYS), "Escape", "Tab", "MetaLeft", "MetaRight", "AltLeft", "AltRight",
  "ControlLeft", "ControlRight", "ShiftLeft", "ShiftRight", "CapsLock", "ContextMenu", "F5", "F11", "F12",
]);

const VALID_CODE = /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Numpad(Add|Subtract|Multiply|Divide|Decimal)|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Backquote|Backslash|Comma|Period|Slash|IntlBackslash|F([1-9]|10)|Home|End|PageUp|PageDown|Insert|Delete|Backspace)$/;

export function isBindableCode(code) {
  return typeof code === "string" && VALID_CODE.test(code) && !RESERVED_CODES.has(code);
}

/** 화면에 보여 줄 키 이름. KeyW → W, Digit1 → 1. */
export function keyCodeLabel(code) {
  if (typeof code !== "string") return "?";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return t("숫자판 {0}", code.slice(6));
  const named = {
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Enter: "Enter", Space: "Space",
    Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'",
    Backquote: "`", Backslash: "\\", Comma: ",", Period: ".", Slash: "/",
  };
  return named[code] ?? code;
}

/** 저장된 값을 검사해서 쓸 수 있는 묶음만 돌려준다. 잘못되면 그 동작만 기본값으로 돌린다. */
export function normalizeKeyBindings(raw) {
  const result = { ...DEFAULT_KEY_BINDINGS };
  if (!raw || typeof raw !== "object") return Object.freeze(result);
  const used = new Set();
  for (const { action } of BINDABLE_ACTIONS) {
    const code = raw[action];
    if (isBindableCode(code) && !used.has(code)) result[action] = code;
    used.add(result[action]);
  }
  // 기본값으로 돌린 동작이 다른 동작의 새 키와 겹치면 전부 기본값으로 되돌린다.
  if (new Set(Object.values(result)).size !== BINDABLE_ACTIONS.length) return DEFAULT_KEY_BINDINGS;
  return Object.freeze(result);
}

/**
 * 한 동작의 키를 바꾼다. 다른 동작이 이미 그 키를 쓰고 있으면 두 동작의 키를 서로 바꾼다
 * (한 키가 두 동작을 하거나 어떤 동작이 키를 잃는 일이 없게).
 */
export function rebindKey(bindings, action, code) {
  if (!BINDABLE_ACTIONS.some((entry) => entry.action === action)) {
    return Object.freeze({ ok: false, code: "UNKNOWN_ACTION", bindings });
  }
  if (!isBindableCode(code)) return Object.freeze({ ok: false, code: "RESERVED_KEY", bindings });
  const next = { ...bindings };
  const previousOwner = BINDABLE_ACTIONS.find((entry) => next[entry.action] === code && entry.action !== action);
  if (previousOwner) next[previousOwner.action] = bindings[action];
  next[action] = code;
  return Object.freeze({ ok: true, bindings: Object.freeze(next), swappedWith: previousOwner?.action ?? null });
}

export function readKeyBindings(storage) {
  if (!storage) return DEFAULT_KEY_BINDINGS;
  try {
    return normalizeKeyBindings(JSON.parse(storage.getItem(KEY_BINDINGS_STORAGE_KEY) ?? "null"));
  } catch {
    return DEFAULT_KEY_BINDINGS;
  }
}

export function writeKeyBindings(storage, bindings) {
  if (!storage) return false;
  try {
    storage.setItem(KEY_BINDINGS_STORAGE_KEY, JSON.stringify(normalizeKeyBindings(bindings)));
    return true;
  } catch {
    return false;
  }
}

/** InputRouter가 쓰는 code → 동작 표. 고정 키를 포함한다. */
export function buildKeyMap(bindings) {
  const normalized = normalizeKeyBindings(bindings);
  const movementByCode = {};
  const actionCodes = new Set();
  const directionOf = Object.fromEntries(BINDABLE_ACTIONS.map((entry) => [entry.action, entry.direction]));
  const assign = (code, action) => {
    if (action === "interact") actionCodes.add(code);
    else movementByCode[code] = directionOf[action];
  };
  for (const [code, action] of Object.entries(FIXED_KEYS)) assign(code, action);
  for (const { action } of BINDABLE_ACTIONS) assign(normalized[action], action);
  return Object.freeze({ movementByCode: Object.freeze(movementByCode), actionCodes: Object.freeze([...actionCodes]) });
}

/** 설정 창에서 바꿀 수 없는 키 옆에 보여 주는 글자. */
export function fixedKeyLabel(action) {
  const codes = Object.entries(FIXED_KEYS).filter(([code, owner]) => owner === action && code !== "NumpadEnter");
  return codes.length === 0 ? "" : t("항상: {0}", codes.map(([code]) => keyCodeLabel(code)).join(", "));
}
