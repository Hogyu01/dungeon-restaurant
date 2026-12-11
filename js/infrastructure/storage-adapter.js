import { createSaveEnvelope, readSaveEnvelope } from "./save-system.js";

export const SAVE_STORAGE_KEYS = Object.freeze({
  CURRENT: "dungeonRestaurant.save.current",
  PREVIOUS: "dungeonRestaurant.save.previous",
  TEMP: "dungeonRestaurant.save.temp",
  AUDIO_SETTINGS: "dungeonRestaurant.settings.audio.v1",
});

export const SAVE_SLOT_COUNT = 3;
export const SELECTED_SLOT_STORAGE_KEY = "dungeonRestaurant.settings.slot.v1";

export function normalizeSaveSlot(value) {
  const slot = Number.parseInt(value, 10);
  return Number.isInteger(slot) && slot >= 1 && slot <= SAVE_SLOT_COUNT ? slot : 1;
}

/**
 * 슬롯별 저장 키. 1번 슬롯은 예전 키를 그대로 써서 슬롯이 생기기 전 세이브가 1번 슬롯으로 이어진다.
 */
export function saveStorageKeysForSlot(slot) {
  const normalized = normalizeSaveSlot(slot);
  if (normalized === 1) {
    return Object.freeze({
      CURRENT: SAVE_STORAGE_KEYS.CURRENT,
      PREVIOUS: SAVE_STORAGE_KEYS.PREVIOUS,
      TEMP: SAVE_STORAGE_KEYS.TEMP,
    });
  }
  return Object.freeze({
    CURRENT: `dungeonRestaurant.slot${normalized}.save.current`,
    PREVIOUS: `dungeonRestaurant.slot${normalized}.save.previous`,
    TEMP: `dungeonRestaurant.slot${normalized}.save.temp`,
  });
}

export function readSelectedSlot(storage) {
  try {
    return normalizeSaveSlot(storage?.getItem(SELECTED_SLOT_STORAGE_KEY));
  } catch {
    return 1;
  }
}

export function writeSelectedSlot(storage, slot) {
  try {
    storage?.setItem(SELECTED_SLOT_STORAGE_KEY, String(normalizeSaveSlot(slot)));
    return true;
  } catch {
    return false;
  }
}

/**
 * 시작 화면 슬롯 목록에 쓰는 요약. 해시 검증 없이 겉만 읽는다(표시용). 이어하기 때는 평소처럼
 * 전체 검증을 거친다.
 */
export function summarizeSaveSlot(storage, slot) {
  const keys = saveStorageKeysForSlot(slot);
  let raw = null;
  try {
    raw = storage?.getItem(keys.CURRENT) ?? null;
  } catch {
    raw = null;
  }
  if (raw === null) return Object.freeze({ slot: normalizeSaveSlot(slot), empty: true });
  try {
    const envelope = JSON.parse(raw);
    const payload = JSON.parse(envelope.payloadCanonicalJson);
    return Object.freeze({
      slot: normalizeSaveSlot(slot),
      empty: false,
      day: payload.campaign?.day ?? null,
      cashG: payload.economy?.cashG ?? null,
      debtG: payload.economy?.debtG ?? null,
      finished: Boolean(payload.campaign?.terminalResult),
      result: payload.campaign?.terminalResult?.type ?? null,
      writtenAtIso: typeof envelope.writtenAtIso === "string" ? envelope.writtenAtIso : null,
    });
  } catch {
    return Object.freeze({ slot: normalizeSaveSlot(slot), empty: false, unreadable: true });
  }
}

const MESSAGE_BY_CODE = Object.freeze({
  STORAGE_WRITE_FAILED: "저장소 쓰기(quota 등)에 실패했습니다.",
  STORAGE_CLEAR_FAILED: "새 게임을 위한 기존 저장 삭제에 실패했습니다.",
  STORAGE_ABSENT: "저장된 데이터가 없습니다.",
});

function failure(code, details = undefined) {
  return Object.freeze({ ok: false, code, message: MESSAGE_BY_CODE[code] ?? code, ...(details ? { details } : {}) });
}

function success(value) {
  return Object.freeze({ ok: true, ...value });
}

/**
 * Task 28 — localStorage(또는 동일 인터페이스의 주입된 backend)를 감싸 current/previous/temp
 * 3-key 회전 프로토콜과 손상 raw 보존을 구현한다. 물리 write는 여기서만 일어난다.
 */
export class StorageAdapter {
  constructor({ storage, slot = 1 }) {
    if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function" ||
        typeof storage.removeItem !== "function") {
      throw new TypeError("StorageAdapter에는 getItem/setItem/removeItem을 갖춘 storage가 필요합니다.");
    }
    this.storage = storage;
    this.slot = normalizeSaveSlot(slot);
    this.keys = saveStorageKeysForSlot(this.slot);
  }

  _rawGet(key) {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  _rawSet(key, value) {
    try {
      this.storage.setItem(key, value);
      return success({});
    } catch (error) {
      return failure("STORAGE_WRITE_FAILED", { key, error: error instanceof Error ? error.message : String(error) });
    }
  }

  _rawRemove(key) {
    try {
      this.storage.removeItem(key);
    } catch {
      // best-effort: temp 삭제 실패는 다음 저장에서 덮어써지므로 치명적이지 않다.
    }
  }

  /** raw 문자열을 그대로 보존한 채 parse/hash/schema까지 검증한다. 손상이면 raw를 함께 돌려준다. */
  async readSlot(key) {
    const raw = this._rawGet(key);
    if (raw === null) return failure("STORAGE_ABSENT", { key });
    const read = await readSaveEnvelope(raw);
    if (!read.ok) return failure(read.code, { key, raw, ...(read.details ?? {}) });
    return success({ key, raw, envelope: read.envelope, payload: read.payload });
  }

  readCurrent() {
    return this.readSlot(this.keys.CURRENT);
  }

  readPrevious() {
    return this.readSlot(this.keys.PREVIOUS);
  }

  /**
   * design 7.6의 저장 순서 3~6단계: 기존 valid current를 previous로 복사→read-back, temp에
   * 쓰고 read-back, temp raw를 current로 승격→read-back, 성공 후 temp 삭제. 중간 실패 시
   * 이미 있던 valid current/previous raw를 절대 덮어쓰지 않는다.
   */
  async writeCurrentWithRotation(snapshot) {
    const created = await createSaveEnvelope(snapshot);
    if (!created.ok) return created;
    const nextRaw = JSON.stringify(created.envelope);

    const existingCurrent = await this.readSlot(this.keys.CURRENT);
    if (existingCurrent.ok) {
      const previousWrite = this._rawSet(this.keys.PREVIOUS, existingCurrent.raw);
      if (!previousWrite.ok) return previousWrite;
      const previousReadback = await this.readSlot(this.keys.PREVIOUS);
      if (!previousReadback.ok || previousReadback.raw !== existingCurrent.raw) {
        return failure("STORAGE_WRITE_FAILED", { key: this.keys.PREVIOUS, stage: "previous-readback" });
      }
    }

    const tempWrite = this._rawSet(this.keys.TEMP, nextRaw);
    if (!tempWrite.ok) return tempWrite;
    const tempReadback = await this.readSlot(this.keys.TEMP);
    if (!tempReadback.ok || tempReadback.raw !== nextRaw) {
      return failure("STORAGE_WRITE_FAILED", { key: this.keys.TEMP, stage: "temp-readback" });
    }

    const currentWrite = this._rawSet(this.keys.CURRENT, tempReadback.raw);
    if (!currentWrite.ok) return currentWrite;
    const currentReadback = await this.readSlot(this.keys.CURRENT);
    if (!currentReadback.ok || currentReadback.raw !== nextRaw) {
      return failure("STORAGE_WRITE_FAILED", { key: this.keys.CURRENT, stage: "current-readback" });
    }

    this._rawRemove(this.keys.TEMP);
    return success({ envelope: created.envelope, payload: created.payload });
  }

  /** current가 손상됐을 때 valid previous를 current로 승격한다(같은 read-back 보장). */
  async recoverFromPrevious() {
    const previous = await this.readSlot(this.keys.PREVIOUS);
    if (!previous.ok) return previous;
    const write = this._rawSet(this.keys.CURRENT, previous.raw);
    if (!write.ok) return write;
    const readback = await this.readSlot(this.keys.CURRENT);
    if (!readback.ok || readback.raw !== previous.raw) {
      return failure("STORAGE_WRITE_FAILED", { key: this.keys.CURRENT, stage: "recovery-readback" });
    }
    return success({ envelope: readback.envelope, payload: readback.payload, recoveredFrom: "previous" });
  }

  /** current/previous 둘 다 손상됐을 때 표시용으로 두 raw를 함께 보존한다. */
  async diagnoseCorruption() {
    const current = await this.readSlot(this.keys.CURRENT);
    const previous = await this.readSlot(this.keys.PREVIOUS);
    return Object.freeze({
      current: current.ok ? { ok: true } : { ok: false, code: current.code, raw: current.details?.raw ?? null },
      previous: previous.ok ? { ok: true } : { ok: false, code: previous.code, raw: previous.details?.raw ?? null },
    });
  }

  clearCampaign() {
    const keys = [this.keys.CURRENT, this.keys.PREVIOUS, this.keys.TEMP];
    try {
      for (const key of keys) this.storage.removeItem(key);
      const retainedKeys = keys.filter((key) => this.storage.getItem(key) !== null);
      if (retainedKeys.length > 0) return failure("STORAGE_CLEAR_FAILED", { retainedKeys });
      return success({ clearedKeys: keys });
    } catch (error) {
      return failure("STORAGE_CLEAR_FAILED", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

/** Node/브라우저 어디서든 쓸 수 있는 in-memory storage — 테스트와, localStorage 부재 환경 fallback. */
export class InMemoryStorage {
  constructor() {
    this._map = new Map();
  }

  getItem(key) {
    return this._map.has(key) ? this._map.get(key) : null;
  }

  setItem(key, value) {
    this._map.set(key, String(value));
  }

  removeItem(key) {
    this._map.delete(key);
  }
}
