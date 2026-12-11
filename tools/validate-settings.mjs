#!/usr/bin/env node
// 설정: 조작키 바꾸기(물리 키 자리 기준, 겹치면 서로 교환, 고정 키 보호)와 저장 슬롯 분리.
import { keyboardToLogicalInput, LOGICAL_INPUT_KIND } from "../js/ui/input-router.js";
import {
  buildKeyMap,
  DEFAULT_KEY_BINDINGS,
  fixedKeyLabel,
  isBindableCode,
  KEY_BINDINGS_STORAGE_KEY,
  keyCodeLabel,
  normalizeKeyBindings,
  readKeyBindings,
  rebindKey,
  writeKeyBindings,
} from "../js/ui/key-bindings.js";
import {
  InMemoryStorage,
  readSelectedSlot,
  SAVE_STORAGE_KEYS,
  saveStorageKeysForSlot,
  StorageAdapter,
  summarizeSaveSlot,
  writeSelectedSlot,
} from "../js/infrastructure/storage-adapter.js";
import { challengeStorageKey, CHALLENGE_STORAGE_KEY } from "../js/domain/challenge.js";
import { describeSaveSlot } from "../js/app/bootstrap.js";
import { PLAYER_DIRECTION } from "../js/world/player-controller.js";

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
const press = (code, key, keyMap, type = "keydown") => keyboardToLogicalInput({ type, key, code }, keyMap);

await check("korean-ime-still-moves-by-key-position", () => {
  const keyMap = buildKeyMap(DEFAULT_KEY_BINDINGS);
  const up = press("KeyW", "ㅈ", keyMap);
  assert(up?.kind === LOGICAL_INPUT_KIND.MOVEMENT && up.direction === PLAYER_DIRECTION.UP, "한글 상태 W가 이동이 아닙니다.");
  assert(press("KeyE", "ㄷ", keyMap)?.kind === LOGICAL_INPUT_KIND.ACTION, "한글 상태 E가 상호작용이 아닙니다.");
  assert(press("KeyW", "ㅈ", null) === null, "설정 없는 예전 방식이 바뀌었습니다(호환 확인).");
  return "W=ㅈ도 위로 이동";
});

await check("rebind-moves-action-and-old-key-stops", () => {
  const rebound = rebindKey(DEFAULT_KEY_BINDINGS, "interact", "KeyF");
  assert(rebound.ok && rebound.bindings.interact === "KeyF", "상호작용 키가 안 바뀌었습니다.");
  const keyMap = buildKeyMap(rebound.bindings);
  assert(press("KeyF", "f", keyMap)?.kind === LOGICAL_INPUT_KIND.ACTION, "새 키 F가 상호작용이 아닙니다.");
  assert(press("KeyE", "e", keyMap) === null, "옛 키 E가 아직 상호작용입니다.");
  assert(press("Enter", "Enter", keyMap)?.kind === LOGICAL_INPUT_KIND.ACTION, "Enter가 안 먹습니다.");
  assert(press("ArrowLeft", "ArrowLeft", keyMap)?.direction === PLAYER_DIRECTION.LEFT, "방향키가 안 먹습니다.");
  assert(press("", "ArrowUp", keyMap)?.direction === PLAYER_DIRECTION.UP, "code 없는 방향키가 안 먹습니다.");
  assert(press("KeyF", "f", keyMap, "keyup") === null, "상호작용 키를 뗄 때 입력이 생겼습니다.");
});

await check("taken-key-swaps-instead-of-doubling", () => {
  const rebound = rebindKey(DEFAULT_KEY_BINDINGS, "up", "KeyD");
  assert(rebound.ok && rebound.swappedWith === "right", "겹친 키를 교환하지 않았습니다.");
  assert(rebound.bindings.up === "KeyD" && rebound.bindings.right === "KeyW", "교환 결과가 다릅니다.");
  assert(new Set(Object.values(rebound.bindings)).size === 5, "한 키가 두 동작에 붙었습니다.");
});

await check("fixed-and-system-keys-cannot-be-taken", () => {
  for (const code of ["ArrowUp", "Enter", "Space", "Escape", "Tab", "F5", "ShiftLeft"]) {
    assert(!isBindableCode(code), `${code}를 바꿀 수 있게 돼 있습니다.`);
    assert(!rebindKey(DEFAULT_KEY_BINDINGS, "up", code).ok, `${code}로 바꿔졌습니다.`);
  }
  assert(isBindableCode("KeyI") && isBindableCode("Digit1") && isBindableCode("Semicolon"), "일반 키가 막혔습니다.");
  assert(keyCodeLabel("KeyW") === "W" && keyCodeLabel("Digit1") === "1", "키 이름 표시가 다릅니다.");
  assert(fixedKeyLabel("interact") === "항상: Enter, Space", `고정 키 표시: ${fixedKeyLabel("interact")}`);
});

await check("stored-bindings-survive-and-bad-data-falls-back", () => {
  const storage = new InMemoryStorage();
  assert(JSON.stringify(readKeyBindings(storage)) === JSON.stringify(DEFAULT_KEY_BINDINGS), "빈 저장소 기본값이 아닙니다.");
  const rebound = rebindKey(DEFAULT_KEY_BINDINGS, "left", "KeyJ").bindings;
  writeKeyBindings(storage, rebound);
  assert(readKeyBindings(storage).left === "KeyJ", "저장한 키를 못 읽습니다.");
  storage.setItem(KEY_BINDINGS_STORAGE_KEY, "{oops");
  assert(readKeyBindings(storage).left === "KeyA", "깨진 값을 그대로 썼습니다.");
  const doubled = normalizeKeyBindings({ up: "KeyQ", down: "KeyQ" });
  assert(new Set(Object.values(doubled)).size === 5, "겹친 저장값을 그대로 썼습니다.");
  assert(normalizeKeyBindings({ up: "Escape" }).up === "KeyW", "막힌 키 저장값을 그대로 썼습니다.");
});

await check("slots-keep-separate-saves", async () => {
  assert(saveStorageKeysForSlot(1).CURRENT === SAVE_STORAGE_KEYS.CURRENT, "1번 슬롯이 예전 키를 안 씁니다.");
  assert(saveStorageKeysForSlot(2).CURRENT !== SAVE_STORAGE_KEYS.CURRENT, "2번 슬롯이 1번과 같은 키를 씁니다.");
  assert(saveStorageKeysForSlot(9).CURRENT === SAVE_STORAGE_KEYS.CURRENT, "범위 밖 슬롯을 막지 않았습니다.");
  assert(challengeStorageKey(1) === CHALLENGE_STORAGE_KEY && challengeStorageKey(3) !== CHALLENGE_STORAGE_KEY,
    "도전 기록 키가 슬롯별로 나뉘지 않습니다.");
  const storage = new InMemoryStorage();
  const slot1 = new StorageAdapter({ storage, slot: 1 });
  const slot2 = new StorageAdapter({ storage, slot: 2 });
  storage.setItem(slot1.keys.CURRENT, "one");
  storage.setItem(slot2.keys.CURRENT, "two");
  assert(slot2.clearCampaign().ok, "2번 슬롯 지우기 실패");
  assert(storage.getItem(slot1.keys.CURRENT) === "one", "2번 슬롯 새 게임이 1번 세이브를 지웠습니다.");
  assert(storage.getItem(slot2.keys.CURRENT) === null, "2번 슬롯이 안 지워졌습니다.");
});

await check("selected-slot-and-summary", () => {
  const storage = new InMemoryStorage();
  assert(readSelectedSlot(storage) === 1, "기본 슬롯이 1이 아닙니다.");
  writeSelectedSlot(storage, 3);
  assert(readSelectedSlot(storage) === 3, "고른 슬롯을 기억하지 않습니다.");
  writeSelectedSlot(storage, "7");
  assert(readSelectedSlot(storage) === 1, "없는 슬롯을 받아들였습니다.");
  assert(describeSaveSlot(summarizeSaveSlot(storage, 2)) === "슬롯 2 · 비어 있음", "빈 슬롯 표시가 다릅니다.");
  const payload = { campaign: { day: 5, terminalResult: null }, economy: { cashG: 340, debtG: 2100 } };
  storage.setItem(saveStorageKeysForSlot(2).CURRENT, JSON.stringify({
    payloadCanonicalJson: JSON.stringify(payload), writtenAtIso: "2026-12-11T00:00:00.000Z",
  }));
  const line = describeSaveSlot(summarizeSaveSlot(storage, 2));
  assert(line === "슬롯 2 · 5일차 · 현금 340G", `슬롯 요약이 "${line}"입니다.`);
  storage.setItem(saveStorageKeysForSlot(3).CURRENT, "garbage");
  assert(describeSaveSlot(summarizeSaveSlot(storage, 3)).includes("읽을 수 없는"), "깨진 세이브 표시가 없습니다.");
  return line;
});

const passed = results.filter(Boolean).length;
console.log(`Settings validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
