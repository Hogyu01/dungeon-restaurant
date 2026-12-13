import { CommandBus } from "../core/command-bus.js";
import { Scheduler } from "../core/scheduler.js";
import {
  createDiagnostic,
  diagnosticFromError,
  DIAGNOSTIC_SEVERITY,
} from "../core/diagnostic.js";
import { freezeDeep } from "../core/result.js";
import { GameStore } from "../core/store.js";
import { registerCashTransactionAPI } from "../domain/cash-transaction-api.js";
import { createEconomyState } from "../domain/economy.js";
import { registerDirectServiceSystem } from "../domain/direct-service.js";
import {
  createInventoryAccountingState,
  registerInventoryAccounting,
} from "../domain/inventory-accounting.js";
import { createInventoryState } from "../domain/inventory.js";
import {
  DAY_LOOP_TRIGGER,
  registerDayLoopController,
} from "../domain/day-loop.js";
import { createMenuState, registerMenuSystem } from "../domain/menu.js";
import { registerOrderSystem } from "../domain/orders.js";
import { registerServiceCleanupSystem } from "../domain/service-cleanup.js";
import { registerCampaignOutcomeSystem } from "../domain/terminal-result.js";
import { registerDayInitializationSystem } from "../domain/day-initialization.js";
import { CampaignManager } from "../domain/campaign.js";
import {
  applyChallengeToBalance,
  applyChallengeToIngredients,
  beginChallengeRun,
  CHALLENGE_LEVELS,
  challengeStorageKey,
  challengeRules,
  readChallengeProgress,
  recordChallengeResult,
  unlockedChallengeLevel,
  writeChallengeProgress,
} from "../domain/challenge.js";
import {
  applyPerkToBalance,
  computeRunScore,
  deriveRunSeed,
  formatSeed,
  getPerk,
  legacyStorageKey,
  nextLegacyStep,
  parseSeedParam,
  readLegacyProgress,
  readRogueliteState,
  readRoutePicks,
  recordLegacyRun,
  rememberSeedOverride,
  rogueliteRecordForNewRun,
  seedOverrideFor,
  selectLegacyPerk,
  unlockedPerkIds,
  writeLegacyProgress,
} from "../domain/roguelite.js";
import { routeAheadToday } from "../domain/run-synergy.js";
import { registerGuestFlowSystem } from "../world/guest-flow.js";
import { guestMealDwellMs, registerGuestBookSystem } from "../domain/guest-kinds.js";
import { registerGuestOutcomeSystem } from "../world/guest-outcomes.js";
import { createGuestPassabilityGrid } from "../world/passability-grid.js";
import {
  readSelectedSlot,
  SAVE_SLOT_COUNT,
  StorageAdapter,
  summarizeSaveSlot,
  writeSelectedSlot,
} from "../infrastructure/storage-adapter.js";
import {
  BINDABLE_ACTIONS,
  buildKeyMap,
  DEFAULT_KEY_BINDINGS,
  fixedKeyLabel,
  keyCodeLabel,
  readKeyBindings,
  rebindKey,
  writeKeyBindings,
} from "../ui/key-bindings.js";
import { createRecipeState, RecipeSystem } from "../domain/recipe.js";
import { createSaleSlotsState } from "../domain/sale-slots.js";
import { createSalesState } from "../domain/sales.js";
import { createServiceTimerState, RUNTIME_PHASE } from "../domain/timer-state.js";
import { CANONICAL_CONTENT_SPECIFICATIONS } from "../infrastructure/canonical-content.js";
import { DataLoader } from "../infrastructure/data-loader.js";
import { BASE_MAP_ID, navigationPointToWorld } from "../world/map-schema.js";
import { MapLoader, mapLoadReportToBootOutcome } from "../world/map-loader.js";
import { PixiSceneAdapter } from "../render/pixi-scene-adapter.js";
import { GuestMotionTracker } from "../render/guest-motion-tracker.js";
import { VfxSystem } from "../render/vfx-system.js";
import { AudioSystem } from "../infrastructure/audio-system.js";
import {
  AUDIO_ASSET_PATHS, EXTENDED_CUE_EVENT_BINDINGS, MUSIC_LOOP_END_SEC, MUSIC_TRACK, MUST_CUE_EVENT_BINDINGS,
  PRESENTATION_CUE,
} from "../infrastructure/audio-cues.js";
import { AudioDirector } from "./audio-director.js";
import { installUiSounds } from "../ui/ui-sounds.js";
import { CreditsShell } from "../ui/credits-shell.js";
import { ErrorScreen } from "../ui/error-screen.js";
import {
  CampaignResultOverlay,
  tavernGrowthSummary,
  runBuildFromSnapshot,
  SettingsOverlay,
  SettlementOverlay,
  UpgradeCardOverlay,
  IncidentOverlay,
  ContractRevealOverlay,
} from "../ui/management-ui.js";
import { OnboardingGuide } from "../ui/onboarding.js";
import { attachFirstTimeTips, OnboardingHints } from "../ui/onboarding-hints.js";
import { PayoutFx } from "../ui/juice.js";
import { flyIcons } from "../ui/craft-fx.js";
import { RouteMapOverlay } from "../ui/route-map-overlay.js";
import { CONTRACT_RISK_LABEL, INGREDIENT_ICON_PATH, PrototypeHubAdapter } from "../ui/prototype-hub-adapter.js";
import { WORLD_INTERACTION_COMMAND_TYPE } from "../world/interaction-router.js";
import { SimulationLoop } from "./simulation-loop.js";
import { FAST_FORWARD_TIME_SCALE, projectServiceFlow } from "../domain/service-flow.js";
import { timerZeroStableId } from "../domain/timer-system.js";
import { createRuntimeComposition } from "./runtime-composition.js";
import {
  DEFAULT_BUILD_METADATA,
  validateBuildMetadata,
} from "./build-metadata.js";
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_IDS,
  validateFeatureFlags,
} from "./feature-flags.js";
import { FeatureRegistry } from "./feature-registry.js";
import { qualityGradeInfo } from "../domain/quality-grade.js";
import { countWalkoutsOnDay } from "../domain/catch-up.js";
import { currentLocale, LOCALE_LABELS, SUPPORTED_LOCALES, t, translateDocument, writeLocale } from "../ui/i18n.js";

// assets/feedback-assets.json과 같은 값이다 — fetch 왕복 없이 boot 초기(STORE stage)에 바로
// VfxSystem을 만들 수 있게 여기 그대로 옮겨 적었다.
const VFX_SHEET_CONFIG = Object.freeze({
  vfxSheet: Object.freeze({ width: 192, height: 128, columns: 3, rows: 2, frameWidth: 64, frameHeight: 64, frameCount: 6 }),
  vfx: Object.freeze([
    Object.freeze({ id: "vfx.sale_success", fps: 12, anchor: "CENTER" }),
    Object.freeze({ id: "vfx.cooking_success", fps: 10, anchor: "BOTTOM_CENTER" }),
    Object.freeze({ id: "vfx.cooking_waste", fps: 10, anchor: "BOTTOM_CENTER" }),
    Object.freeze({ id: "vfx.order_failure", fps: 12, anchor: "BOTTOM_CENTER" }),
  ]),
});
// 판매 글자 묶음(표시 전용): 손님 자리 좌표에서 머리 위(손님 그림 높이 44px + 여백)부터 쌓고,
// 줄 사이 간격, 줄마다 늦게 나타나는 시간, 묶음 전체가 보이는 시간.
const SALE_POPUP_HEAD_OFFSET_PX = 48;
const SALE_POPUP_GAP_PX = 2;
const SALE_POPUP_STAGGER_MS = 130;
const SALE_POPUP_MS = 1300;
// 주문 실패 연기: 시트(6칸 12fps = 0.5초)보다 조금 길게 남아 먹구름이 걷힌 뒤에도 실패가 읽힌다.
const ORDER_FAILURE_PUFF_MS = 720;
// 실패 글자는 먹구름(손님 자리에서 64px 높이) 위에 띄워 X를 가리지 않는다.
const ORDER_FAILURE_TEXT_OFFSET_PX = 66;

const PROTOTYPE_QA_ROUTE = "prototype-baseline";
const DETERMINISTIC_CORE_QA_ROUTE = "deterministic-core";
const DATA_VALIDATION_QA_ROUTE = "data-validation";
const BOOTSTRAP_FEATURE_QA_ROUTE = "bootstrap-features";
const MAP_VALIDATION_QA_ROUTE = "map-validation";
const PLAYER_WORLD_QA_ROUTE = "player-world";
const DAY_LOOP_QA_ROUTE = "day-loop";
const ONE_DAY_QA_ROUTE = "one-day";
const TIMER_SYSTEM_QA_ROUTE = "timer-system";
const PIXI_RENDERER_QA_ROUTE = "pixi-renderer";
const MANAGEMENT_UI_QA_ROUTE = "management-ui";
const STORE_SHOWCASE_QA_ROUTE = "store-showcase";

export const BOOT_STAGE = Object.freeze({
  SHELL: "SHELL",
  BUILD_FLAGS: "BUILD_FLAGS",
  DATA: "DATA",
  MAP: "MAP",
  ASSET: "ASSET",
  SAVE: "SAVE",
  STORE: "STORE",
});

export const BOOT_STAGE_ORDER = Object.freeze([
  BOOT_STAGE.SHELL,
  BOOT_STAGE.BUILD_FLAGS,
  BOOT_STAGE.DATA,
  BOOT_STAGE.MAP,
  BOOT_STAGE.ASSET,
  BOOT_STAGE.SAVE,
  BOOT_STAGE.STORE,
]);

export const BOOT_STATUS = Object.freeze({
  IDLE: "IDLE",
  BOOTING: "BOOTING",
  READY: "READY",
  BLOCKED: "BLOCKED",
});

export const BOOT_STAGE_STATUS = Object.freeze({
  PENDING: "PENDING",
  RUNNING: "RUNNING",
  PASS: "PASS",
  SKIPPED: "SKIPPED",
  FAIL: "FAIL",
});

function requireElement(root, selector) {
  const element = root.querySelector(selector);
  if (!element) {
    throw new Error(`필수 DOM 요소를 찾을 수 없습니다: ${selector}`);
  }
  return element;
}

function showScreen(root, screenId) {
  root.querySelectorAll(".screen").forEach((element) => {
    element.classList.toggle("hidden", element.id !== screenId);
  });
}

function stageResult({ ok, value = undefined, status = undefined, code, diagnostics = [], details = undefined }) {
  return Object.freeze({
    ok,
    ...(value === undefined ? {} : { value }),
    ...(status === undefined ? {} : { status }),
    code,
    diagnostics: Object.freeze([...diagnostics]),
    ...(details === undefined ? {} : { details: freezeDeep(details) }),
  });
}

export function bootStagePass(value, details = undefined, code = "BOOT_STAGE_PASS") {
  return stageResult({ ok: true, value, status: BOOT_STAGE_STATUS.PASS, code, details });
}

export function bootStageSkipped(value, code, details = undefined) {
  return stageResult({ ok: true, value, status: BOOT_STAGE_STATUS.SKIPPED, code, details });
}

export function bootStageFailure(code, diagnostics, details = undefined) {
  return stageResult({ ok: false, code, diagnostics, details });
}

function bootDiagnostic(stageId, code, errorType, details = undefined, error = undefined) {
  const context = {
    severity: DIAGNOSTIC_SEVERITY.FATAL_BOOT,
    subsystem: "AppBootstrap",
    filename: stageId === BOOT_STAGE.DATA ? "data/content-manifest.json" : "js/app/bootstrap.js",
    errorType,
    code,
    fieldPath: `$boot.${stageId.toLowerCase()}`,
    details: { stageId, ...(details && typeof details === "object" ? details : {}) },
  };
  return error === undefined ? createDiagnostic(context) : diagnosticFromError(error, context);
}

/** Immutable, observable projection of stage order, status, and diagnostics. */
/** 판매 연출용: 이 접시에 붙은 판매 규칙을 짧은 글 한 줄로. 붙은 게 없으면 null. */
function saleRuleLine(saleRules) {
  if (!saleRules) return null;
  const percent = (bp) => `${bp > 0 ? "+" : ""}${Math.round(bp / 100)}%`;
  const parts = [];
  if (saleRules.catchUpBp) parts.push(t("인심 {0}", percent(saleRules.catchUpBp)));
  if (saleRules.levyBp) parts.push(t("길드 몫 {0}", percent(saleRules.levyBp)));
  if (saleRules.pickyBp) parts.push(t("까다로움 {0}", percent(saleRules.pickyBp)));
  if (saleRules.cravingBp) parts.push(t("입맛 {0}", `+${saleRules.cravingBp / 100}%`)); // r11 오늘의 입맛
  if (parts.length === 0) return null;
  const total = (saleRules.catchUpBp ?? 0) + (saleRules.levyBp ?? 0) + (saleRules.pickyBp ?? 0) + (saleRules.cravingBp ?? 0);
  return { text: parts.join(" · "), good: total > 0 };
}

export class BootStateProjection {
  constructor({ onChange = null } = {}) {
    if (onChange !== null && typeof onChange !== "function") {
      throw new TypeError("BootStateProjection onChange는 함수 또는 null이어야 합니다.");
    }
    this.onChange = onChange;
    this.sequence = 0;
    this.status = BOOT_STATUS.IDLE;
    this.activeStage = null;
    this.canStart = false;
    this.diagnostics = [];
    this.stages = new Map(BOOT_STAGE_ORDER.map((stageId) => [stageId, {
      stageId,
      status: BOOT_STAGE_STATUS.PENDING,
      sequenceStarted: null,
      sequenceCompleted: null,
      code: null,
      details: null,
    }]));
  }

  begin(stageId) {
    const index = BOOT_STAGE_ORDER.indexOf(stageId);
    if (index < 0) throw new RangeError(`알 수 없는 boot stage입니다: ${stageId}`);
    if (this.status === BOOT_STATUS.BLOCKED || this.status === BOOT_STATUS.READY) {
      throw new Error(`완료된 boot projection에서 stage를 시작할 수 없습니다: ${stageId}`);
    }
    for (let prior = 0; prior < index; prior += 1) {
      const status = this.stages.get(BOOT_STAGE_ORDER[prior]).status;
      if (![BOOT_STAGE_STATUS.PASS, BOOT_STAGE_STATUS.SKIPPED].includes(status)) {
        throw new Error(`boot stage 순서 위반: ${stageId} before ${BOOT_STAGE_ORDER[prior]}`);
      }
    }
    const stage = this.stages.get(stageId);
    if (stage.status !== BOOT_STAGE_STATUS.PENDING) {
      throw new Error(`boot stage가 중복 시작됐습니다: ${stageId}`);
    }
    this.sequence += 1;
    stage.status = BOOT_STAGE_STATUS.RUNNING;
    stage.sequenceStarted = this.sequence;
    this.status = BOOT_STATUS.BOOTING;
    this.activeStage = stageId;
    this.#emit();
  }

  complete(stageId, { status = BOOT_STAGE_STATUS.PASS, code = "BOOT_STAGE_PASS", details = null, diagnostics = [] } = {}) {
    if (![BOOT_STAGE_STATUS.PASS, BOOT_STAGE_STATUS.SKIPPED].includes(status)) {
      throw new TypeError("완료 stage status는 PASS 또는 SKIPPED여야 합니다.");
    }
    const stage = this.stages.get(stageId);
    if (!stage || stage.status !== BOOT_STAGE_STATUS.RUNNING || this.activeStage !== stageId) {
      throw new Error(`실행 중이 아닌 boot stage를 완료할 수 없습니다: ${stageId}`);
    }
    this.sequence += 1;
    stage.status = status;
    stage.sequenceCompleted = this.sequence;
    stage.code = code;
    stage.details = details === null ? null : freezeDeep(details);
    this.diagnostics.push(...diagnostics);
    this.activeStage = null;
    this.#emit();
  }

  fail(stageId, { code, diagnostics = [], details = null }) {
    const stage = this.stages.get(stageId);
    if (!stage || stage.status !== BOOT_STAGE_STATUS.RUNNING || this.activeStage !== stageId) {
      throw new Error(`실행 중이 아닌 boot stage를 실패 처리할 수 없습니다: ${stageId}`);
    }
    this.sequence += 1;
    stage.status = BOOT_STAGE_STATUS.FAIL;
    stage.sequenceCompleted = this.sequence;
    stage.code = code;
    stage.details = details === null ? null : freezeDeep(details);
    this.diagnostics.push(...diagnostics);
    this.activeStage = null;
    this.status = BOOT_STATUS.BLOCKED;
    this.canStart = false;

    const failedIndex = BOOT_STAGE_ORDER.indexOf(stageId);
    for (let index = failedIndex + 1; index < BOOT_STAGE_ORDER.length; index += 1) {
      const skipped = this.stages.get(BOOT_STAGE_ORDER[index]);
      if (skipped.status !== BOOT_STAGE_STATUS.PENDING) continue;
      this.sequence += 1;
      skipped.status = BOOT_STAGE_STATUS.SKIPPED;
      skipped.sequenceStarted = this.sequence;
      skipped.sequenceCompleted = this.sequence;
      skipped.code = "BLOCKED_BY_PREVIOUS_STAGE";
      skipped.details = freezeDeep({ blockedBy: stageId });
    }
    this.#emit();
  }

  ready() {
    if (BOOT_STAGE_ORDER.some((stageId) => ![
      BOOT_STAGE_STATUS.PASS,
      BOOT_STAGE_STATUS.SKIPPED,
    ].includes(this.stages.get(stageId).status))) {
      throw new Error("모든 boot stage가 완료되기 전에 READY가 요청됐습니다.");
    }
    this.status = BOOT_STATUS.READY;
    this.activeStage = null;
    this.canStart = true;
    this.#emit();
  }

  snapshot() {
    return freezeDeep({
      status: this.status,
      activeStage: this.activeStage,
      canStart: this.canStart,
      sequence: this.sequence,
      stages: BOOT_STAGE_ORDER.map((stageId) => ({ ...this.stages.get(stageId) })),
      diagnostics: [...this.diagnostics],
    });
  }

  #emit() {
    if (!this.onChange) return;
    try {
      this.onChange(this.snapshot());
    } catch {
      // Projection observers are non-authoritative and cannot alter boot ordering.
    }
  }
}

function normalizeStageResult(raw) {
  if (raw === undefined) return bootStagePass(undefined);
  if (!raw || typeof raw !== "object" || typeof raw.ok !== "boolean") {
    return bootStagePass(raw);
  }
  return stageResult({
    ok: raw.ok,
    value: raw.value,
    status: raw.status ?? (raw.ok ? BOOT_STAGE_STATUS.PASS : BOOT_STAGE_STATUS.FAIL),
    code: raw.code ?? (raw.ok ? "BOOT_STAGE_PASS" : "BOOT_STAGE_FAILED"),
    diagnostics: Array.isArray(raw.diagnostics) ? raw.diagnostics : [],
    details: raw.details,
  });
}

/** Executes the fixed shell→build/flag→data→Map→asset→save→store sequence. */
export async function executeBootPipeline({ stages, projection = new BootStateProjection() }) {
  if (!stages || typeof stages !== "object") throw new TypeError("boot stages object가 필요합니다.");
  const values = Object.create(null);

  for (const stageId of BOOT_STAGE_ORDER) {
    const execute = stages[stageId];
    if (typeof execute !== "function") throw new TypeError(`boot stage callback이 없습니다: ${stageId}`);
    projection.begin(stageId);
    let outcome;
    try {
      outcome = normalizeStageResult(await execute(Object.freeze({ ...values })));
    } catch (error) {
      const diagnostic = bootDiagnostic(stageId, "BOOT_STAGE_EXCEPTION", "BootStageError", undefined, error);
      outcome = bootStageFailure(diagnostic.code, [diagnostic]);
    }

    if (!outcome.ok) {
      const diagnostics = outcome.diagnostics.length > 0
        ? outcome.diagnostics
        : [bootDiagnostic(stageId, outcome.code, "BootStageError", outcome.details)];
      projection.fail(stageId, {
        code: outcome.code,
        diagnostics,
        details: outcome.details ?? null,
      });
      return Object.freeze({
        ok: false,
        code: outcome.code,
        failedStage: stageId,
        values: Object.freeze({ ...values }),
        diagnostics: Object.freeze([...diagnostics]),
        projection: projection.snapshot(),
      });
    }

    values[stageId] = outcome.value;
    projection.complete(stageId, {
      status: outcome.status,
      code: outcome.code,
      details: outcome.details ?? null,
      diagnostics: outcome.diagnostics,
    });
  }

  projection.ready();
  return Object.freeze({
    ok: true,
    code: "BOOT_READY",
    failedStage: null,
    values: Object.freeze({ ...values }),
    diagnostics: Object.freeze([...projection.snapshot().diagnostics]),
    projection: projection.snapshot(),
  });
}

/** Mounts routes that must survive every later boot failure. */
export function createStartupShell(root = document) {
  const startButton = requireElement(root, "#btn-start");
  const credits = new CreditsShell({ root });
  const errorScreen = new ErrorScreen({
    root,
    showScreen: (screenId) => showScreen(root, screenId),
  });
  startButton.disabled = true;
  startButton.setAttribute("aria-disabled", "true");
  root.documentElement.dataset.credits = "closed";
  root.documentElement.dataset.modalOpen = "closed";
  root.documentElement.dataset.campaignStart = "booting";
  return Object.freeze({
    credits,
    errorScreen,
    showScreen: (screenId) => showScreen(root, screenId),
    setStartEnabled(enabled) {
      startButton.disabled = !enabled;
      startButton.setAttribute("aria-disabled", String(!enabled));
      root.documentElement.dataset.campaignStart = enabled ? "available" : "blocked";
    },
  });
}

/** 슬롯 목록 한 줄: "슬롯 2 · 5일차 · 현금 340G", "슬롯 3 · 비어 있음". */
export function describeSaveSlot(summary) {
  const head = t("슬롯 {0}", summary.slot);
  if (summary.empty) return t("{0} · 비어 있음", head);
  if (summary.unreadable) return t("{0} · 읽을 수 없는 저장", head);
  if (summary.finished) return t("{0} · 끝난 판({1})", head, summary.result === "VICTORY" ? t("승리") : t("패배"));
  return t("{0} · {1}일차 · 현금 {2}G", head, summary.day, summary.cashG);
}

export class AppBootstrap {
  constructor({
    root = document,
    buildMetadata = DEFAULT_BUILD_METADATA,
    featureFlags = DEFAULT_FEATURE_FLAGS,
    gateArtifacts = [],
    dataLoader = new DataLoader(),
    mapLoader = new MapLoader(),
    mapSpecifications = [],
    stageOverrides = {},
  } = {}) {
    if (!root || typeof root.querySelector !== "function") throw new TypeError("AppBootstrap root document가 필요합니다.");
    if (!dataLoader || typeof dataLoader.loadAll !== "function") throw new TypeError("AppBootstrap DataLoader가 필요합니다.");
    if (!mapLoader || typeof mapLoader.load !== "function") throw new TypeError("AppBootstrap MapLoader가 필요합니다.");
    if (!Array.isArray(mapSpecifications)) throw new TypeError("mapSpecifications는 배열이어야 합니다.");
    if (!stageOverrides || typeof stageOverrides !== "object" || Array.isArray(stageOverrides)) {
      throw new TypeError("stageOverrides는 object여야 합니다.");
    }
    for (const stageId of Object.keys(stageOverrides)) {
      if (!BOOT_STAGE_ORDER.includes(stageId) || typeof stageOverrides[stageId] !== "function") {
        throw new TypeError(`유효하지 않은 boot stage override입니다: ${stageId}`);
      }
    }

    this.root = root;
    this.buildMetadataInput = buildMetadata;
    this.featureFlagsInput = featureFlags;
    this.gateArtifacts = gateArtifacts;
    this.dataLoader = dataLoader;
    this.mapLoader = mapLoader;
    this.mapSpecifications = Object.freeze([...mapSpecifications]);
    this.stageOverrides = stageOverrides;
    this.shell = null;
    this.scene = null;
    this.hub = null;
    this.storageAdapter = null;
    this.store = null;
    this.commandBus = null;
    this.cashTransactionAPI = null;
    this.inventoryAccountingAPI = null;
    this.marketSystem = null;
    this.facilitySystem = null;
    this.contractSystem = null;
    this.recipeSystem = null;
    this.menuSystem = null;
    this.dayLoopController = null;
    this.directServiceSystem = null;
    this.orderSystem = null;
    this.serviceCleanupSystem = null;
    this.campaignOutcomeSystem = null;
    this.dayInitializationSystem = null;
    this.campaignManager = null;
    this.guestFlowSystem = null;
    this.guestOutcomeSystem = null;
    this.guestMotionTracker = null;
    this.vfxSystem = null;
    this.payoutFx = null;
    this.audioSystem = null;
    this.settingsOverlay = null;
    this.scheduler = null;
    this.simulationLoop = null;
    this.reputationSystem = null;
    this.runUpgradeSystem = null;
    this.rogueliteSystem = null;
    this.tavernDecorSystem = null;
    this.unlockPublisher = null;
    this.eventSystem = null;
    this.featureRegistry = null;
    this.canonicalContent = null;
    this.serviceConfiguration = null;
    this.mapLoadReport = null;
    this.mapRegistry = null;
    this.bootResult = null;
    this._startPromise = null;
    this._interactionsBound = false;
    this._destroyed = false;
    this._runtimeDiagnostics = [];
    this._saveQueued = false;
    this._lastSavedRevision = -1;

    this.projection = new BootStateProjection({
      onChange: (snapshot) => this.#publishProjection(snapshot),
    });
  }

  start() {
    if (!this._startPromise) this._startPromise = this.#start();
    return this._startPromise;
  }

  getBootState() {
    return this.projection.snapshot();
  }

  /**
   * 한 번이라도 14일을 이기면 시작 화면에 단계 선택이 나온다. 그 전에는 원래대로
   * 새 게임 버튼만(진행 중일 때) 보인다.
   */
  /** 시작 화면의 저장 슬롯 목록. 다른 슬롯을 고르면 그 슬롯으로 다시 연다. */
  /** Language lives in settings; switching reloads so every module-level label is rebuilt in the new language. */
  renderLanguagePicker() {
    const select = this.root.querySelector?.("#language-select");
    if (!select) return;
    select.textContent = "";
    for (const locale of SUPPORTED_LOCALES) {
      const option = this.root.createElement("option");
      option.value = locale;
      option.textContent = LOCALE_LABELS[locale];
      select.append(option);
    }
    select.value = currentLocale();
    select.onchange = () => {
      let storage = this.settingsStorage ?? null;
      if (!storage) {
        try { storage = globalThis.localStorage ?? null; } catch { storage = null; }
      }
      writeLocale(storage, select.value);
      const view = this.root.defaultView;
      if (!view?.location) return;
      const url = new URL(view.location.href);
      url.searchParams.delete("lang");
      url.searchParams.delete("newGame");
      url.searchParams.delete("qa");
      view.location.href = url.toString();
    };
  }

  renderSlotPicker() {
    const select = this.root.querySelector("#save-slot-select");
    if (!select || !this.settingsStorage) return;
    select.textContent = "";
    for (let slot = 1; slot <= SAVE_SLOT_COUNT; slot += 1) {
      const option = this.root.createElement("option");
      option.value = String(slot);
      option.textContent = describeSaveSlot(summarizeSaveSlot(this.settingsStorage, slot));
      select.append(option);
    }
    select.value = String(this.saveSlot ?? 1);
    select.onchange = () => {
      const win = this.root.defaultView;
      const url = new URL(win.location.href);
      url.searchParams.delete("newGame");
      url.searchParams.delete("challenge");
      url.searchParams.delete("qa");
      url.searchParams.set("slot", select.value);
      win.location.assign(url.href);
    };
    this.root.querySelector("#save-slot-picker")?.classList.remove("hidden");
  }

  /** 시작 화면: 누적 명성, 다음 해금, 시작 특전 고르기(열린 특전이 있을 때만). */
  renderLegacyPicker() {
    const picker = this.root.querySelector("#legacy-picker");
    const renownEl = this.root.querySelector("#legacy-renown");
    const select = this.root.querySelector("#legacy-perk-select");
    const label = this.root.querySelector("#legacy-perk-label");
    const note = this.root.querySelector("#legacy-perk-note");
    const progress = this.legacyProgress;
    if (!picker || !renownEl || !select || !progress) return;
    const showRenown = progress.runs > 0 || progress.renown > 0;
    picker.classList.toggle("hidden", !showRenown);
    if (!showRenown) return;
    const next = nextLegacyStep(progress.renown);
    renownEl.textContent = next
      ? t("명성 {0} · 다음 해금: {1} (명성 {2} 남음)", progress.renown, t(next.title), next.renown - progress.renown)
      : t("명성 {0} · 모든 해금을 열었어요", progress.renown);
    const perks = unlockedPerkIds(progress.renown);
    for (const element of [select, label, note]) element?.classList.toggle("hidden", perks.length === 0);
    if (perks.length === 0) return;
    select.textContent = "";
    for (const perkId of [null, ...perks]) {
      const option = this.root.createElement("option");
      option.value = perkId ?? "";
      const perk = perkId ? getPerk(perkId) : null;
      option.textContent = perk ? `${t(perk.displayName)} — ${t(perk.description)}` : t("특전 없음");
      select.append(option);
    }
    select.value = progress.selectedPerkId ?? "";
    const describe = () => {
      if (note) {
        note.textContent = this.store?.runtimePhase === RUNTIME_PHASE.TITLE
          ? t("이번 판에 적용돼요.")
          : t("다음 새 게임부터 적용돼요.");
      }
    };
    select.onchange = () => {
      this.legacyProgress = selectLegacyPerk(this.legacyProgress, select.value || null);
      writeLegacyProgress(this.settingsStorage, this.legacyProgress, this.legacyStorageKey);
      // 아직 시작하지 않은 새 판이면 다시 불러와서 고른 특전으로 판을 만든다(저장 전이라 잃는 것이 없다).
      if (this.store?.runtimePhase === RUNTIME_PHASE.TITLE) {
        const win = this.root.defaultView;
        const url = new URL(win.location.href);
        url.searchParams.delete("newGame");
        url.searchParams.delete("qa");
        win.location.assign(url.href);
        return;
      }
      describe();
    };
    describe();
  }

  renderChallengePicker(newGameButton = requireElement(this.root, "#btn-new-game")) {
    const picker = this.root.querySelector("#challenge-picker");
    const select = this.root.querySelector("#challenge-level-select");
    const rulesEl = this.root.querySelector("#challenge-level-rules");
    const progress = this.challengeProgress;
    const unlocked = progress ? unlockedChallengeLevel(progress) : 0;
    const showPicker = Boolean(picker && select && progress && progress.highestCleared >= 0);
    this.selectedChallengeLevel = () => (showPicker ? Number(select.value) : this.challengeLevel ?? 0);
    newGameButton.classList.toggle("hidden", this.store.runtimePhase === RUNTIME_PHASE.TITLE && !showPicker);
    newGameButton.textContent = showPicker ? t("선택한 단계로 새 게임") : t("새 게임");
    if (!picker) return;
    picker.classList.toggle("hidden", !showPicker);
    if (!showPicker) return;
    select.textContent = "";
    for (let level = 0; level <= unlocked; level += 1) {
      const option = this.root.createElement("option");
      option.value = String(level);
      const cleared = (progress.best[level]?.clears ?? 0) > 0;
      option.textContent = level === 0 ? t("기본{0}", cleared ? " ✓" : "") : t("{0}단계{1}", level, cleared ? " ✓" : "");
      select.append(option);
    }
    select.value = String(Math.min(unlocked, Math.max(progress.activeLevel, progress.highestCleared + 1)));
    const describe = () => {
      const rules = challengeRules(Number(select.value));
      rulesEl.textContent = rules.length === 0 ? t("규칙 추가 없음") : t("붙는 규칙: {0}", rules.map((rule) => t(rule)).join(" · "));
    };
    select.onchange = describe;
    describe();
  }

  async #start() {
    translateDocument(this.root);
    this.renderLanguagePicker();
    const stages = this.#createStages();
    const result = await executeBootPipeline({ stages, projection: this.projection });
    this.bootResult = result;

    if (!result.ok) {
      this.hub?.stop({ deactivate: true });
      if (this.shell && result.diagnostics.length > 0) {
        this.shell.errorScreen.show(result.diagnostics, { blockStart: true });
      }
      return result;
    }

    this.#bindPrototypeInteractions();
    const startButton = requireElement(this.root, "#btn-start");
    const newGameButton = requireElement(this.root, "#btn-new-game");
    startButton.textContent = this.store.runtimePhase === RUNTIME_PHASE.TERMINAL
      ? t("결과 보기")
      : this.store.runtimePhase === RUNTIME_PHASE.TITLE
        ? t("시작하기")
        : t("이어하기");
    this.renderChallengePicker(newGameButton);
    this.renderLegacyPicker();
    this.renderSlotPicker();
    this.shell.errorScreen.clear({ enableStart: true });
    this.root.documentElement.dataset.buildId = this.buildMetadataInput.buildId;
    this.root.documentElement.dataset.featureFlagsEnabled = String(
      FEATURE_IDS.filter((featureId) => this.featureRegistry.flags[featureId]).length,
    );
    this.root.documentElement.dataset.phaseBgm = String(this.featureRegistry.flags.phaseBgm);
    this.root.documentElement.dataset.extendedAudio = String(this.featureRegistry.flags.extendedAudio);
    const mapStage = result.projection.stages.find((stage) => stage.stageId === BOOT_STAGE.MAP);
    this.root.documentElement.dataset.mapStageStatus = mapStage?.status?.toLowerCase() ?? "unknown";
    this.root.documentElement.dataset.mapStageCode = mapStage?.code ?? "UNKNOWN";
    this.root.documentElement.dataset.mapRegisteredCount = String(
      this.mapLoadReport?.registryConformance.registeredCount ?? 0,
    );
    this.root.documentElement.dataset.mapQuarantinedCount = String(
      this.mapLoadReport?.quarantined.length ?? 0,
    );
    this.root.documentElement.dataset.activeMapValidity = this.mapLoadReport?.activeMapValidity.code ?? "NOT_RUN";
    const worldSnapshot = this.hub.getWorldSnapshot();
    this.root.documentElement.dataset.runtimeMapId = worldSnapshot.mapId;
    this.root.documentElement.dataset.playerCollision = `${worldSnapshot.player.collisionWidth}x${worldSnapshot.player.collisionHeight}`;
    this.root.documentElement.dataset.playerStartMilliPx = `${worldSnapshot.player.footMilliPx.x},${worldSnapshot.player.footMilliPx.y}`;
    return result;
  }

  #createStages() {
    const defaults = {
      [BOOT_STAGE.SHELL]: async () => {
        this.shell = createStartupShell(this.root);
        return bootStagePass(this.shell, { routes: ["start", "error", "credits"] }, "SHELL_READY");
      },
      [BOOT_STAGE.BUILD_FLAGS]: async () => {
        const metadata = validateBuildMetadata(this.buildMetadataInput);
        if (!metadata.ok) {
          const diagnostic = bootDiagnostic(
            BOOT_STAGE.BUILD_FLAGS,
            metadata.code,
            "BUILD_METADATA_ERROR",
            { issues: metadata.issues },
          );
          return bootStageFailure(metadata.code, [diagnostic]);
        }
        const flags = validateFeatureFlags(this.featureFlagsInput);
        if (!flags.ok) {
          const diagnostic = bootDiagnostic(
            BOOT_STAGE.BUILD_FLAGS,
            flags.code,
            "FEATURE_FLAG_SCHEMA_ERROR",
            { issues: flags.issues },
          );
          return bootStageFailure(flags.code, [diagnostic]);
        }
        this.featureRegistry = new FeatureRegistry({
          flags: flags.value,
          buildMetadata: metadata.value,
          gateArtifacts: this.gateArtifacts,
        });
        return bootStagePass({
          buildMetadata: metadata.value,
          featureFlags: flags.value,
          featureRegistry: this.featureRegistry,
        }, {
          buildId: metadata.value.buildId,
          requestedFeatureCount: FEATURE_IDS.filter((featureId) => flags.value[featureId]).length,
          defaultOffCount: FEATURE_IDS.filter((featureId) => !flags.value[featureId]).length,
        }, "BUILD_FLAGS_VALID");
      },
      [BOOT_STAGE.DATA]: async () => {
        const report = await this.dataLoader.loadAll(CANONICAL_CONTENT_SPECIFICATIONS);
        if (report.blocked) {
          return bootStageFailure("CANONICAL_DATA_BLOCKED", report.diagnostics, {
            accepted: report.accepted.length,
            rejected: report.rejected.length,
          });
        }
        this.canonicalContent = report;
        return stageResult({
          ok: true,
          value: report,
          status: BOOT_STAGE_STATUS.PASS,
          code: report.ok ? "CANONICAL_DATA_VALID" : "CANONICAL_DATA_VALID_WITH_QUARANTINE",
          diagnostics: report.diagnostics,
          details: {
            accepted: report.accepted.length,
            quarantined: report.quarantined.length,
          },
        });
      },
      [BOOT_STAGE.MAP]: async () => {
        let specifications = this.mapSpecifications;
        let activeMapId = BASE_MAP_ID;
        let manifestFilename = null;
        let manifestCode = "EXPLICIT_MAP_SPECIFICATIONS";
        if (specifications.length === 0) {
          const {
            MapManifestLoader,
          } = await import("../world/map-manifest.js");
          const manifestReport = await new MapManifestLoader().load();
          this.mapManifestReport = manifestReport;
          if (!manifestReport.ok) {
            return bootStageFailure(manifestReport.code, manifestReport.diagnostics, {
              manifestFilename: manifestReport.filename,
              specificationCount: 0,
            });
          }
          specifications = manifestReport.specifications;
          activeMapId = manifestReport.manifest.activeMapId;
          manifestFilename = manifestReport.filename;
          manifestCode = manifestReport.code;
        }
        const report = await this.mapLoader.load(specifications, {
          activeMapId,
          requireBase: true,
        });
        this.mapLoadReport = report;
        this.mapRegistry = report.registry;
        const outcome = mapLoadReportToBootOutcome(report);
        return stageResult({
          ok: outcome.ok,
          value: outcome.value,
          status: outcome.ok ? BOOT_STAGE_STATUS.PASS : BOOT_STAGE_STATUS.FAIL,
          code: outcome.code,
          diagnostics: outcome.diagnostics,
          details: {
            ...outcome.details,
            manifestFilename,
            manifestCode,
            specificationCount: specifications.length,
          },
        });
      },
      [BOOT_STAGE.ASSET]: async () => {
        const canvas = requireElement(this.root, "#game-canvas");
        const panelOverlay = requireElement(this.root, "#panel-overlay");
        const panelTitle = requireElement(this.root, "#panel-title");
        const panelBody = requireElement(this.root, "#panel-body");
        const panelCloseButton = requireElement(this.root, "#btn-panel-close");
        const assetBaseUrl = new URL("../../", import.meta.url);
        this.scene = new PixiSceneAdapter({ canvas, assetBaseUrl });
        const ready = await this.scene.loadSprite();
        this.hub = new PrototypeHubAdapter({
          scene: this.scene,
          panelOverlay,
          panelTitle,
          panelBody,
          panelCloseButton,
          mapDefinition: this.mapLoadReport.activeMap,
          inputTarget: this.root.defaultView,
          getApp: () => (this.commandBus ? this : null),
          onInteractionCommand: (command) => this.#queueWorldInteraction(command),
          externalFrameDriver: true,
        });
        return bootStagePass({ scene: this.scene, hub: this.hub }, {
          rendererPackage: "pixi.js",
          rendererVersion: "8.19.0",
          ready: ready.ready === true,
        }, "PROTOTYPE_ASSET_READY");
      },
      [BOOT_STAGE.SAVE]: async () => {
        const win = this.root.defaultView;
        const requestUrl = new URL(win.location.href);
        const newCampaignRequested = requestUrl.searchParams.get("newGame") === "1";
        const requestedChallenge = requestUrl.searchParams.get("challenge");
        const requestedSeed = parseSeedParam(requestUrl.searchParams.get("seed") ?? "");
        const requestedSlot = requestUrl.searchParams.get("slot");
        this.qaRouteRequested = requestUrl.searchParams.has("qa");
        if (requestedSlot !== null) {
          requestUrl.searchParams.delete("slot");
          win.history.replaceState(null, "", `${requestUrl.pathname}${requestUrl.search}${requestUrl.hash}`);
        }
        const consumeNewCampaignRequest = () => {
          if (!newCampaignRequested) return;
          requestUrl.searchParams.delete("newGame");
          requestUrl.searchParams.delete("challenge");
          requestUrl.searchParams.delete("seed");
          win.history.replaceState(null, "", `${requestUrl.pathname}${requestUrl.search}${requestUrl.hash}`);
        };
        let storage;
        try {
          storage = win.localStorage;
        } catch {
          storage = null;
        }
        if (!storage) {
          consumeNewCampaignRequest();
          return bootStagePass(
            Object.freeze({ checkpoint: null, recovery: "NEW_CAMPAIGN" }),
            { reason: "STORAGE_UNAVAILABLE" },
            "SAVE_STORAGE_UNAVAILABLE",
          );
        }
        // 저장 슬롯: URL로 고른 슬롯이 있으면 그걸 기억하고, 없으면 마지막에 쓴 슬롯.
        if (requestedSlot !== null) writeSelectedSlot(storage, requestedSlot);
        this.saveSlot = readSelectedSlot(storage);
        this.settingsStorage = storage;
        this.storageAdapter = new StorageAdapter({ storage, slot: this.saveSlot });
        this.hub?.inputRouter?.setKeyMap(buildKeyMap(readKeyBindings(storage)));
        // 도전 단계 기록은 세이브와 따로 남는다. 새 게임이면 요청한 단계(열린 데까지)로 판을 시작한다.
        this.challengeStorage = storage;
        this.challengeStorageKey = challengeStorageKey(this.saveSlot);
        this.challengeProgress = readChallengeProgress(storage, this.challengeStorageKey);
        if (newCampaignRequested) {
          this.challengeProgress = beginChallengeRun(this.challengeProgress, requestedChallenge ?? 0);
          writeChallengeProgress(storage, this.challengeProgress, this.challengeStorageKey);
        }
        // 명성 기록도 판을 넘어 남는다. ?seed=로 새 게임을 시작하면 그 판 번호에만 그 시드를 쓴다.
        this.legacyStorageKey = legacyStorageKey(this.saveSlot);
        this.legacyProgress = readLegacyProgress(storage, this.legacyStorageKey);
        if (newCampaignRequested && requestedSeed !== null) {
          this.legacyProgress = rememberSeedOverride(this.legacyProgress, {
            runId: this.challengeProgress.activeRunId,
            seed: requestedSeed,
          });
          writeLegacyProgress(storage, this.legacyProgress, this.legacyStorageKey);
        }
        if (newCampaignRequested) {
          const cleared = this.storageAdapter.clearCampaign();
          if (!cleared.ok) throw Object.assign(new Error(cleared.message), { code: cleared.code });
          consumeNewCampaignRequest();
          return bootStagePass(
            Object.freeze({ checkpoint: null, recovery: "NEW_CAMPAIGN" }),
            { clearedKeys: cleared.clearedKeys },
            "SAVE_NEW_CAMPAIGN_RESET",
          );
        }
        const current = await this.storageAdapter.readCurrent();
        if (current.ok) {
          return bootStagePass(
            Object.freeze({ checkpoint: current.payload, recovery: "CONTINUE" }),
            { checkpointPhase: current.payload.checkpointPhase },
            "SAVE_CHECKPOINT_FOUND",
          );
        }
        if (current.code === "STORAGE_ABSENT") {
          return bootStagePass(
            Object.freeze({ checkpoint: null, recovery: "NEW_CAMPAIGN" }),
            {},
            "SAVE_NO_CHECKPOINT",
          );
        }
        const recovered = await this.storageAdapter.recoverFromPrevious();
        if (recovered.ok) {
          return bootStagePass(
            Object.freeze({ checkpoint: recovered.payload, recovery: "RECOVERED_FROM_PREVIOUS" }),
            { currentCorruption: current.code },
            "SAVE_CURRENT_CORRUPT_RECOVERED",
          );
        }
        const diagnosis = await this.storageAdapter.diagnoseCorruption();
        return bootStagePass(
          Object.freeze({ checkpoint: null, recovery: "BOTH_CORRUPT" }),
          { diagnosis },
          "SAVE_BOTH_CORRUPT",
        );
      },
      [BOOT_STAGE.STORE]: async (context) => {
        const buildAndFlags = context[BOOT_STAGE.BUILD_FLAGS];
        const data = context[BOOT_STAGE.DATA];
        const maps = context[BOOT_STAGE.MAP];
        const [
          idModule,
          rngModule,
          marketModule,
          contractModule,
          facilityModule,
          reputationModule,
          unlocksModule,
          eventModule,
          settlementModule,
          runUpgradeModule,
          rogueliteModule,
          tavernDecorModule,
        ] = await Promise.all([
          import("../core/ids.js"),
          import("../core/rng.js"),
          import("../domain/market.js"),
          import("../domain/contract.js"),
          import("../domain/facility.js"),
          import("../domain/reputation.js"),
          import("../domain/unlocks.js"),
          import("../domain/events.js"),
          import("../domain/settlement.js"),
          import("../domain/run-upgrades.js"),
          import("../domain/roguelite.js"),
          import("../domain/tavern-decor.js"),
        ]);
        const canonicalDocuments = new Map(
          data.accepted.map((entry) => [entry.filename, entry.data]),
        );
        const canonicalIngredientDocument = canonicalDocuments.get("data/ingredients.json");
        const recipeDocument = canonicalDocuments.get("data/recipes.json");
        const facilityDocument = canonicalDocuments.get("data/upgrades.json");
        const eventDocument = canonicalDocuments.get("data/events.json");
        const canonicalBalanceDocument = canonicalDocuments.get("data/balance.json");
        const guestDocument = canonicalDocuments.get("data/guests.json");
        if (!canonicalIngredientDocument || !recipeDocument || !facilityDocument || !eventDocument ||
            !canonicalBalanceDocument || !guestDocument) {
          throw new Error("MarketSystem, ContractSystem, Recipe/MenuSystem, ReputationSystem, EventSystem, DayLoopController(DemandSystem) composition에 canonical ingredients/recipes/upgrades/events/balance/guests가 필요합니다.");
        }
        // 도전 단계는 원본 데이터가 아니라 이번 판에 쓰는 복사본에만 적용한다.
        this.challengeLevel = this.challengeProgress?.activeLevel ?? 0;
        // 시작 특전은 새 판에만 붙는다(이어하기는 저장된 상태를 그대로 쓴다).
        const runRecordTemplate = rogueliteRecordForNewRun({ seed: 0, legacy: this.legacyProgress });
        const savedCheckpoint = context[BOOT_STAGE.SAVE]?.checkpoint ?? null;
        const activePerkId = savedCheckpoint
          ? readRogueliteState(savedCheckpoint.extensions).perkId ?? null
          : runRecordTemplate.perkId;
        const balanceDocument = applyPerkToBalance(
          applyChallengeToBalance(canonicalBalanceDocument, this.challengeLevel),
          activePerkId,
        );
        this.startDebtG = balanceDocument.campaign.startDebtG;
        const ingredientDocument = Object.freeze({
          ...canonicalIngredientDocument,
          ingredients: applyChallengeToIngredients(canonicalIngredientDocument.ingredients, this.challengeLevel),
        });
        // Task 33 — ManagementUI가 이름/가격 표시용으로 조회한다(GameStore state가 아니라
        // 정적 catalog 참조라 여기서 한 번만 저장해둔다).
        this.ingredientCatalog = ingredientDocument.ingredients;
        this.recipeCatalog = recipeDocument.recipes;
        this.serviceConfiguration = balanceDocument.service;

        // 판마다 다른 시드: 슬롯의 첫 판과 QA 경로는 예전 고정 시드, 그다음부터는 판 번호로 정한다.
        const runId = this.challengeProgress?.activeRunId ?? 0;
        const masterSeed = deriveRunSeed({
          slot: this.saveSlot ?? 1,
          runCounter: runId,
          override: seedOverrideFor(this.legacyProgress, runId),
          qa: this.qaRouteRequested === true,
        });
        const day = 1;
        const generationId = 0;
        const campaignId = idModule.createCampaignId(masterSeed, 0);
        const marketGeneration = marketModule.generateDailyMarket({
          rngState: rngModule.createRngRegistryState(masterSeed),
          day,
          ingredients: ingredientDocument.ingredients,
          purchaseLimitQuantity: balanceDocument.market.defaultPurchaseLimitQuantity,
        });
        const marketGenerationCheckpoint = Object.freeze({
          market: marketGeneration.market,
          rng: marketGeneration.rngState,
        });
        const contractGeneration = contractModule.generateDailyContractOffers({
          rngState: marketGenerationCheckpoint.rng,
          day,
          ingredients: ingredientDocument.ingredients,
          configuration: balanceDocument.contract,
          fixedCostG: balanceDocument.economy.fixedCostG,
        });
        const contractGenerationCheckpoint = Object.freeze({
          rng: contractGeneration.rngState,
        });
        const eventGeneration = eventModule.generateDailyEvent({
          rngState: contractGenerationCheckpoint.rng,
          day,
          eventDefinitions: eventDocument.events,
        });
        const unlockCatalog = unlocksModule.createUnlockCatalog({
          recipes: recipeDocument.recipes,
          facilities: facilityDocument.facilities,
        });
        const progression = unlocksModule.createProgressionState({ unlockCatalog });
        const events = eventModule.createEventState({ activeEvent: eventGeneration.event });
        const facilities = facilityModule.createFacilityState({
          facilities: facilityDocument.facilities,
        });
        const recipes = createRecipeState({
          recipes: recipeDocument.recipes,
          ingredientIds: ingredientDocument.ingredients.map((ingredient) => ingredient.ingredientId),
        });
        const menu = createMenuState({ day, recipes });
        const saleSlots = createSaleSlotsState({ day });
        const freshState = {
          formatVersion: 1,
          revision: 0,
          runtimePhase: "TITLE",
          checkpointPhase: null,
          generationId,
          campaign: {
            campaignId,
            masterSeed,
            day,
            consecutiveArrearsCount: 0,
            canonicalDayResults: [],
            settlementOutcomeSealedForDay: null,
            terminalResult: null,
            ...reputationModule.createReputationCampaignFields(
              balanceDocument.campaign.startReputation,
            ),
          },
          progression,
          events,
          facilities,
          economy: createEconomyState({
            cashG: balanceDocument.campaign.startCashG,
            debtG: balanceDocument.campaign.startDebtG,
          }),
          inventory: createInventoryState(),
          inventoryAccounting: createInventoryAccountingState(),
          recipes,
          menu,
          saleSlots,
          sales: createSalesState({ day }),
          service: createServiceTimerState({
            durationMs: balanceDocument.service.durationMs,
            cleanupOvertimeMs: balanceDocument.service.cleanupOvertimeMs,
          }),
          market: marketGeneration.market,
          contracts: contractGeneration.contracts,
          rng: eventGeneration.rngState,
          idCounters: idModule.createIdServiceState({
            campaignId,
            day,
            generationId,
          }),
          featureFlags: buildAndFlags.featureFlags,
          extensions: { roguelite: { ...runRecordTemplate, seed: masterSeed } },
          boot: {
            buildId: buildAndFlags.buildMetadata.buildId,
            contentVersion: buildAndFlags.buildMetadata.contentVersion,
            canonicalFiles: data.accepted.map((entry) => entry.filename),
            maps: maps?.registryConformance ? {
              activeMapId: maps.activeMapId,
              registeredMapIds: maps.registryConformance.mapIds,
              quarantinedCount: maps.quarantined.length,
              activeValidityCode: maps.activeMapValidity.code,
            } : null,
          },
        };
        const checkpoint = context[BOOT_STAGE.SAVE]?.checkpoint ?? null;
        let initialState = freshState;
        if (checkpoint) {
          const { saleSlots: _embeddedSaleSlots, ...restoredMenu } = checkpoint.menu;
          const restoreRequiresPlanningRepair = checkpoint.checkpointPhase === "PLANNING_READY" &&
            (restoredMenu.day !== checkpoint.campaign.day || restoredMenu.locked || restoredMenu.cleanupComplete ||
              checkpoint.saleSlots.day !== checkpoint.campaign.day);
          initialState = {
            ...freshState,
            formatVersion: checkpoint.formatVersion,
            runtimePhase: checkpoint.checkpointPhase === "TERMINAL" ? "TERMINAL" : "PLANNING",
            checkpointPhase: checkpoint.checkpointPhase,
            generationId: checkpoint.idCounters.generationId,
            campaign: checkpoint.campaign,
            recipes: checkpoint.recipes,
            // Builds before the Day 2 fix persisted Day 1's locked menu at a new planning
            // checkpoint. Repair only that impossible planning state while restoring the save.
            menu: restoreRequiresPlanningRepair
              ? createMenuState({ day: checkpoint.campaign.day, recipes: checkpoint.recipes })
              : restoredMenu,
            saleSlots: restoreRequiresPlanningRepair
              ? createSaleSlotsState({ day: checkpoint.campaign.day })
              : checkpoint.saleSlots,
            facilities: checkpoint.facilities,
            progression: checkpoint.progression,
            events: checkpoint.events,
            market: checkpoint.market,
            contracts: checkpoint.contracts,
            economy: checkpoint.economy,
            inventory: checkpoint.inventory,
            inventoryAccounting: checkpoint.inventoryAccounting,
            sales: checkpoint.sales,
            rng: checkpoint.rng,
            idCounters: checkpoint.idCounters,
            extensions: checkpoint.extensions,
            service: createServiceTimerState({
              durationMs: balanceDocument.service.durationMs,
              cleanupOvertimeMs: balanceDocument.service.cleanupOvertimeMs,
            }),
          };
        }
        this.store = new GameStore(initialState);
        this.commandBus = new CommandBus({
          store: this.store,
          commandGuards: [this.featureRegistry.createCommandGuard()],
          onDiagnostic: (diagnostic) => this._runtimeDiagnostics.push(diagnostic),
        });
        this.cashTransactionAPI = registerCashTransactionAPI(this.commandBus);
        this.inventoryAccountingAPI = registerInventoryAccounting(this.commandBus);
        this.marketSystem = marketModule.registerMarketSystem(this.commandBus);
        this.facilitySystem = facilityModule.registerFacilitySystem(this.commandBus, {
          basePatienceMs: balanceDocument.service.basePatienceMs,
          minimumPatienceMs: balanceDocument.service.minimumPatienceMs,
          maximumPatienceMs: balanceDocument.service.maximumPatienceMs,
        });
        this.contractSystem = contractModule.registerContractSystem(this.commandBus);
        this.recipeSystem = new RecipeSystem();
        this.menuSystem = registerMenuSystem(this.commandBus);
        this.dayLoopController = registerDayLoopController(this.commandBus, {
          guestArchetypes: guestDocument.guestArchetypes,
        });
        this.guestCatalog = guestDocument.guestArchetypes;
        this.directServiceSystem = registerDirectServiceSystem(this.commandBus, {
          // 도전 단계 판매 규칙(길드 몫, 까다로운 손님). 0단계는 규칙 없음.
          challengeSale: balanceDocument.challengeSale,
          wrongServePenaltyMs: balanceDocument.service.wrongServePenaltyMs,
          reactionDurationMs: balanceDocument.service.reactionFrameMs *
            balanceDocument.service.reactionFrameCount,
        });
        this.orderSystem = registerOrderSystem(this.commandBus);
        this.reputationSystem = reputationModule.registerReputationSystem(this.commandBus);
        this.runUpgradeSystem = runUpgradeModule.registerRunUpgradeSystem(this.commandBus);
        this.rogueliteSystem = rogueliteModule.registerRogueliteSystem(this.commandBus);
        this.tavernDecorSystem = tavernDecorModule.registerTavernDecorSystem(this.commandBus);
        this.unlockPublisher = unlocksModule.registerUnlockPublisher(this.commandBus);
        this.eventSystem = eventModule.registerEventSystem(this.commandBus, eventDocument.events);
        this.settlementSystem = settlementModule.registerSettlementSystem(this.commandBus);
        this.serviceCleanupSystem = registerServiceCleanupSystem(this.commandBus);
        this.campaignOutcomeSystem = registerCampaignOutcomeSystem(this.commandBus);
        this.dayInitializationSystem = registerDayInitializationSystem(this.commandBus, {
          ingredients: ingredientDocument.ingredients,
          eventDefinitions: eventDocument.events,
          balance: balanceDocument,
        });
        this.campaignManager = new CampaignManager({
          store: this.store,
          commandBus: this.commandBus,
          campaignOutcomeSystem: this.campaignOutcomeSystem,
          dayInitializationSystem: this.dayInitializationSystem,
          contractSystem: this.contractSystem,
          dayLoopController: this.dayLoopController,
          unlockPublisher: this.unlockPublisher,
          guestBookSystem: registerGuestBookSystem(this.commandBus),
        });
        this.guestFlowSystem = registerGuestFlowSystem(this.commandBus, {
          seatPoints: this.mapLoadReport.activeMap.navigation.seatPoints,
          spawnPoint: this.mapLoadReport.activeMap.navigation.spawnPoint,
          guestPassabilityGrid: createGuestPassabilityGrid(this.mapLoadReport.activeMap),
        });
        this.guestOutcomeSystem = registerGuestOutcomeSystem(this.commandBus, {
          seatPoints: this.mapLoadReport.activeMap.navigation.seatPoints,
          exitPoint: this.mapLoadReport.activeMap.navigation.exitPoint,
          guestPassabilityGrid: createGuestPassabilityGrid(this.mapLoadReport.activeMap),
        });
        this.guestMotionTracker = new GuestMotionTracker({
          seatPoints: this.mapLoadReport.activeMap.navigation.seatPoints,
          spawnPoint: this.mapLoadReport.activeMap.navigation.spawnPoint,
          exitPoint: this.mapLoadReport.activeMap.navigation.exitPoint,
          guestPassabilityGrid: createGuestPassabilityGrid(this.mapLoadReport.activeMap),
        });
        this.commandBus.subscribeEvent("guest-flow.moving-to-seat", (event) => {
          this.guestMotionTracker.recordMovingToSeat({
            guestId: event.payload.guestId,
            seatId: event.payload.seatId,
            startedAtMs: event.simulationTimeMs,
            travelTimeMs: event.payload.travelTimeMs,
          });
        });
        this.commandBus.subscribeEvent("guest-flow.seated", (event) => {
          this.guestMotionTracker.clear(event.payload.guestId);
        });
        this.commandBus.subscribeEvent("guest-flow.moving-to-exit", (event) => {
          const guest = this.store.getSnapshot().service.guests.find((g) => g.guestId === event.payload.guestId);
          this.guestMotionTracker.recordMovingToExit({
            guestId: event.payload.guestId,
            seatId: guest?.seatId ?? null,
            startedAtMs: event.simulationTimeMs,
            travelTimeMs: event.payload.travelTimeMs,
          });
        });
        this.commandBus.subscribeEvent("guest-flow.exited", (event) => {
          this.guestMotionTracker.clear(event.payload.guestId);
        });
        this.commandBus.subscribeEvent("guest-flow.exit-path-fault", (event) => {
          this.guestMotionTracker.clear(event.payload.guestId);
        });
        this.vfxSystem = new VfxSystem(VFX_SHEET_CONFIG);
        const seatWorldPointForGuest = (guestId) => {
          const guest = this.store.getSnapshot().service.guests.find((g) => g.guestId === guestId);
          const seat = guest
            ? this.mapLoadReport.activeMap.navigation.seatPoints.find((point) => point.seatId === guest.seatId)
            : null;
          return seat ? navigationPointToWorld(seat) : navigationPointToWorld(this.mapLoadReport.activeMap.navigation.spawnPoint);
        };
        this.payoutFx?.destroy();
        this.payoutFx = new PayoutFx({ root: this.root });
        this.commandBus.subscribeEvent("direct-service.sale-committed", (event) => {
          const guest = this.store.getSnapshot().service.guests.find((g) => g.guestId === event.payload.guestId);
          const seat = this.mapLoadReport.activeMap.navigation.seatPoints.find((point) => point.seatId === guest?.seatId);
          this.presentSale(event.payload, event.simulationTimeMs, seatWorldPointForGuest(event.payload.guestId), seat?.facing ?? null);
        });
        this.commandBus.subscribeEvent("*", () => this.#queueCheckpointSave());
        const stoveWorldPoint = () => {
          const stoveZone = this.mapLoadReport.activeMap.zones.find((zone) => zone.semantic === "stove");
          return stoveZone
            ? { x: stoveZone.rect.x + stoveZone.rect.width / 2, y: stoveZone.rect.y + stoveZone.rect.height / 2 }
            : { x: 0, y: 0 };
        };
        // 화로 위에 판정 한 마디(완벽/좋아요/탔어요). 표시 전용이다.
        const COOK_JUDGMENT_POPUP = {
          SUCCESS: { text: t("완벽!"), color: 0x9be36a },
          NORMAL: { text: t("좋아요"), color: 0xffd45a },
          FAILURE: { text: t("탔어요…"), color: 0xff7a6a },
        };
        const spawnCookJudgment = (event) => {
          const popup = COOK_JUDGMENT_POPUP[event.payload?.judgment];
          if (!popup) return;
          const world = stoveWorldPoint();
          this.vfxSystem.spawnText({
            text: popup.text, color: popup.color, size: 13,
            x: world.x, y: world.y - 30, atMs: event.simulationTimeMs, durationMs: 900,
          });
        };
        this.commandBus.subscribeEvent("direct-service.cook-completed", (event) => {
          const world = stoveWorldPoint();
          this.vfxSystem.spawn({ vfxId: "vfx.cooking_success", x: world.x, y: world.y, atMs: event.simulationTimeMs });
          spawnCookJudgment(event);
        });
        this.commandBus.subscribeEvent("direct-service.cook-failed", (event) => {
          const world = stoveWorldPoint();
          this.vfxSystem.spawn({ vfxId: "vfx.cooking_waste", x: world.x, y: world.y, atMs: event.simulationTimeMs });
          spawnCookJudgment(event);
        });
        this.commandBus.subscribeEvent("direct-service.dish-wasted", (event) => {
          const world = stoveWorldPoint();
          this.vfxSystem.spawn({ vfxId: "vfx.cooking_waste", x: world.x, y: world.y, atMs: event.simulationTimeMs });
        });
        this.commandBus.subscribeEvent("order.stockout", (event) => {
          this.presentOrderFailure({ guestId: event.payload.guestId }, event.simulationTimeMs, seatWorldPointForGuest(event.payload.guestId));
        });
        this.commandBus.subscribeEvent("order.timed-out", (event) => {
          this.presentOrderFailure(event.payload, event.simulationTimeMs, seatWorldPointForGuest(event.payload.guestId));
        });
        const win = this.root.defaultView;
        const AudioContextCtor = win?.AudioContext ?? win?.webkitAudioContext ?? null;
        // 샌드박스 iframe(웹 미리보기 등)에서는 localStorage를 읽기만 해도 SecurityError가 난다.
        let audioStorage = null;
        try {
          audioStorage = win?.localStorage ?? null;
        } catch {
          audioStorage = null;
        }
        this.audioSystem = new AudioSystem({
          audioContextFactory: AudioContextCtor ? () => new AudioContextCtor() : null,
          fetchImpl: win?.fetch ? win.fetch.bind(win) : null,
          storage: audioStorage,
        });
        this.audioSystem.resumeOnFirstGesture(win);
        // 효과음을 먼저, 그다음 타이틀 곡, 나머지 곡은 뒤에서 천천히 불러온다.
        const musicIds = new Set(Object.values(MUSIC_TRACK));
        const loadSfx = Object.entries(AUDIO_ASSET_PATHS)
          .filter(([id]) => id.startsWith("sfx."))
          .map(([id, url]) => this.audioSystem.registerCue(id, url));
        const loadStingers = Object.entries(AUDIO_ASSET_PATHS)
          .filter(([id]) => id.startsWith("stinger."))
          .map(([id, url]) => this.audioSystem.registerCue(id, url));
        const loadMusic = (id) => this.audioSystem.registerMusic(id, AUDIO_ASSET_PATHS[id], {
          loopEndSec: MUSIC_LOOP_END_SEC[id] ?? null,
        });
        Promise.all([...loadSfx, loadMusic(MUSIC_TRACK.TITLE)])
          .then(() => Promise.all([...loadStingers, ...[...musicIds].filter((id) => id !== MUSIC_TRACK.TITLE).map(loadMusic)]))
          .catch(() => undefined);
        const audioEventTypes = new Set([...Object.keys(MUST_CUE_EVENT_BINDINGS), ...Object.keys(EXTENDED_CUE_EVENT_BINDINGS)]);
        for (const eventType of audioEventTypes) {
          this.commandBus.subscribeEvent(eventType, (event) => {
            this.audioSystem.handleDomainEvent(event);
          });
        }
        this.audioDirector = new AudioDirector({
          audioSystem: this.audioSystem,
          readState: () => ({
            onStartScreen: !(this.root.querySelector("#screen-start")?.classList.contains("hidden") ?? true),
            runtimePhase: this.store.runtimePhase,
            rush: this.root.querySelector("#hud-phase")?.dataset.rush === "true",
          }),
          setIntervalImpl: win?.setInterval?.bind(win),
          clearIntervalImpl: win?.clearInterval?.bind(win),
        });
        this.audioDirector.start();
        this.uninstallUiSounds = installUiSounds({ root: this.root, audioSystem: this.audioSystem });
        this.scheduler = new Scheduler();
        this.simulationLoop = new SimulationLoop({
          store: this.store,
          commandBus: this.commandBus,
          scheduler: this.scheduler,
          directServiceSystem: this.directServiceSystem,
          menuSystem: this.menuSystem,
          serviceCleanupSystem: this.serviceCleanupSystem,
          dayLoopController: this.dayLoopController,
          guestFlowSystem: this.guestFlowSystem,
          guestOutcomeSystem: this.guestOutcomeSystem,
          orderSystem: this.orderSystem,
          autoOrderOnSeat: true,
          requestAnimationFrame: this.root.defaultView.requestAnimationFrame.bind(this.root.defaultView),
          cancelAnimationFrame: this.root.defaultView.cancelAnimationFrame.bind(this.root.defaultView),
          visibilityTarget: this.root,
          onPresentationFrame: (elapsedMs) => {
            if (this.hub?.running) this.hub.step(elapsedMs);
            this.#syncServiceFlowSpeed();
          },
        });
        this.commandBus.subscribeEvent("order.stockout", (event) => {
          this.simulationLoop.timerSystem.armGuestReaction({ guestId: event.payload.guestId });
        });
        this.commandBus.subscribeEvent("order.created", (event) => {
          this.simulationLoop.timerSystem.armOrderTimeout({
            orderId: event.payload.orderId,
            createdAtMs: event.payload.createdAtMs,
            patienceRemainingMs: event.payload.patienceRemainingMs,
          });
        });
        this.commandBus.subscribeEvent("order.timed-out", (event) => {
          this.simulationLoop.timerSystem.disarmOrderTimeout(event.payload.orderId, "ORDER_TIMED_OUT");
          this.simulationLoop.timerSystem.armGuestReaction({ guestId: event.payload.guestId });
        });
        this.commandBus.subscribeEvent("direct-service.sale-committed", (event) => {
          this.simulationLoop.timerSystem.disarmOrderTimeout(event.payload.orderId, "ORDER_SOLD");
          this.simulationLoop.timerSystem.armGuestReaction({
            guestId: event.payload.guestId,
            dwellMs: guestMealDwellMs(event.payload.guestId),
          });
        });
        this.commandBus.subscribeEvent("direct-service.wrong-served", (event) => {
          const order = this.store.getSnapshot().service.orders.find(
            (candidate) => candidate.orderId === event.payload.targetOrderId,
          );
          if (order) {
            this.simulationLoop.timerSystem.armOrderTimeout({
              orderId: order.orderId,
              createdAtMs: order.createdAtMs,
              patienceRemainingMs: order.patienceRemainingMs,
            });
          }
        });
        this.commandBus.subscribeEvent("direct-service.wrong-serve-timeout", (event) => {
          const order = this.store.getSnapshot().service.orders.find(
            (candidate) => candidate.orderId === event.payload.targetOrderId,
          );
          this.simulationLoop.timerSystem.disarmOrderTimeout(event.payload.targetOrderId, "WRONG_SERVE_TIMEOUT");
          if (order) this.simulationLoop.timerSystem.armGuestReaction({ guestId: order.guestId });
        });
        this.commandBus.subscribeEvent("day-loop.service-started", (event) => {
          this.simulationLoop.timerSystem.armServiceTimer({
            serviceToken: event.payload.transitionToken,
            durationMs: event.payload.durationMs,
          });
          this.simulationLoop.timerSystem.armGuestArrivals({
            plans: this.store.getSnapshot().service.plans,
          });
        });
        this.commandBus.subscribeEvent("day-loop.service-results-closed", (event) => {
          const transitionToken = event.payload.transitionToken;
          this.simulationLoop.timerSystem.disarmServiceTimer(transitionToken);
          this.simulationLoop.timerSystem.disarmGuestArrivals({
            plans: this.store.getSnapshot().service.plans,
          });
          this.simulationLoop.timerSystem.disarmGuestOutcomes({
            guests: this.store.getSnapshot().service.guests,
          });
          this.simulationLoop.timerSystem.armCleanupCap({ serviceToken: transitionToken });
          // CommandBus는 post-commit event 전달 중 재진입 dispatch를 거절하므로(REENTRANT_
          // DISPATCH_FORBIDDEN), 실제 cleanup dispatch는 이 handler 바깥, 다음 macrotask로
          // 미룬다. handler 자신은 아무것도 await하지 않고 즉시 반환해야 한다.
          this.root.defaultView.setTimeout(() => {
            this.simulationLoop.timerSystem.runCleanupToCompletion({ transitionToken })
              .catch((error) => this._runtimeDiagnostics.push(diagnosticFromError(error, {
                severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
                subsystem: "app.simulation-loop",
                code: "CLEANUP_ORCHESTRATION_FAILED",
                errorType: "ServiceCleanupError",
              })));
          }, 0);
        });
        this.commandBus.subscribeEvent("day-loop.settlement-transition-issued", () => {
          // Settlement phase is entered after service cleanup. Dispatch on the next task so the
          // command bus is no longer delivering the day-loop transition event.
          this.root.defaultView.setTimeout(() => {
            createRuntimeComposition(this).settleDay()
              .then((result) => {
                if (result.ok) return;
                this._runtimeDiagnostics.push(createDiagnostic({
                  diagnosticId: `settlement:seal-failed:${this.store.revision}`,
                  severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
                  subsystem: "app.settlement",
                  code: result.code ?? "SETTLEMENT_SEAL_FAILED",
                  errorType: "SettlementError",
                  details: result,
                }));
              })
              .catch((error) => this._runtimeDiagnostics.push(diagnosticFromError(error, {
                severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
                subsystem: "app.settlement",
                code: "SETTLEMENT_SEAL_THREW",
                errorType: "SettlementError",
              })));
          }, 0);
        });
        this.commandBus.subscribeEvent("settlement.day-sealed", () => {
          // 같은 reentrant-dispatch 제약(REENTRANT_DISPATCH_FORBIDDEN) 때문에 다음
          // macrotask로 미룬다 — Task 26의 cleanup 자동화와 동일한 이유다.
          this.root.defaultView.setTimeout(() => {
            this.campaignManager.advanceAfterSettlement()
              .then((outcome) => {
                if (outcome.ok) this.#announceUnlocks(outcome.publishedUnlocks);
                // 결산 창을 이미 닫았다면 여기서 업그레이드 카드를 띄운다(열려 있으면 닫을 때 뜬다).
                if (outcome.ok && !outcome.terminal) this.offerNextDayOverlays?.();
                if (outcome.ok && outcome.terminal) {
                  if (this.settlementOverlay?.isOpen) {
                    requireElement(this.root, "#btn-settlement-close").textContent = t("최종 결과 보기");
                  } else {
                    this.showCampaignResult?.();
                  }
                }
                if (!outcome.ok) {
                  this._runtimeDiagnostics.push(createDiagnostic({
                    diagnosticId: `campaign-manager:advance-failed:${this.store.revision}`,
                    severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
                    subsystem: "app.campaign-manager",
                    code: "CAMPAIGN_ADVANCE_FAILED",
                    errorType: "CampaignAdvanceError",
                    details: outcome,
                  }));
                }
              })
              .catch((error) => this._runtimeDiagnostics.push(diagnosticFromError(error, {
                severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
                subsystem: "app.campaign-manager",
                code: "CAMPAIGN_ADVANCE_THREW",
                errorType: "CampaignAdvanceError",
              })));
          }, 0);
        });
        this.simulationLoop.start();
        return bootStagePass({
          store: this.store,
          commandBus: this.commandBus,
          cashTransactionAPI: this.cashTransactionAPI,
          inventoryAccountingAPI: this.inventoryAccountingAPI,
          marketSystem: this.marketSystem,
          facilitySystem: this.facilitySystem,
          contractSystem: this.contractSystem,
          recipeSystem: this.recipeSystem,
          menuSystem: this.menuSystem,
          dayLoopController: this.dayLoopController,
          directServiceSystem: this.directServiceSystem,
          orderSystem: this.orderSystem,
          serviceCleanupSystem: this.serviceCleanupSystem,
          campaignOutcomeSystem: this.campaignOutcomeSystem,
          dayInitializationSystem: this.dayInitializationSystem,
          campaignManager: this.campaignManager,
          guestFlowSystem: this.guestFlowSystem,
          guestOutcomeSystem: this.guestOutcomeSystem,
          scheduler: this.scheduler,
          simulationLoop: this.simulationLoop,
          reputationSystem: this.reputationSystem,
          unlockPublisher: this.unlockPublisher,
          eventSystem: this.eventSystem,
          settlementSystem: this.settlementSystem,
        }, {
          revision: this.store.revision,
          runtimePhase: this.store.runtimePhase,
          marketOfferCount: marketGeneration.market.offers.length,
          marketDrawsConsumed: marketGeneration.drawsConsumed,
          facilityDefinitionCount: facilities.definitions.length,
          purchasedFacilityCount: facilities.purchasedFacilityIds.length,
          contractOfferCount: contractGeneration.contracts.offers.length,
          contractOfferDrawsConsumed: contractGeneration.drawsConsumed,
          unlockedRecipeCount: recipes.unlockedRecipeIds.length,
          menuDraftEntryCount: menu.draftEntries.length,
          serviceLifecycle: this.store.getSnapshot().service.lifecycle,
          serviceDurationMs: this.store.getSnapshot().service.durationMs,
          unlockThresholdCount: progression.unlockCatalog.length,
          activeEventCount: events.activeEvent === null ? 0 : 1,
          eventDrawsConsumed: eventGeneration.drawsConsumed,
          optionalNamespaceCount: Object.keys(this.store.getSnapshot().extensions).length,
        }, "STORE_READY");
      },
    };

    return Object.fromEntries(BOOT_STAGE_ORDER.map((stageId) => [
      stageId,
      this.stageOverrides[stageId]
        ? (context) => this.stageOverrides[stageId](Object.freeze({ app: this, context }))
        : defaults[stageId],
    ]));
  }

  #bindPrototypeInteractions() {
    if (this._interactionsBound) return;
    const startButton = requireElement(this.root, "#btn-start");
    const newGameButton = requireElement(this.root, "#btn-new-game");
    const canvas = requireElement(this.root, "#game-canvas");
    const panelCloseButton = requireElement(this.root, "#btn-panel-close");
    const pauseButton = requireElement(this.root, "#btn-pause");
    const settingsButton = requireElement(this.root, "#btn-settings");
    const routeMapButton = this.root.querySelector("#btn-route-map");

    let storage = null;
    try {
      storage = this.root.defaultView?.localStorage ?? null;
    } catch {
      storage = null;
    }
    // 첫날 안내 힌트(월드 화살표, 창을 처음 열 때 한 줄). 기록은 설정 저장소에만 남는다.
    this.onboardingHints = new OnboardingHints({ storage });
    this.detachFirstTimeTips = attachFirstTimeTips(this.root, this.onboardingHints);
    const hintsSkipButton = this.root.querySelector("#btn-hints-skip");
    const hintsToggle = this.root.querySelector("#hints-enabled");
    const syncHintControls = () => {
      hintsSkipButton?.classList.toggle("hidden", !this.onboardingHints.hasPendingWorldHints);
      if (hintsToggle) hintsToggle.checked = this.onboardingHints.enabled;
    };
    this.detachHintControls = this.onboardingHints.onChange(syncHintControls);
    syncHintControls();
    this.handleHintsSkip = () => {
      this.onboardingHints.skipAll();
      canvas.focus({ preventScroll: true });
    };
    this.handleHintsToggle = () => this.onboardingHints.setEnabled(Boolean(hintsToggle?.checked));
    hintsSkipButton?.addEventListener("click", this.handleHintsSkip);
    hintsToggle?.addEventListener("change", this.handleHintsToggle);
    this.onboardingGuide = new OnboardingGuide({
      root: this.root,
      overlay: requireElement(this.root, "#onboarding-overlay"),
      list: requireElement(this.root, "#onboarding-list"),
      closeButton: requireElement(this.root, "#btn-onboarding-close"),
      storage,
      skipHintsButton: this.root.querySelector("#btn-onboarding-skip-hints"),
      onSkipHints: () => this.onboardingHints.skipAll(),
    });
    this.settlementOverlay = new SettlementOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#settlement-overlay"),
      body: requireElement(this.root, "#settlement-body"),
      closeButton: requireElement(this.root, "#btn-settlement-close"),
      playSound: (name) => this.playPresentationCue(name),
      onClose: () => {
        canvas.focus({ preventScroll: true });
        // 마지막 결산 창을 닫으면 최종 결과를 보여 준다.
        if (this.showCampaignResult()) return;
        // 아니면 모험가 의뢰 결과, 그다음 3택1 업그레이드 카드를 띄운다.
        this.offerNextDayOverlays?.();
      },
    });
    this.upgradeCardOverlay = new UpgradeCardOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#upgrade-overlay"),
      cards: requireElement(this.root, "#upgrade-cards"),
      status: requireElement(this.root, "#upgrade-status"),
      onPick: (cardId) => createRuntimeComposition(this).pickRunUpgrade({ cardId }),
      title: this.root.querySelector("#upgrade-title"),
      subtitle: this.root.querySelector("#upgrade-subtitle"),
      onClose: () => {
        canvas.focus({ preventScroll: true });
        // 카드 다음은 오늘의 갈림길 사건.
        this.offerIncidentIfPending?.();
      },
    });
    this.incidentOverlay = new IncidentOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#incident-overlay"),
      title: requireElement(this.root, "#incident-title"),
      description: requireElement(this.root, "#incident-description"),
      options: requireElement(this.root, "#incident-options"),
      status: requireElement(this.root, "#incident-status"),
      art: this.root.querySelector("#incident-art"),
      onPick: ({ incidentId, optionId }) => createRuntimeComposition(this).pickIncident({ incidentId, optionId }),
      onClose: () => {
        canvas.focus({ preventScroll: true });
        this.hub?.render?.();
      },
    });
    // 판의 길: 준비를 시작할 때 오늘 갈 칸을 고르고(고르기), HUD 지도 버튼으로 언제든 본다(보기).
    this.routeMapOverlay = new RouteMapOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#route-map-overlay"),
      board: requireElement(this.root, "#route-map-board"),
      title: requireElement(this.root, "#route-map-title"),
      subtitle: requireElement(this.root, "#route-map-subtitle"),
      detail: requireElement(this.root, "#route-map-detail"),
      legend: requireElement(this.root, "#route-map-legend"),
      status: requireElement(this.root, "#route-map-status"),
      closeButton: requireElement(this.root, "#btn-route-map-close"),
      onPick: ({ nodeId }) => createRuntimeComposition(this).pickRoute({ nodeId }),
      onClose: ({ mode }) => {
        canvas.focus({ preventScroll: true });
        if (this.routeMapPausedService) {
          this.routeMapPausedService = false;
          this.simulationLoop?.resume?.();
        }
        this.hub?.render?.();
        // 칸을 고른 뒤에는 오늘의 카드(보물 상자 날·엘리트 다음 날은 유물), 그다음 소문 칸의 사건.
        if (mode === "pick") this.offerRunUpgradeIfPending?.();
      },
    });
    this.contractRevealOverlay = new ContractRevealOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#contract-reveal-overlay"),
      title: requireElement(this.root, "#contract-reveal-title"),
      status: requireElement(this.root, "#contract-reveal-status"),
      list: requireElement(this.root, "#contract-reveal-list"),
      confirmButton: requireElement(this.root, "#btn-contract-reveal-confirm"),
      onClose: ({ delivered = [] } = {}) => {
        canvas.focus({ preventScroll: true });
        // 받은 재료가 보관고로 날아가 닿으면 다음 창(오늘의 카드)을 띄운다. 연출이 없으면 바로.
        const landInMs = this.#flyContractDelivery(delivered);
        if (landInMs > 0) this.root.defaultView.setTimeout(() => this.offerRunUpgradeIfPending?.(), landInMs);
        else this.offerRunUpgradeIfPending?.();
      },
    });
    const REVEAL_SEEN_KEY = "dungeon-restaurant:contract-reveals-seen";
    const readSeenReveals = () => {
      try {
        const parsed = JSON.parse(storage?.getItem(REVEAL_SEEN_KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };
    // 오늘 아침 결과가 나온 모험가 의뢰 중 아직 보여 주지 않은 것. 새로고침해도 두 번 뜨지 않게 본 것을 기억한다.
    this.pendingContractReveals = () => {
      const snapshot = this.store.getSnapshot();
      const seen = new Set(readSeenReveals());
      const campaignId = snapshot.campaign?.campaignId ?? "campaign";
      return (snapshot.contracts?.contracts ?? [])
        .filter((contract) => contract.resolution && contract.resolution.resolvedDay === snapshot.campaign.day)
        .filter((contract) => !seen.has(`${campaignId}:${contract.resolution.resolutionId}`))
        .map((contract) => ({
          key: `${campaignId}:${contract.resolution.resolutionId}`,
          outcome: contract.resolution.outcome,
          riskLabel: CONTRACT_RISK_LABEL[contract.risk] ?? contract.risk,
          prepaidLostG: contract.prepaidG,
          lines: contract.resolution.lineResults.map((line) => {
            const grade = qualityGradeInfo(line.quality);
            return {
              name: t(this.ingredientCatalog?.find((entry) => entry.ingredientId === line.ingredientId)?.displayName ?? line.ingredientId),
              iconPath: INGREDIENT_ICON_PATH[line.ingredientId] ?? "",
              quantity: line.quantity,
              quality: line.quality,
              gradeLabel: t(grade.label),
              gradeColor: grade.color,
            };
          }),
        }));
    };
    this.offerNextDayOverlays = () => {
      if (this.contractRevealOverlay.isOpen || this.upgradeCardOverlay.isOpen || this.settlementOverlay?.isOpen ||
          this.incidentOverlay?.isOpen || this.routeMapOverlay?.isOpen) return false;
      if (this.store.runtimePhase !== RUNTIME_PHASE.PLANNING) return false;
      const reveals = this.pendingContractReveals();
      if (reveals.length > 0) {
        const seen = readSeenReveals();
        try {
          storage?.setItem(REVEAL_SEEN_KEY, JSON.stringify([...seen, ...reveals.map((reveal) => reveal.key)].slice(-50)));
        } catch {
          // 저장 못 해도 공개 창은 보여 준다. 새로고침하면 한 번 더 뜰 뿐이다.
        }
        return this.contractRevealOverlay.open(reveals);
      }
      return this.offerRunUpgradeIfPending();
    };
    // 다음 날 아침 순서: 의뢰 결과 → 판의 길(오늘 갈 칸) → 3택1 카드 → 소문 칸이면 갈림길 사건.
    this.offerRouteIfPending = () => {
      if (!this.rogueliteSystem || this.routeMapOverlay.isOpen || this.upgradeCardOverlay.isOpen ||
          this.settlementOverlay?.isOpen || this.contractRevealOverlay?.isOpen || this.incidentOverlay?.isOpen) return false;
      if (this.store.runtimePhase !== RUNTIME_PHASE.PLANNING) return false;
      const snapshot = this.store.getSnapshot();
      const projection = this.rogueliteSystem.projectRoute(snapshot);
      const walkoutsYesterday = countWalkoutsOnDay(snapshot.campaign, (snapshot.campaign?.day ?? 1) - 1);
      const owned = this.runUpgradeSystem?.project(snapshot)?.owned ?? [];
      return projection?.pendingPick ? this.routeMapOverlay.open(projection, { walkoutsYesterday, owned }) : false;
    };
    this.offerRunUpgradeIfPending = () => {
      if (!this.runUpgradeSystem || this.upgradeCardOverlay.isOpen || this.settlementOverlay?.isOpen ||
          this.contractRevealOverlay?.isOpen || this.routeMapOverlay?.isOpen) return false;
      if (this.store.runtimePhase !== RUNTIME_PHASE.PLANNING) return false;
      if (this.incidentOverlay?.isOpen) return false;
      if (this.offerRouteIfPending()) return true;
      const snapshot = this.store.getSnapshot();
      const projection = this.runUpgradeSystem.project(snapshot);
      // 길에 걸린 카드(조용한 날·북적이는 날·장날·소문)는 앞으로 그런 칸을 몇 번 지날 수 있는지 함께 보여 준다.
      const routeAhead = routeAheadToday(snapshot.campaign?.campaignId, readRoutePicks(snapshot.extensions), snapshot.campaign?.day);
      if (this.upgradeCardOverlay.open({ ...projection, routeAhead })) return true;
      return this.offerIncidentIfPending();
    };
    this.offerIncidentIfPending = () => {
      if (!this.rogueliteSystem || this.incidentOverlay.isOpen || this.upgradeCardOverlay.isOpen ||
          this.settlementOverlay?.isOpen || this.contractRevealOverlay?.isOpen || this.routeMapOverlay?.isOpen) return false;
      if (this.store.runtimePhase !== RUNTIME_PHASE.PLANNING) return false;
      return this.incidentOverlay.open(this.rogueliteSystem.projectIncident(this.store.getSnapshot()));
    };
    this.campaignResultOverlay = new CampaignResultOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#campaign-result-overlay"),
      title: requireElement(this.root, "#campaign-result-title"),
      summary: requireElement(this.root, "#campaign-result-summary"),
      body: requireElement(this.root, "#campaign-result-body"),
      closeButton: requireElement(this.root, "#btn-campaign-result-close"),
      newGameButton: requireElement(this.root, "#btn-campaign-result-new"),
      onNewGame: (level) => this.startNewCampaign?.(level ?? this.challengeProgress?.activeLevel ?? 0),
      nextLevelButton: this.root.querySelector("#btn-campaign-result-next"),
      challengeNote: this.root.querySelector("#campaign-result-challenge"),
      runSummary: this.root.querySelector("#campaign-result-run"),
      onClose: () => canvas.focus({ preventScroll: true }),
    });
    this.showCampaignResult = () => {
      if (this.store.runtimePhase !== RUNTIME_PHASE.TERMINAL) return false;
      const terminalResult = this.store.getSnapshot().campaign.terminalResult;
      if (!terminalResult || this.settlementOverlay?.isOpen) return false;
      const runSummary = { ...this.recordRunLegacy(terminalResult), build: runBuildFromSnapshot(this.store.getSnapshot()) };
      // r12-growth: 결과 화면에 이번 판에 꾸민 식당(방 그림·평판 단계·들인 것)을 보여 준다.
      const endSnapshot = this.store.getSnapshot();
      runSummary.tavern = tavernGrowthSummary(endSnapshot, this.hub?.growthIdsFor?.(endSnapshot) ?? [], this.hub?.captureRoomImage?.() ?? null);
      if (this.challengeStorage && this.challengeProgress) {
        const recorded = recordChallengeResult(this.challengeProgress, terminalResult);
        if (recorded.recorded) {
          this.challengeProgress = recorded.progress;
          this.lastChallengeUnlock = recorded.unlockedLevel;
          writeChallengeProgress(this.challengeStorage, this.challengeProgress, this.challengeStorageKey);
        }
      }
      const progress = this.challengeProgress;
      const nextLevel = progress && terminalResult.type === "VICTORY" &&
        unlockedChallengeLevel(progress) > progress.activeLevel ? progress.activeLevel + 1 : null;
      this.audioDirector?.onCampaignResult(terminalResult.type);
      this.campaignResultOverlay.open(terminalResult, {
        level: progress?.activeLevel ?? 0,
        nextLevel,
        nextRule: nextLevel === null ? null : t(CHALLENGE_LEVELS[nextLevel].rule),
        newlyUnlocked: this.lastChallengeUnlock ?? null,
      }, runSummary);
      return true;
    };
    // 판이 끝나면 점수를 매기고 명성을 한 번만 더한다(결과 창을 다시 열어도 같은 판은 다시 세지 않음).
    this.recordRunLegacy = (terminalResult) => {
      const snapshot = this.store.getSnapshot();
      const soldTotal = (snapshot.campaign.canonicalDayResults ?? [])
        .reduce((sum, result) => sum + (Number.isSafeInteger(result.soldQuantity) ? result.soldQuantity : 0), 0);
      const scoreResult = computeRunScore({
        terminalResult,
        startDebtG: this.startDebtG ?? 0,
        soldTotal,
        challengeLevel: this.challengeLevel ?? 0,
      });
      const before = this.legacyProgress?.renown ?? 0;
      let newlyReached = this.lastLegacyUnlocks ?? [];
      if (this.legacyProgress && this.challengeProgress) {
        const recorded = recordLegacyRun(this.legacyProgress, {
          runId: this.challengeProgress.activeRunId,
          scoreResult,
          victory: terminalResult.type === "VICTORY",
          seed: snapshot.campaign.masterSeed ?? null,
        });
        if (recorded.recorded) {
          this.legacyProgress = recorded.progress;
          newlyReached = recorded.newlyReached;
          this.lastLegacyUnlocks = newlyReached;
          writeLegacyProgress(this.settingsStorage, this.legacyProgress, this.legacyStorageKey);
        }
      }
      const renownTotal = this.legacyProgress?.renown ?? before;
      const next = nextLegacyStep(renownTotal);
      return {
        scoreResult,
        renownTotal,
        newlyReached,
        nextStep: next ? { title: next.title, remaining: next.renown - renownTotal } : null,
        seedText: formatSeed(snapshot.campaign.masterSeed),
      };
    };
    this.settingsOverlay = new SettingsOverlay({
      root: this.root,
      overlay: requireElement(this.root, "#settings-overlay"),
      closeButton: requireElement(this.root, "#btn-settings-close"),
      audioSystem: this.audioSystem,
      keyBindings: this.settingsStorage ? {
        actions: BINDABLE_ACTIONS,
        defaults: DEFAULT_KEY_BINDINGS,
        load: () => readKeyBindings(this.settingsStorage),
        save: (bindings) => {
          writeKeyBindings(this.settingsStorage, bindings);
          this.hub?.inputRouter?.setKeyMap(buildKeyMap(readKeyBindings(this.settingsStorage)));
        },
        rebind: rebindKey,
        label: keyCodeLabel,
        fixedLabel: (action) => fixedKeyLabel(action),
      } : null,
    });
    this.commandBus.subscribeEvent("settlement.day-sealed", (event) => {
      const sealed = this.store.getSnapshot().campaign.canonicalDayResults
        .find((result) => result.resultId === event.payload.resultId);
      if (sealed) this.settlementOverlay.open(sealed, { totalDays: 14 });
    });

    this.enterPrototype = async () => {
      if (this.shell.errorScreen.blocked || this.getBootState().status !== BOOT_STATUS.READY) return null;
      if (this.store.runtimePhase === "TITLE") {
        const snapshot = this.store.getSnapshot();
        const transition = await this.dayLoopController.transition({
          commandId: `${snapshot.campaign.campaignId}:day-loop:title-ready:${snapshot.generationId}`,
          expectedRevision: this.store.revision,
          generationId: this.store.generationId,
          issuedAtSimulationMs: 0,
          payload: { trigger: DAY_LOOP_TRIGGER.NEW_CAMPAIGN_READY },
        });
        if (!transition.ok) {
          this._runtimeDiagnostics.push(...transition.diagnostics);
          return transition;
        }
        if (this.onboardingGuide.shouldShow()) await this.onboardingGuide.show();
      }
      // 이전 버전 저장에는 공개되지 않은 해금이 남아 있을 수 있어서, 이어하기 때도 한 번 확인한다.
      const unlocks = await this.campaignManager.publishDueUnlocks();
      if (unlocks.ok) this.#announceUnlocks(unlocks.published);
      this.shell.credits.close();
      showScreen(this.root, "screen-room");
      const activeMap = this.mapLoadReport.activeMap;
      const authoredStart = activeMap.navigation?.playerStart;
      const currentPlayer = this.hub.getState().player;
      const authoredStartX = authoredStart
        ? authoredStart.tileX * activeMap.tileSize + authoredStart.offsetX
        : null;
      const authoredStartY = authoredStart
        ? authoredStart.tileY * activeMap.tileSize + authoredStart.offsetY
        : null;
      const welcomePoint = activeMap.navigation?.approachPoints?.find(
        (point) => point.pointId === "approach.zone.stove",
      );
      if (welcomePoint && currentPlayer.x === authoredStartX && currentPlayer.y === authoredStartY) {
        this.hub.setPlayerPosition(
          welcomePoint.tileX * activeMap.tileSize + welcomePoint.offsetX,
          welcomePoint.tileY * activeMap.tileSize + welcomePoint.offsetY + activeMap.tileSize * 2,
        );
      }
      this.hub.start();
      this.audioDirector?.sync();
      canvas.focus({ preventScroll: true });
      // "결과 보기"로 들어오면 끝난 캠페인의 최종 결과를 바로 보여 준다.
      if (!this.showCampaignResult?.()) this.offerNextDayOverlays?.();
      return Object.freeze({ ok: true, runtimePhase: this.store.runtimePhase });
    };
    this.closePanel = () => this.hub.closePanel();
    // 영업 흐름 버튼(js/domain/service-flow.js): 손님을 기다리는 빈 시간은 빨리 감고, 더 팔 것도 기다릴
    // 손님도 없으면 문을 닫고 바로 정산으로 넘어간다.
    this.handleServiceFlow = async () => {
      const flow = this.currentServiceFlow();
      const loop = this.simulationLoop;
      if (!flow || !loop) return;
      if (flow.closeReason) {
        const result = await loop.closeServiceEarly(() => {
          const now = this.currentServiceFlow();
          return now?.closeReason ? now.earlyEnd : null;
        });
        this.#setActionStatus(result.ok
          ? t("문을 닫았어요. 바로 정산해요.")
          : t("방금 손님이 들어와서 아직 닫을 수 없어요."), result.ok ? "success" : "neutral");
      } else if (loop.timeScale > 1) {
        loop.setTimeScale(1);
        this.#setActionStatus(t("보통 속도로 돌아왔어요."), "neutral");
      } else if (flow.canFastForward) {
        loop.setTimeScale(FAST_FORWARD_TIME_SCALE);
        this.#setActionStatus(t("다음 손님이 올 때까지 빨리 감아요."), "neutral");
      }
      this.hub?.render?.();
      canvas.focus({ preventScroll: true });
    };
    this.togglePause = async () => {
      const phase = this.store.runtimePhase;
      if (phase === RUNTIME_PHASE.SERVICE) await this.simulationLoop.pause();
      else if (phase === RUNTIME_PHASE.PAUSED) await this.simulationLoop.resume();
      canvas.focus({ preventScroll: true });
    };
    this.handlePageHide = () => this.destroy();
    this.openSettings = () => {
      this.shell.credits.close();
      this.settingsOverlay.open(settingsButton);
    };
    // HUD 지도 버튼: 오늘 칸을 아직 안 골랐으면 고르기, 아니면 보기. 영업 중에 열면 잠깐 멈춘다.
    this.openRouteMap = async () => {
      if (!this.rogueliteSystem || this.routeMapOverlay.isOpen) return false;
      if (this.offerRouteIfPending()) return true;
      const snapshot = this.store.getSnapshot();
      const projection = this.rogueliteSystem.projectRoute(snapshot);
      if (!projection) return false;
      const owned = this.runUpgradeSystem?.project(snapshot)?.owned ?? [];
      if (this.store.runtimePhase === RUNTIME_PHASE.SERVICE) {
        await this.simulationLoop?.pause?.();
        this.routeMapPausedService = this.store.runtimePhase === RUNTIME_PHASE.PAUSED;
      }
      return this.routeMapOverlay.open(projection, { mode: "view", owned });
    };
    this.startNewCampaign = (level) => {
      const win = this.root.defaultView;
      if (!win) return;
      const url = new URL(win.location.href);
      url.searchParams.delete("qa");
      url.searchParams.set("newGame", "1");
      const requested = Number.isInteger(level) ? level : this.challengeProgress?.activeLevel ?? 0;
      if (requested > 0) url.searchParams.set("challenge", String(requested));
      else url.searchParams.delete("challenge");
      win.location.assign(url.href);
    };
    startButton.addEventListener("click", this.enterPrototype);
    this.handleNewGameClick = () => this.startNewCampaign(this.selectedChallengeLevel?.() ?? 0);
    newGameButton.addEventListener("click", this.handleNewGameClick);
    panelCloseButton.addEventListener("click", this.closePanel);
    pauseButton.addEventListener("click", this.togglePause);
    this.root.querySelector("#btn-service-flow")?.addEventListener("click", this.handleServiceFlow);
    settingsButton.addEventListener("click", this.openSettings);
    routeMapButton?.addEventListener("click", this.openRouteMap);
    this.root.defaultView.addEventListener("pagehide", this.handlePageHide, { once: true });
    this._interactionsBound = true;
  }

  async runQaRoute() {
    if (!this.bootResult?.ok) return this.bootResult;
    const canvas = requireElement(this.root, "#game-canvas");
    const qaMode = new URL(this.root.defaultView.location.href).searchParams.get("qa");

    if (qaMode === DAY_LOOP_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const {
        runDayLoopBrowserProbe,
      } = await import("../qa/day-loop-probe.js");
      const report = await runDayLoopBrowserProbe({
        root: this.root,
        hub: this.hub,
        baseMap: this.mapLoadReport.activeMap,
        store: this.store,
        dayLoopController: this.dayLoopController,
        menuSystem: this.menuSystem,
      });
      this.hub.reset();
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }

    if (qaMode === ONE_DAY_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const { runOneDayBrowserProbe } = await import("../qa/one-day-probe.js");
      const report = await runOneDayBrowserProbe({ root: this.root, app: this });
      this.hub.reset();
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }

    if (qaMode === TIMER_SYSTEM_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const { runTimerSystemBrowserProbe } = await import("../qa/timer-system-probe.js");
      const report = await runTimerSystemBrowserProbe({ root: this.root, app: this });
      this.hub.reset();
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }

    if (qaMode === MANAGEMENT_UI_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const { runManagementUiBrowserProbe } = await import("../qa/management-ui-browser-probe.js");
      return runManagementUiBrowserProbe({ root: this.root, app: this });
    }

    if (qaMode === STORE_SHOWCASE_QA_ROUTE) {
      // Unlike the probes, the showcase enters through the title screen like a player,
      // so guests arrive on their own timers.
      const { runStoreShowcase } = await import("../qa/store-showcase.js");
      const scene = new URL(this.root.defaultView.location.href).searchParams.get("scene") ?? "service";
      return runStoreShowcase({ root: this.root, app: this, scene });
    }

    if (qaMode === PIXI_RENDERER_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const { runPixiRendererBrowserProbe } = await import("../qa/pixi-renderer-browser-probe.js");
      return runPixiRendererBrowserProbe({ root: this.root, app: this });
    }

    if (qaMode === PROTOTYPE_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.usePrototypeRegressionMap();
      this.hub.activate();
      const { CanvasScene } = await import("../qa/raw-canvas-fixture.js");
      const fixtureCanvas = this.root.createElement("canvas");
      fixtureCanvas.width = 480;
      fixtureCanvas.height = 480;
      fixtureCanvas.dataset.qaFixture = "raw-canvas-l0";
      const rawCanvasFixture = new CanvasScene({
        canvas: fixtureCanvas,
        spriteUrl: new URL("../../assets/sprites/player_walk.png", import.meta.url),
      });
      const { runPrototypeRegression } = await import("../qa/prototype-regression.js");
      const report = await runPrototypeRegression({ root: this.root, scene: rawCanvasFixture, hub: this.hub });
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }
    if (qaMode === PLAYER_WORLD_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const {
        runPlayerWorldBrowserProbe,
      } = await import("../qa/player-world-probe.js");
      const report = await runPlayerWorldBrowserProbe({
        root: this.root,
        hub: this.hub,
        shell: this.shell,
        baseMap: this.mapLoadReport.activeMap,
      });
      this.hub.reset();
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }
    if (qaMode === "camera-input") {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const {
        runCameraInputBrowserProbe,
      } = await import("../qa/camera-input-probe.js");
      const report = await runCameraInputBrowserProbe({
        root: this.root,
        hub: this.hub,
        baseMap: this.mapLoadReport.activeMap,
      });
      this.hub.reset();
      const camera = this.hub.getCameraTransform();
      this.root.documentElement.dataset.runtimeCameraOrigin = `${camera.origin.x},${camera.origin.y}`;
      this.root.documentElement.dataset.inputTransform = "client-rect-480-camera-world";
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }
    if (qaMode === "world-interaction") {
      showScreen(this.root, "screen-room");
      this.hub.setMapDefinition(this.mapLoadReport.activeMap);
      this.hub.activate();
      const {
        runWorldInteractionBrowserProbe,
      } = await import("../qa/world-interaction-probe.js");
      const report = await runWorldInteractionBrowserProbe({
        root: this.root,
        hub: this.hub,
        shell: this.shell,
        baseMap: this.mapLoadReport.activeMap,
      });
      this.hub.reset();
      const interaction = this.hub.getInteractionSnapshot();
      this.root.documentElement.dataset.worldInteractionOrdering = "world-distance-priority-entity-id";
      this.root.documentElement.dataset.worldInteractionAuthoredTargets = String(interaction.router.authoredTargetCount);
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }
    if (qaMode === DETERMINISTIC_CORE_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.activate();
      const {
        publishDeterministicCoreReport,
        runDeterministicCoreProbe,
      } = await import("../qa/deterministic-core-probe.js");
      const report = runDeterministicCoreProbe();
      publishDeterministicCoreReport(this.root, report);
      this.hub.reset();
      this.hub.start();
      canvas.focus({ preventScroll: true });
      return report;
    }
    if (qaMode === DATA_VALIDATION_QA_ROUTE) {
      showScreen(this.root, "screen-room");
      this.hub.activate();
      const {
        publishDataValidationReport,
        runDataValidationProbe,
        runDataValidationShellSmoke,
      } = await import("../qa/data-validation-probe.js");
      const report = await runDataValidationProbe();
      const shellSmoke = runDataValidationShellSmoke({ root: this.root, shell: this.shell, report });
      publishDataValidationReport(this.root, report, shellSmoke);
      this.hub.stop();
      return Object.freeze({ ...report, shellSmoke });
    }
    if (qaMode === BOOTSTRAP_FEATURE_QA_ROUTE) {
      const {
        publishBootstrapFeatureReport,
        runBootstrapFeatureProbe,
        runBootstrapFeatureShellSmoke,
      } = await import("../qa/bootstrap-feature-probe.js");
      const report = await runBootstrapFeatureProbe();
      const shellSmoke = runBootstrapFeatureShellSmoke({ root: this.root, app: this, report });
      publishBootstrapFeatureReport(this.root, report, shellSmoke);
      return Object.freeze({ ...report, shellSmoke });
    }
    if (qaMode === MAP_VALIDATION_QA_ROUTE) {
      const {
        publishMapValidationReport,
        runMapValidationProbe,
        runMapValidationShellSmoke,
      } = await import("../qa/map-validation-probe.js");
      const report = await runMapValidationProbe();
      const shellSmoke = runMapValidationShellSmoke({ root: this.root, app: this, report });
      publishMapValidationReport(this.root, report, shellSmoke);
      return Object.freeze({ ...report, shellSmoke });
    }
    return null;
  }

  /**
   * 판매 한 번의 화면 연출: 요리가 탁자로 떨어지고, 금화 숫자가 떠오르고, 동전이 HUD 현금 칸으로 날아간다.
   * 바쁜 모험가의 팁은 주황 빛살과 "팁!", 완벽 조리는 하얀 번쩍임과 평판 칸으로 가는 별. 규칙과 무관한
   * 표시 전용이다(store 화면 캡처도 이걸 직접 불러 연출을 찍는다).
   */
  presentSale(payload, atMs, world, facing = null) {
    if (!this.vfxSystem || !payload) return;
    // 앉은 손님은 탁자를 본다(seatPoint.facing). 요리는 그쪽 탁자 가장자리에 내려앉는다.
    const plateX = world.x + (facing === "RIGHT" ? 22 : facing === "LEFT" ? -22 : 0);
    const perfect = payload.cookJudgment === "SUCCESS" && payload.reputationDelta > 0;
    const tipped = payload.guestKind === "hurried";
    this.vfxSystem.spawn({ vfxId: "vfx.sale_success", x: world.x, y: world.y, atMs });
    // 받은 요리가 말풍선 자리에서 탁자로 톡 떨어진다.
    this.vfxSystem.spawnShape({ shape: "plate", recipeId: payload.recipeId, x: plateX, y: world.y, atMs, durationMs: 900 });
    if (perfect) this.vfxSystem.spawnShape({ shape: "flash", x: world.x, y: world.y, atMs, durationMs: 380, color: 0xfff2b0 });
    if (tipped) this.vfxSystem.spawnShape({ shape: "burst", x: world.x, y: world.y, atMs, durationMs: 420, color: 0xffa640 });
    // 떠오르는 글자는 손님 머리 위에 한 줄씩 쌓는다(아래부터 금액 → 팁 → 평판). 줄마다 조금씩
    // 늦게 톡 나타나고, 묶음 전체가 같이 떠올라 줄 간격이 그대로다. 그동안 이 손님 말풍선은 접힌다.
    const lines = [];
    if (Number.isFinite(payload.priceG)) lines.push({ text: `+${payload.priceG}`, icon: "coin", size: 15, height: 19 });
    // 이 접시 값에 붙은 규칙(동네 인심, 도전 단계의 길드 몫·까다로운 손님)을 한 줄로 알려 준다.
    const ruleLine = saleRuleLine(payload.saleRules);
    if (ruleLine) lines.push({ text: ruleLine.text, color: ruleLine.good ? 0x9be36a : 0xe08a6a, size: 11, height: 15 });
    // 바쁜 모험가는 값을 더 얹어 준다(팁).
    if (tipped) lines.push({ text: t("팁!"), color: 0xffa640, size: 12, height: 16 });
    // 같은 요리를 너무 많이 팔아서 평판이 안 올랐으면 그걸 바로 알려 준다.
    if (payload.reputationDelta === 0) {
      lines.push({ text: t("또 이거? 평판 그대로"), color: 0xd9b26f, size: 12, height: 16 });
    } else if (payload.cookJudgment === "SUCCESS") {
      // 타이밍을 정확히 맞춘 요리는 평판이 더 오른다는 걸 바로 보여 준다.
      lines.push({ text: t("완벽! 평판 +{0}", payload.reputationDelta), color: 0x9be36a, size: 13, height: 17 });
    }
    let lineBottom = world.y - SALE_POPUP_HEAD_OFFSET_PX;
    lines.forEach((line, index) => {
      this.vfxSystem.spawnText({
        text: line.text, icon: line.icon ?? null, size: line.size, color: line.color,
        x: world.x, y: lineBottom, atMs, durationMs: SALE_POPUP_MS, delayMs: index * SALE_POPUP_STAGGER_MS,
        ownerId: payload.guestId ?? null,
      });
      lineBottom -= line.height + SALE_POPUP_GAP_PX;
    });
    this.#flyPayout(world, payload, { perfect, tipped });
  }

  /**
   * 주문 실패(품절·인내심 바닥) 연출. 시트의 먹구름+X에 코드로 그린 붉은 연기와 깨진 접시 조각을
   * 겹쳐, 판매 성공(금빛 반짝임+동전)과 한눈에 반대로 읽히게 한다. 평판이 깎였으면 머리 위에 글자를 띄운다.
   */
  presentOrderFailure(payload, atMs, world) {
    if (!this.vfxSystem || !payload) return;
    this.vfxSystem.spawn({ vfxId: "vfx.order_failure", x: world.x, y: world.y, atMs });
    this.vfxSystem.spawnShape({ shape: "puff", x: world.x, y: world.y, atMs, durationMs: ORDER_FAILURE_PUFF_MS, color: 0xd8443a });
    if (Number.isFinite(payload.reputationDelta) && payload.reputationDelta < 0) {
      this.vfxSystem.spawnText({
        text: t("화났어요… 평판 {0}", payload.reputationDelta),
        x: world.x, y: world.y - ORDER_FAILURE_TEXT_OFFSET_PX, atMs, color: 0xff7a6a,
        ownerId: payload.guestId ?? null,
      });
    }
  }

  /**
   * 판매 동전(팁이면 주황 동전 하나 더)이 탁자에서 HUD 현금 칸으로, 완벽 조리면 별 하나가 평판 칸으로
   * 날아간다. 표시 전용이라 실패해도 게임은 그대로 간다.
   */
  #flyPayout(world, payload, { perfect, tipped }) {
    if (!this.payoutFx?.enabled || !this.hub) return;
    try {
      const from = this.hub.worldToClient(world.x, world.y - 30);
      if (!from?.ok) return;
      const point = { x: from.x, y: from.y };
      if (Number.isFinite(payload.priceG) && payload.priceG > 0) {
        this.payoutFx.payout({
          from: point,
          target: this.root.querySelector("#hud-cash"),
          amountG: payload.priceG,
          kind: tipped ? "tip" : "coin",
        });
      }
      if (perfect) this.payoutFx.star({ from: { x: point.x, y: point.y - 16 }, target: this.root.querySelector("#hud-reputation") });
    } catch {
      // 연출은 없어도 된다.
    }
  }

  /**
   * 모험가 의뢰 입고: 공개 창에서 받은 재료 아이콘이 월드의 보관고로 날아가고, 닿으면 보관고 재고 표시가 튄다.
   * 표시 전용이다. 반환: 마지막 아이콘이 닿는 데 걸리는 ms(연출이 없으면 0).
   */
  #flyContractDelivery(delivered) {
    if (!Array.isArray(delivered) || delivered.length === 0 || !this.hub) return 0;
    try {
      const to = this.hub.stationClientPoint?.("storage");
      if (!to) return 0;
      let longest = 0;
      let remaining = Math.min(delivered.length, 4);
      delivered.slice(0, 4).forEach((item, index) => {
        longest = Math.max(longest, flyIcons({
          root: this.root, src: item.src, from: item.from, to, count: 1, delayMs: index * 70, size: 34, lift: 90,
          onLand: () => {
            remaining -= 1;
            if (remaining === 0) this.hub?.pulseStation?.("storage");
          },
        }));
      });
      return longest;
    } catch {
      return 0;
    }
  }

  #queueCheckpointSave() {
    if (!this.storageAdapter || this._saveQueued) return;
    this._saveQueued = true;
    this.root.defaultView.setTimeout(async () => {
      this._saveQueued = false;
      const snapshot = this.store?.getSnapshot();
      if (!snapshot || snapshot.revision === this._lastSavedRevision ||
          !["PLANNING_READY", "TERMINAL"].includes(snapshot.checkpointPhase)) return;
      try {
        const saved = await this.storageAdapter.writeCurrentWithRotation(snapshot);
        if (saved.ok) {
          this._lastSavedRevision = snapshot.revision;
          this.root.documentElement.dataset.saveStatus = "saved";
          return;
        }
        this.root.documentElement.dataset.saveDetail = (saved.details?.diagnostics ?? [])
          .map((diagnostic) => `${diagnostic.code ?? "UNKNOWN"}:${diagnostic.path ?? diagnostic.details?.path ?? diagnostic.field ?? diagnostic.details?.field ?? "?"}`)
          .slice(0, 4)
          .join("|");
        throw Object.assign(new Error(saved.code), { code: saved.code });
      } catch (error) {
        this.root.documentElement.dataset.saveStatus = "failed";
        this.root.documentElement.dataset.saveCode = error?.code ?? "CHECKPOINT_SAVE_FAILED";
        this._runtimeDiagnostics.push(diagnosticFromError(error, {
          severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
          subsystem: "app.save-lifecycle",
          code: error?.code ?? "CHECKPOINT_SAVE_FAILED",
          errorType: "CheckpointSaveError",
        }));
      }
    }, 0);
  }

  #announceUnlocks(published = []) {
    if (!Array.isArray(published) || published.length === 0) return;
    const snapshot = this.store.getSnapshot();
    const names = published.map(({ kind, targetId }) => {
      if (kind === "RECIPE") {
        const recipe = snapshot.recipes.definitions.find((definition) => definition.recipeId === targetId);
        return t("레시피 {0}", t(recipe?.displayName ?? targetId));
      }
      const facility = snapshot.facilities?.definitions?.find((definition) => definition.facilityId === targetId);
      return t("설비 {0}", t(facility?.displayName ?? targetId));
    });
    this.#setActionStatus(t("평판이 올라 새로 열렸습니다: {0}", names.join(", ")), "success");
    this.hub?.render();
  }

  /** 지금 영업 흐름(빨리 감기·문 닫기 가능 여부). 영업 중이 아니면 null. */
  /** r13-craft: 화면 연출에 맞춘 효과음(PRESENTATION_CUE 이름). 효과음 버스를 타므로 음량·음소거 설정을 따른다. */
  playPresentationCue(name) {
    const cueId = PRESENTATION_CUE[name];
    if (!cueId || !this.audioSystem) return { ok: false, code: "NO_PRESENTATION_CUE" };
    return this.audioSystem.playCue(cueId);
  }

  currentServiceFlow() {
    const snapshot = this.store?.getSnapshot?.();
    if (!snapshot || snapshot.runtimePhase !== RUNTIME_PHASE.SERVICE) return null;
    const token = snapshot.service?.settlementTransitionToken;
    const endsAtMs = token && typeof this.scheduler?.scheduledTimeOf === "function"
      ? this.scheduler.scheduledTimeOf(timerZeroStableId(token))
      : null;
    if (!Number.isFinite(endsAtMs)) return null;
    return projectServiceFlow(snapshot, {
      simulationTimeMs: this.scheduler.simulationTimeMs,
      serviceStartMs: endsAtMs - snapshot.service.durationMs,
    });
  }

  // 빨리 감기는 조용할 때만이다. 손님이 들어오거나, 닫을 수 있게 되거나, 영업이 멈추거나 끝나면 1배로.
  #syncServiceFlowSpeed() {
    const loop = this.simulationLoop;
    if (!loop || loop.timeScale === 1) return;
    const flow = this.currentServiceFlow();
    if (flow?.canFastForward) return;
    loop.setTimeScale(1);
    if (flow?.closeReason) this.#setActionStatus(t("오늘 손님이 모두 다녀갔어요. 문을 닫고 정산할 수 있어요."), "success");
    else if (flow && flow.waitingGuestCount > 0) this.#setActionStatus(t("손님이 들어왔어요. 보통 속도로 돌아가요."), "success");
  }

  #setActionStatus(message, tone = "neutral") {
    const status = this.root.querySelector("#hud-action-status");
    if (!status) return;
    status.textContent = message;
    status.dataset.tone = tone;
  }

  #queueWorldInteraction(command) {
    this.root.defaultView.setTimeout(async () => {
      try {
        const composition = createRuntimeComposition(this);
        let result = null;
        if (command.type === WORLD_INTERACTION_COMMAND_TYPE.GUEST_ORDER) {
          const target = this.hub.guestOrderTargets.find(
            (candidate) => candidate.targetId === command.payload.targetId,
          );
          const guest = target
            ? this.store.getSnapshot().service.guests.find((candidate) => candidate.entityId === target.entityId)
            : null;
          if (!guest) {
            this.#setActionStatus(t("주문할 손님을 찾지 못했습니다."), "danger");
            return;
          }
          result = await composition.createOrder({ guestId: guest.guestId });
          this.#setActionStatus(
            result.ok ? t("주문을 접수했습니다. 화로에서 조리하세요.") : t("주문 접수 실패 ({0})", result.code),
            result.ok ? "success" : "danger",
          );
          if (result.events?.some((event) => event.type === "order.stockout")) {
            this.#setActionStatus(
              t("준비한 메뉴가 모두 소진되어 이 손님은 품절로 퇴장합니다. 다음 날에는 인분을 더 준비하세요."),
              "danger",
            );
          }
        } else if (command.type === WORLD_INTERACTION_COMMAND_TYPE.TABLE_SERVICE) {
          const tableTarget = this.hub.interactionRouter.authoredTableTargets.find(
            (candidate) => candidate.targetId === command.payload.targetId,
          );
          const snapshot = this.store.getSnapshot();
          const seatIds = new Set(this.mapLoadReport.activeMap.navigation.seatPoints
            .filter((seat) => seat.tableId === tableTarget?.tableId)
            .map((seat) => seat.seatId));
          const guestIds = new Set(snapshot.service.guests
            .filter((guest) => seatIds.has(guest.seatId))
            .map((guest) => guest.guestId));
          const activeOrders = snapshot.service.orders.filter(
            (candidate) => candidate.state === "ACTIVE" && guestIds.has(candidate.guestId),
          );
          const carriedDish = snapshot.service.carriedDishId
            ? snapshot.inventory.completedDishes.find((dish) => dish.dishId === snapshot.service.carriedDishId)
            : null;
          // 테이블 앞(approach 지점)에 서면 손님 좌석보다 테이블 중심이 더 가까워 항상 TABLE_SERVICE가
          // 선택된다. 그래서 요리를 들고 있지 않을 때는 이 테이블에서 아직 주문하지 않은 손님의 주문을 받는다.
          if (!carriedDish) {
            const orderedGuestIds = new Set(snapshot.service.orders.map((candidate) => candidate.guestId));
            const waitingGuest = snapshot.service.guests.find((guest) =>
              guest.state === "SEATED" && guestIds.has(guest.guestId) && !orderedGuestIds.has(guest.guestId));
            if (waitingGuest) {
              result = await composition.createOrder({ guestId: waitingGuest.guestId });
              this.#setActionStatus(
                result.ok ? t("주문을 접수했습니다. 화로에서 조리하세요.") : t("주문 접수 실패 ({0})", result.code),
                result.ok ? "success" : "danger",
              );
              if (result.events?.some((event) => event.type === "order.stockout")) {
                this.#setActionStatus(
                  t("준비한 메뉴가 모두 소진되어 이 손님은 품절로 퇴장합니다. 다음 날에는 인분을 더 준비하세요."),
                  "danger",
                );
              }
              this.hub.render();
              return;
            }
            // 손님은 앉자마자 주문하므로 빈손으로 오면 대개 이 경우다. 실수가 아니라 안내라서 빨간색을 쓰지 않는다.
            this.#setActionStatus(
              activeOrders.length > 0
                ? t("이미 주문했어요. 화로에서 조리한 뒤 들고 오세요.")
                : t("이 테이블에는 주문을 기다리는 손님이 없습니다."),
              activeOrders.length > 0 ? "neutral" : "danger",
            );
            return;
          }
          const order = activeOrders.find((candidate) => candidate.recipeId === carriedDish.recipeId) ??
            activeOrders[0];
          if (!order) {
            this.#setActionStatus(t("이 테이블에는 서빙할 주문이 없습니다."), "danger");
            return;
          }
          result = await composition.serveOrder({ targetOrderId: order.orderId });
          this.#setActionStatus(
            result.ok ? t("요리를 서빙했습니다.") : t("서빙 실패 ({0})", result.code),
            result.ok ? "success" : "danger",
          );
        }
        this.hub.render();
      } catch (error) {
        this.#setActionStatus(t("상호작용을 처리하지 못했습니다."), "danger");
        this._runtimeDiagnostics.push(diagnosticFromError(error, {
          severity: DIAGNOSTIC_SEVERITY.DEGRADED_EFFECT,
          subsystem: "app.world-interaction",
          code: "WORLD_INTERACTION_FAILED",
          errorType: "WorldInteractionError",
        }));
      }
    }, 0);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this.simulationLoop?.stop();
    this.hub?.destroy();
    this.shell?.credits.destroy();
    this.settingsOverlay?.destroy();
    this.settlementOverlay?.destroy();
    this.upgradeCardOverlay?.destroy();
    this.contractRevealOverlay?.destroy();
    this.routeMapOverlay?.destroy();
    this.onboardingGuide?.destroy();
    this.detachFirstTimeTips?.();
    this.detachHintControls?.();
    this.audioDirector?.stop();
    this.uninstallUiSounds?.();
    this.audioSystem?.destroy();
    if (this._interactionsBound) {
      const startButton = this.root.querySelector("#btn-start");
      const newGameButton = this.root.querySelector("#btn-new-game");
      const panelCloseButton = this.root.querySelector("#btn-panel-close");
      const pauseButton = this.root.querySelector("#btn-pause");
      const settingsButton = this.root.querySelector("#btn-settings");
      startButton?.removeEventListener("click", this.enterPrototype);
      newGameButton?.removeEventListener("click", this.handleNewGameClick);
      panelCloseButton?.removeEventListener("click", this.closePanel);
      pauseButton?.removeEventListener("click", this.togglePause);
      this.root.querySelector("#btn-service-flow")?.removeEventListener("click", this.handleServiceFlow);
      settingsButton?.removeEventListener("click", this.openSettings);
      this.root.querySelector("#btn-hints-skip")?.removeEventListener("click", this.handleHintsSkip);
      this.root.querySelector("#hints-enabled")?.removeEventListener("change", this.handleHintsToggle);
      this.root.querySelector("#btn-route-map")?.removeEventListener("click", this.openRouteMap);
      this.root.defaultView?.removeEventListener("pagehide", this.handlePageHide);
    }
  }

  #publishProjection(snapshot) {
    const element = this.root.documentElement;
    element.dataset.bootStatus = snapshot.status.toLowerCase();
    element.dataset.bootStage = snapshot.activeStage ?? snapshot.stages.findLast?.(
      (stage) => stage.status === BOOT_STAGE_STATUS.PASS || stage.status === BOOT_STAGE_STATUS.SKIPPED,
    )?.stageId ?? "NONE";
    element.dataset.bootCanStart = String(snapshot.canStart);
    const EventConstructor = this.root.defaultView?.CustomEvent;
    if (typeof EventConstructor === "function") {
      this.root.dispatchEvent(new EventConstructor("app:boot-state", { detail: snapshot }));
    }
  }
}

/** Backward-compatible prototype entry facade backed by the staged AppBootstrap. */
export function bootstrapPrototypeApp(root = document, options = {}) {
  const app = new AppBootstrap({ root, ...options });
  const readyPromise = app.start();
  const qaPromise = readyPromise.then(async (result) => {
    if (!result.ok) return result;
    // Let main.js publish moduleBoot/app:boot-ready before legacy QA observes readiness.
    await Promise.resolve();
    return app.runQaRoute();
  });
  return Object.freeze({
    app,
    readyPromise,
    qaPromise,
    get scene() { return app.scene; },
    get hub() { return app.hub; },
    get shell() { return app.shell; },
    get store() { return app.store; },
    get commandBus() { return app.commandBus; },
    get dayLoopController() { return app.dayLoopController; },
    get directServiceSystem() { return app.directServiceSystem; },
    get marketSystem() { return app.marketSystem; },
    get menuSystem() { return app.menuSystem; },
    get orderSystem() { return app.orderSystem; },
    get serviceCleanupSystem() { return app.serviceCleanupSystem; },
    get campaignOutcomeSystem() { return app.campaignOutcomeSystem; },
    get dayInitializationSystem() { return app.dayInitializationSystem; },
    get campaignManager() { return app.campaignManager; },
    get guestFlowSystem() { return app.guestFlowSystem; },
    get guestOutcomeSystem() { return app.guestOutcomeSystem; },
    get settlementSystem() { return app.settlementSystem; },
    get scheduler() { return app.scheduler; },
    get simulationLoop() { return app.simulationLoop; },
    get featureRegistry() { return app.featureRegistry; },
    get bootState() { return app.getBootState(); },
  });
}
