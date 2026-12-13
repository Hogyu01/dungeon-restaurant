import * as PIXI from "../libs/pixijs/pixi.min.js";
import { AssetLoader } from "../infrastructure/asset-loader.js";
import { PixiResourceOwner } from "./pixi-resource-owner.js";
import { resolveDirectionRow } from "./sprite-animator.js";
import { RECIPE_TEXTURE_PATH, resolveCarriedDishTexturePath } from "./carried-overlay.js";
import { GUEST_BADGE_PIXEL, GUEST_BADGE_SIZE, guestBadgeFor, guestTintFor } from "./guest-badges.js";
import { StationFx } from "./station-fx.js";
import { drawContactShadow, RoomAmbience } from "./ambience.js";
import { DAYLIGHT, sampleDaylight } from "./daylight.js";
import {
  CharacterMotionFx, GUEST_STRIDE_PX, LOOK_AROUND_TICKS, OUTLINE_ALPHA, OUTLINE_OFFSETS, PLAYER_STRIDE_PX,
  SEAT_TOP_TEXEL, SIT_HIP_TEXEL, SIT_HIP_TEXEL_BY_ARCHETYPE, SIT_TICKS, SPRITE_FOOT_TEXEL, WALK_FRAMES, WAVE_TICKS,
  directionToward, directionVector, hopPose, impatience, kitchenGlanceDirection, lookAroundDirection,
  seatedPosture, seatedSitPose, settlePose, shakeOffset, standUpPose, strideWalkIndex, turnSquash, walkStepPose,
} from "./character-motion.js";
import {
  GREET_COOLDOWN_TICKS, GREET_RADIUS_PX, GUEST_HABIT, GuestPropsFx, HABIT_SHOWCASE_AGE, HABIT_TIMING, TOAST_CLINK_AGE,
  catWelcomes, eatBite, habitPhase, propSide, seatedHabitFor, sideGlance, sipRaise, toastRaise,
} from "./guest-habits.js";
import { ART_PATH, CAT_FRAME, DECOR, EMOTE, FIRE_FRAME, FLOOR_CLUTTER, FLOOR_WEAR, GROWTH_DECOR, KITCHEN_TILES, RUGS, seatArtFor, SHABBY, SURFACE_TINT, TABLE_DRESSING, WORLD_ART_ASSET_IDS } from "./world-decor.js";

const VFX_TEXTURE_PATH = Object.freeze({
  "vfx.sale_success": "assets/generated/vfx/sale-success.png",
  "vfx.cooking_success": "assets/generated/vfx/cooking-success.png",
  "vfx.cooking_waste": "assets/generated/vfx/cooking-waste.png",
  "vfx.order_failure": "assets/generated/vfx/order-failure.png",
});
// 시트 칸 중 실제로 보여 줄 칸(진행도 순). order-failure 시트는 첫 칸과 마지막 칸이 흐릿한 회색 덩어리라
// 깨끗한 가운데 칸(1~4)만 돌리고, 마지막 칸 대신 X 칸을 잠깐 붙든 채 오그라들며 사라진다. 없으면 시트 칸 그대로.
// 실패 연기 중심: 손님 자리에서 먹구름 한가운데까지 올린 높이(px).
const FAILURE_PUFF_RISE_PX = 38;
const VFX_FRAME_PLAN = Object.freeze({
  "vfx.order_failure": Object.freeze({ frames: Object.freeze([1, 2, 3, 4, 4, 4]), fadeFrom: 0.7, popUntil: 0.22 }),
});
const HUD_ICON_PATH = Object.freeze({
  "hud.gold": "assets/generated/ui/gold.png",
  "hud.reputation": "assets/generated/ui/reputation.png",
  "hud.timer": "assets/generated/ui/timer.png",
  "world.interaction_marker": "assets/generated/ui/interaction-marker.png",
});
export const LOGICAL_SIZE = 480;
const TILE_SIZE = 32;
// 화면 배율 규칙(표시 전용). 창이 넓으면 식당 전체가 보이도록 배율을 키우고, 정수 배율에
// 가까우면 정수로 맞춰 픽셀을 또렷하게 둔다. 정수가 아닌 배율은 한 단계 큰 정수 배율로 그린 뒤
// 브라우저가 부드럽게 줄이게 해(sharp-bilinear) 픽셀 폭이 들쭉날쭉해 보이지 않게 한다.
const MIN_CSS_ZOOM = 1;
const INTEGER_SNAP = 0.15;
// 정수 배율 바로 아래(예: 1.93)도 정수로 올려 픽셀을 고르게 둔다. 보이는 칸이 조금 줄 뿐이다.
const INTEGER_SNAP_UP = 0.1;
// 창이 커도 식당 전체를 한 화면에 욱여넣지 않는다. 세로로 약 14칸(448 logical px)만 보이게
// 배율을 키우고, 나머지는 주인장을 따라가는 카메라(camera.js의 clamp)로 보여 준다. 1080p에서
// 배율 2가 되어 캐릭터가 화면 높이의 약 7%로 보인다.
export const TARGET_VISIBLE_ROWS = 14;
const MAX_CSS_ZOOM = 4;

/**
 * 표시 영역(device px)과 월드 크기로 logical viewport·배율을 정한다. 순수 함수라 node 검증에서도 쓴다.
 * 반환값의 viewport는 camera/InputTransform에 그대로 넘기는 정수 logical 크기다.
 */
export function fitViewportToHost({ hostWidthPx, hostHeightPx, devicePixelRatio = 1, worldWidth, worldHeight, tileSize = TILE_SIZE }) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const availWidth = Math.max(1, Math.floor(hostWidthPx * dpr));
  const availHeight = Math.max(1, Math.floor(hostHeightPx * dpr));
  const fit = Math.min(availWidth / worldWidth, availHeight / worldHeight);
  const readable = Math.min(MAX_CSS_ZOOM * dpr, availHeight / (TARGET_VISIBLE_ROWS * tileSize));
  let zoom = Math.max(MIN_CSS_ZOOM * dpr, fit, readable);
  if (zoom >= 1 && Math.ceil(zoom) - zoom < INTEGER_SNAP_UP && Math.ceil(zoom) <= MAX_CSS_ZOOM * dpr) zoom = Math.ceil(zoom);
  else if (zoom >= 1 && zoom - Math.floor(zoom) < INTEGER_SNAP && Math.floor(zoom) >= MIN_CSS_ZOOM * dpr) zoom = Math.floor(zoom);
  const width = Math.max(1, Math.min(worldWidth, Math.floor(availWidth / zoom)));
  const height = Math.max(1, Math.min(worldHeight, Math.floor(availHeight / zoom)));
  const integerZoom = Math.abs(zoom - Math.round(zoom)) < 1e-6;
  return Object.freeze({
    viewport: Object.freeze({ width, height }),
    zoom,
    resolution: Math.max(1, Math.ceil(zoom - 1e-6)),
    cssWidth: (width * zoom) / dpr,
    cssHeight: (height * zoom) / dpr,
    integerZoom,
  });
}
// 서로 다른 원본 frame을 타일 높이에 맞춰 정규화한다. 프레임을 먼저 자른 뒤 height를
// 고정해야 Pixi가 원본 sheet 전체 크기를 기준으로 스케일을 되돌리지 않는다.
// 64px(native)는 TILE_SIZE(32)의 2배라 화면에서 캐릭터가 타일을 2칸 덮어 과대해 보인다.
// 플레이어 1.5타일, 손님 1.375타일 비율로 낮춰 원래 튜닝값(48/44)을 복원한다.
export const PLAYER_VISUAL_HEIGHT_PX = TILE_SIZE * 1.5;
export const GUEST_VISUAL_HEIGHT_PX = TILE_SIZE * 1.375;

// player_walk.png(구 L0_Placeholder, 머리 없는 프로토타입 도형)는 QA fixture 전용으로 남기고,
// 실제 렌더링은 player_ai/*.png(팀원 제공 4방향×4프레임)을 합성한 player_walk_v2.png를 쓴다.
// 이 sheet는 idle 프레임이 따로 없어(hasIdleColumn:false) guest sheet와 같은 규약이다.
export const PLAYER_SHEET = Object.freeze({
  frameWidth: 64,
  frameHeight: 64,
  directionRowOrder: Object.freeze(["DOWN", "LEFT", "RIGHT", "UP"]),
  hasIdleColumn: false,
  walkColumnCount: 9,
  texturePath: "assets/generated/characters/player.png",
});

// 손님 시트도 0칸이 서 있는 그림, 1~8칸이 걷기 한 바퀴다. 걸을 때 0칸을 섞지 않아야 걸음이 끊기지 않는다.
export const GUEST_SHEET = Object.freeze({
  frameWidth: 64,
  frameHeight: 64,
  directionRowOrder: Object.freeze(["DOWN", "LEFT", "RIGHT", "UP"]),
  hasIdleColumn: true,
  idleColumn: 0,
  walkColumnCount: 8,
});

/** guestArchetypeId → assets/sprites/guests_v2/*.png. guest-sprites-v2.json과 같은 목록이다. */
export const GUEST_ARCHETYPE_TEXTURE = Object.freeze({
  "guest.human_adventurer": "assets/generated/characters/human-adventurer.png",
  "guest.dwarf_courier": "assets/generated/characters/dwarf-courier.png",
  "guest.goblin_scholar": "assets/generated/characters/goblin-scholar.png",
  "guest.slime_gourmand": "assets/generated/characters/slime-gourmand.png",
  "guest.kobold_porter": "assets/generated/characters/kobold-porter.png",
  "guest.mushroom_traveler": "assets/generated/characters/mushroom-traveler.png",
});

export const REQUIRED_ASSET_IDS = Object.freeze([
  "tile.floor.wood", "tile.wall.stone", "prop.board", "prop.stove", "prop.counter", "prop.storage", "prop.table",
  "character.player", ...Object.keys(GUEST_ARCHETYPE_TEXTURE), ...Object.keys(VFX_TEXTURE_PATH), ...Object.keys(HUD_ICON_PATH), ...Object.keys(RECIPE_TEXTURE_PATH),
  ...WORLD_ART_ASSET_IDS,
]);

/** 0→1 사이에서 살짝 넘쳤다가 돌아오는 곡선. 말풍선·글자가 "톡" 튀어나오는 연출에 쓴다. */
function easeOutCubic(t) {
  return 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
}

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = Math.max(0, Math.min(1, t)) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

const POP_TICKS = 14;
// 손님 말풍선: 한 번에 띄우는 수, 새 말풍선 사이 간격, 보이는 시간(모두 화면 프레임 단위).
const SPEECH_MAX_VISIBLE = 3;
const SPEECH_GAP_TICKS = 50;
const SPEECH_SHOW_TICKS = 160;
const SPEECH_PENDING_TICKS = 150;
const SPEECH_WAIT_LONG_RATIO = 0.35;
// 조명판(lightmap)은 월드의 1/4 해상도로 그려 부드럽게 늘린다.
const LIGHTMAP_DOWNSCALE = 4;
/*
 * r13-light 접지 그림자 크기(그림마다 [가로 반지름, 세로 반지름] px). 그림 바닥 너비보다 2px쯤 넓게 잡아
 * 옆으로도 살짝 비어져 나오게 한다. 벽에 붙은 것(벽난로·책장·게시판)은 납작하게 둔다.
 */
// r13-light: 빛을 받는 캐릭터의 물듦 세기(빛 밝기 합에 곱하는 값과 상한).
const WARMTH_GAIN = 0.8;
const WARMTH_MAX = 0.28;
const PROP_SHADOW = Object.freeze({
  barrel: [12, 3.6], crate: [13, 3.4], sack: [11, 3.2], plant: [10, 3.2], fern: [12, 3.2], firewood: [12, 3.2],
  barrelTable: [16, 4.4], stool: [9, 3], chair: [10, 3.2], barCounter: [49, 5.5], kegRack: [32, 4.5],
  chalkboard: [11, 2.6], noticeBoard: [12, 2.6], shieldSwords: [11, 2.6], bookshelf: [16, 3.6], fireplace: [32, 4.5],
  standingLantern: [6, 2.2], armchair: [13, 3.6], benchCushion: [30, 4], chairCushion: [10, 3.2], stoolCushion: [9, 3],
});
const COIN_TICKS = 46;
const COIN_COUNT = 5;
// 요리를 받은 손님이 한 번 꾹 눌렸다 튀어 오르는 길이(화면 프레임).
const GUEST_SQUASH_TICKS = 18;
// 완성한 요리가 냄비에서 주인장 머리 위로 올라오는 길이(화면 프레임, 약 0.3초).
const CARRIED_DISH_POP_TICKS = 18;
/** 요리가 머리 위에 내려앉은 뒤 납작하게 눌렸다 돌아오는 틱 수(집어 들기 손맛). */
const CARRIED_DISH_SQUASH_TICKS = 10;
/** 서빙: 주인장 머리 위 요리가 탁자로 포물선을 그리며 날아가는 틱 수. 그 뒤 탁자에서 눌렸다 돌아온다. */
const SERVE_ARC_TICKS = 12;
// r13-craft: 내려앉은 요리에서 김 한 가닥이 오르는 시간(렌더 틱).
const SERVE_STEAM_TICKS = 30;
/** 이 거리(px) 안에서 막 들고 있던 요리(또는 주인장)가 있으면 그 자리에서 탁자로 날아간다. */
const SERVE_ARC_REACH_PX = 150;

/** 운영체제 "동작 줄이기"가 켜져 있으면 몸을 찌그러뜨리거나 번쩍이는 연출을 건너뛴다. */
function reducedMotion() {
  try {
    return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

const ALL_ART_PATHS = Object.freeze([...new Set(Object.values(ART_PATH).flat())]);
/** 새로 들여놓은 시설·장식이 나타나는 연출 길이(렌더 틱, 약 60틱 = 1초). */
const REVEAL_POP_TICKS = 26;
const REVEAL_SPARKLE_TICKS = 70;
const REVEAL_SPARKLE_COUNT = 12;
// r12-growth: 여러 개가 한꺼번에 들어오면 하나씩 차례로 나타난다(틱 간격). 이름표는 그 자리에 떠 있다가 사라지고,
// 카메라는 그동안 새로 들어온 쪽을 잠깐 바라본다(영업 중이 아닐 때, hub가 판단).
const REVEAL_STAGGER_TICKS = 34;
const REVEAL_LABEL_TICKS = 170;
const REVEAL_LOOK_TICKS = 120;
const REVEAL_PUFF_TICKS = 40;
/** 고양이 마실: 쉬는 틱 수, 쓰다듬는 틱 수, 걸음 속도(px/틱). */
const CAT_VISIT_PERIOD = 1500;
const CAT_PET_TICKS = 260;
const CAT_SPEED_PX = 0.7;

/** 테이블 objectId → 그림 중심(손님이 남긴 동전을 놓을 자리). */
function tableCentersOf(mapDefinition) {
  const centers = new Map();
  for (const object of mapDefinition.objects ?? []) {
    if (object.kind === "TABLE") centers.set(object.objectId, { x: object.rect.x + object.rect.width / 2, y: object.rect.y + object.rect.height / 2 });
  }
  return centers;
}

/** r12-growth: 다섯 꼭지 별의 꼭짓점(poly 배열). */
function starPoints(cx, cy, outer, inner) {
  const points = [];
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    points.push(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
  }
  return points;
}

/**
 * r12-growth: 벽을 가로지르는 줄(타일 좌표 x0~x1, y, 가운데가 sag만큼 처진다). colors가 있으면 삼각 깃발,
 * bulbs면 따뜻한 전구가 달린다. 픽셀 그림처럼 1px 점으로 줄을 긋는다.
 */
function drawGarland({ x0, x1, y, sag = 0.3, colors = null, bulbs = false }) {
  const graphics = new PIXI.Graphics();
  graphics.label = bulbs ? "renown-bulbs" : "renown-garland";
  const left = Math.round(x0 * TILE_SIZE);
  const right = Math.round(x1 * TILE_SIZE);
  const top = y * TILE_SIZE;
  const dip = sag * TILE_SIZE;
  const span = Math.max(1, right - left);
  const yAt = (x) => {
    const u = (x - left) / span;
    return Math.round(top + dip * 4 * u * (1 - u));
  };
  for (let x = left; x <= right; x += 1) graphics.rect(x, yAt(x), 1, 1).fill({ color: 0x3a2414 });
  // 양 끝 못
  for (const x of [left, right]) graphics.rect(x - 1, yAt(x) - 1, 3, 3).fill({ color: 0x2a1712 }).rect(x, yAt(x) - 1, 1, 1).fill({ color: 0xc9a46a });
  if (colors?.length) {
    let index = 0;
    for (let x = left + 6; x <= right - 5; x += 10) {
      const yy = yAt(x);
      const color = colors[index % colors.length];
      graphics.poly([x - 5, yy, x + 5, yy, x, yy + 12]).fill({ color: 0x2a1712 });
      graphics.poly([x - 4, yy + 1, x + 4, yy + 1, x, yy + 10]).fill({ color });
      graphics.rect(x - 3, yy + 1, 3, 1).fill({ color: 0xffffff, alpha: 0.4 });
      graphics.rect(x, yy + 7, 1, 2).fill({ color: 0x000000, alpha: 0.18 });
      index += 1;
    }
  }
  if (bulbs) {
    for (let x = left + 5; x <= right - 4; x += 9) {
      const yy = yAt(x);
      graphics.circle(x, yy + 4, 5).fill({ color: 0xffc860, alpha: 0.18 });
      graphics.rect(x - 1, yy + 1, 3, 1).fill({ color: 0x2a1712 });
      graphics.rect(x - 2, yy + 2, 5, 4).fill({ color: 0xffd98a });
      graphics.rect(x - 1, yy + 6, 3, 1).fill({ color: 0xffc860 });
      graphics.rect(x - 1, yy + 3, 1, 1).fill({ color: 0xfffbe8 });
    }
  }
  return graphics;
}

/** r12-growth: 벽난로 굴뚝에 거는 명성 현판(나무 방패에 금테·금별, Graphics). x는 타일 가운데, y는 위 끝. */
function drawRenownPlaque({ x, y }) {
  const cx = Math.round(x * TILE_SIZE);
  const top = Math.round(y * TILE_SIZE);
  const graphics = new PIXI.Graphics();
  graphics.label = "renown-plaque";
  graphics.poly([cx - 9, top, cx + 9, top, cx + 9, top + 10, cx, top + 16, cx - 9, top + 10]).fill({ color: 0x2a1712 });
  graphics.poly([cx - 8, top + 1, cx + 8, top + 1, cx + 8, top + 9, cx, top + 15, cx - 8, top + 9]).fill({ color: 0xe2b448 });
  graphics.poly([cx - 6, top + 3, cx + 6, top + 3, cx + 6, top + 8, cx, top + 12, cx - 6, top + 8]).fill({ color: 0x7a3a22 });
  graphics.poly(starPoints(cx, top + 7, 4.2, 1.8)).fill({ color: 0xffe07a });
  graphics.rect(cx - 1, top + 5, 1, 1).fill({ color: 0xffffff });
  return graphics;
}

/** 타일 좌표 → 0~1 결정적 값. 바닥 변형을 고를 때만 쓴다(표시 전용, 게임 판정과 무관). */
function tileHash(x, y) {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Task 32 — design.md 11.1. `CanvasScene`이 `PrototypeHubAdapter`에 제공하던 `scene.canvas`,
 * asset load lifecycle, `render(snapshot)` 주입 경계를 대체한다. 고정 container 순서(ground/
 * below → shadow → entity → above → overlay → vfx → world HUD)를 유지하고, PixiJS Ticker나
 * RAF timestamp를 gameplay 판정에 쓰지 않는다 — render()는 매 프레임 호출자(PrototypeHubAdapter
 * .step())가 넘겨주는 snapshot만 읽는 pure presentation 함수다.
 */
export class PixiWorldRenderer {
  constructor({ canvas, assetBaseUrl }) {
    if (!canvas) throw new TypeError("PixiWorldRenderer에는 canvas가 필요합니다.");
    this._canvas = canvas;
    this._assetBaseUrl = assetBaseUrl;
    this._assetLoader = new AssetLoader({ baseUrl: assetBaseUrl });
    this._resourceOwner = new PixiResourceOwner();
    this._app = null;
    this._ready = false;
    this._readyPromise = null;

    this._containers = {};
    this._textures = new Map();
    this._entitySprites = new Map();
    // r12: 캐릭터(주인장·손님) 뒤에 까는 어두운 1px 윤곽. key → 같은 그림을 검게 칠한 스프라이트 넷.
    this._outlineSprites = new Map();
    // r12: 앉는 자리(타일 "x,y") → 의자 앉는 면 높이(px). 앉은 손님을 의자 높이에 맞춰 그린다.
    this._seatTops = new Map();
    this._guestViews = [];
    this._vfxSprites = new Map();
    this._coins = [];
    this._carriedDishSprite = null;
    this._stationFx = null;
    this._hintPointer = null;
    this._floorTiles = [];
    this._propSprites = [];
    this._zoneMarkerSprites = [];
    this._lights = [];
    this._lightLayer = null;
    this._lightmap = null;
    this._ambience = null;
    this._daylightT = null;
    this._daylightState = sampleDaylight(DAYLIGHT.AFTERNOON);
    this._animatedProps = [];
    this._guestLife = new Map();
    // QA 가게 사진(store-showcase): "all"이면 앉은 손님 모두, "kinds"면 특별한 손님(평론가·일행·급한 손님·단골)만
    // 버릇을 가장 알아보기 쉬운 순간에 멈춰 보여 준다. 느린 캡처 렌더러에서도 사진에 버릇이 담기게 한다. 표시 전용.
    this.qaShowHabits = false;
    this.qaShapeAgeHold = null;
    this._decorFoci = [];
    this._admire = null;
    this._renderTick = 0;
    this._calm = false;
    this._orderMarkers = new Map();
    this._lastSpeechTick = -Infinity;
    // 식당 성장(산 시설·장식). 표시 전용 기억이다.
    this._seatSprites = [];
    this._hideableProps = new Map();
    this._growthSprites = [];
    this._growthLights = [];
    this._growthKey = null;
    this._growthKnown = null;
    this._growthReveals = [];
    this._growthPending = [];
    this._growthNames = null;
    this._revealLabels = [];
    this._revealLooks = [];
    this._look = { x: 0, y: 0, weight: 0 };
    this._sparkles = [];
    this._viewport = Object.freeze({ width: LOGICAL_SIZE, height: LOGICAL_SIZE });
    this._resolution = 1;
    this._worldSize = null;
    this._resizeObserver = null;
    this._layoutKey = "";
  }

  /** camera/InputTransform가 쓰는 현재 logical viewport(정수). 창 크기에 따라 바뀐다. */
  get viewport() {
    return this._viewport;
  }

  get canvas() {
    return this._canvas;
  }

  get ready() {
    return this._ready;
  }

  /** CanvasScene.loadSprite()와 같은 이름의 호환 진입점 — Application init + 텍스처 로드가 끝나면 resolve된다. */
  loadSprite() {
    if (!this._readyPromise) this._readyPromise = this._init();
    return this._readyPromise;
  }

  async _init() {
    const assetReadiness = await this._assetLoader.prepare(REQUIRED_ASSET_IDS);
    this._app = new PIXI.Application();
    const initPromise = this._app.init({
      canvas: this._canvas,
      width: LOGICAL_SIZE,
      height: LOGICAL_SIZE,
      backgroundColor: 0x11131a,
      antialias: false,
      resolution: 1,
      autoDensity: false,
      preference: "webgl",
      hello: false,
      // 제출 영상용 스크린 캡처가 WebGL 버퍼를 그대로 읽을 수 있게 유지한다(작은 성능 비용).
      preserveDrawingBuffer: true,
    });
    // WebGL/context negotiation이 막히는 환경(예: GPU 비활성 headless 브라우저)에서도 무한
    // 대기하지 않고 진단 가능한 에러로 실패하게 한다 — 조용히 영원히 멈추는 것보다 낫다.
    const timeoutMs = 8000;
    let timeoutHandle;
    const timeout = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error(`PIXI_INIT_TIMEOUT_${timeoutMs}MS`)), timeoutMs);
    });
    try {
      await Promise.race([initPromise, timeout]);
    } catch (error) {
      this._resourceOwner.destroy(this._app);
      this._app = null;
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
    }
    PIXI.TextureSource.defaultOptions.scaleMode = "nearest";

    const stage = this._app.stage;
    const order = ["tileGround", "tileBelow", "shadow", "entity", "above", "overlay", "vfx", "worldHud"];
    for (const name of order) {
      const container = new PIXI.Container();
      container.label = name;
      this._resourceOwner.track(container);
      stage.addChild(container);
      this._containers[name] = container;
    }

    try {
      await this._loadCoreTextures();
    } catch (error) {
      this._resourceOwner.destroy(this._app);
      this._app = null;
      throw error;
    }
    this._ready = true;
    const playerTexture = this._textures.get(PLAYER_SHEET.texturePath);
    return {
      ready: true,
      requiredAssetCount: assetReadiness.requiredCount,
      width: playerTexture?.source?.width ?? PLAYER_SHEET.frameWidth * PLAYER_SHEET.walkColumnCount,
      height: playerTexture?.source?.height ?? PLAYER_SHEET.frameHeight * PLAYER_SHEET.directionRowOrder.length,
    };
  }

  async _loadTexture(relativePath) {
    if (this._textures.has(relativePath)) return this._textures.get(relativePath);
    const url = new URL(relativePath, this._assetBaseUrl).href;
    const texture = await PIXI.Assets.load({ src: url, data: { scaleMode: "nearest" } });
    texture.source.scaleMode = "nearest";
    this._resourceOwner.acquireTexture(url, texture);
    this._textures.set(relativePath, texture);
    return texture;
  }

  async _loadCoreTextures() {
    await Promise.all([
      this._loadTexture("assets/generated/world/floor-wood.png"),
      this._loadTexture("assets/generated/world/wall-stone.png"),
      this._loadTexture("assets/generated/world/board.png"),
      this._loadTexture("assets/generated/world/stove.png"),
      this._loadTexture("assets/generated/world/counter.png"),
      this._loadTexture("assets/generated/world/storage.png"),
      this._loadTexture("assets/generated/world/table.png"),
      this._loadTexture(PLAYER_SHEET.texturePath),
      ...Object.values(GUEST_ARCHETYPE_TEXTURE).map((path) => this._loadTexture(path)),
      ...Object.values(VFX_TEXTURE_PATH).map((path) => this._loadTexture(path)),
      ...Object.values(HUD_ICON_PATH).map((path) => this._loadTexture(path)),
      ...Object.values(RECIPE_TEXTURE_PATH).map((path) => this._loadTexture(path)),
      ...ALL_ART_PATHS.map((path) => this._loadTexture(path)),
    ]);
    this._buildVignette();
    this._observeHost();
  }

  /** 화면 가장자리 어둡게 — 카메라와 함께 움직이지 않도록 worldHud(화면 좌표)에 둔다. */
  _buildVignette() {
    const texture = this._textures.get(ART_PATH.vignette);
    if (!texture) return;
    const vignette = new PIXI.Sprite(texture);
    vignette.label = "vignette";
    vignette.width = this._viewport.width;
    vignette.height = this._viewport.height;
    this._vignette = vignette;
    this._containers.worldHud.addChild(vignette);
  }

  /** 캔버스를 감싼 영역 크기를 지켜보다가 바뀌면 다시 맞춘다. 브라우저가 아니면 아무것도 안 한다. */
  _observeHost() {
    const view = this._canvas.ownerDocument?.defaultView;
    const host = this._layoutHost();
    if (!host || typeof view?.ResizeObserver !== "function") return;
    this._resizeObserver = new view.ResizeObserver(() => this.resize());
    this._resizeObserver.observe(host);
  }

  _layoutHost() {
    return this._canvas.closest?.("[data-stage-host]") ?? null;
  }

  /**
   * 표시 영역에 맞춰 logical viewport·렌더 해상도·CSS 크기를 다시 정한다. 화면 표시만 바뀌고
   * 게임 상태는 건드리지 않는다. 영역이 없으면(숨김 화면, node) 기존 크기를 유지한다.
   */
  resize() {
    if (!this._ready || !this._app?.renderer) return false;
    const host = this._layoutHost();
    const view = this._canvas.ownerDocument?.defaultView;
    const world = this._worldSize ?? { width: LOGICAL_SIZE, height: LOGICAL_SIZE };
    let fit = null;
    if (host && view) {
      const style = view.getComputedStyle(host);
      const width = host.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
      const height = host.clientHeight - parseFloat(style.paddingTop || "0") - parseFloat(style.paddingBottom || "0");
      if (width > 0 && height > 0) {
        fit = fitViewportToHost({
          hostWidthPx: width,
          hostHeightPx: height,
          devicePixelRatio: view.devicePixelRatio,
          worldWidth: world.width,
          worldHeight: world.height,
        });
      }
    }
    const viewport = fit?.viewport ?? this._viewport;
    const resolution = fit?.resolution ?? this._resolution;
    const key = `${viewport.width}x${viewport.height}@${resolution}:${fit?.cssWidth ?? ""}x${fit?.cssHeight ?? ""}`;
    if (key === this._layoutKey) return true;
    this._layoutKey = key;
    this._viewport = Object.freeze({ width: viewport.width, height: viewport.height });
    this._resolution = resolution;
    this._app.renderer.resize(viewport.width, viewport.height, resolution);
    if (fit) {
      this._canvas.style.width = `${fit.cssWidth}px`;
      this._canvas.style.height = `${fit.cssHeight}px`;
      this._canvas.dataset.zoom = fit.integerZoom ? "integer" : "fractional";
    }
    if (this._vignette) {
      this._vignette.width = viewport.width;
      this._vignette.height = viewport.height;
    }
    return true;
  }

  _frameTexture(relativePath) {
    const base = this._textures.get(relativePath);
    if (!base) throw new Error(`필수 Pixi texture가 준비되지 않았습니다: ${relativePath}`);
    return new PIXI.Texture({ source: base.source });
  }

  /** map이 바뀔 때 한 번만 호출한다 — 바닥/벽/고정 소품은 매 프레임 다시 그리지 않는다. */
  setMapDefinition(mapDefinition) {
    if (!this._ready) return;
    for (const sprite of this._floorTiles) sprite.destroy();
    this._floorTiles = [];
    for (const sprite of this._propSprites) sprite.destroy();
    this._propSprites = [];
    for (const sprite of this._zoneMarkerSprites) sprite.destroy();
    this._zoneMarkerSprites = [];
    this._clearGrowth();
    this._seatSprites = [];
    this._seatTops.clear();
    this._hideableProps = new Map();
    this._containers.tileGround.removeChildren();
    this._containers.above.removeChildren();

    this._containers.tileBelow.removeChildren();
    this._lights = [];
    this._animatedProps = [];
    this._ambience?.destroy();
    this._destroyLightmap();
    this._tableCenters = tableCentersOf(mapDefinition);
    this._buildGround(mapDefinition);
    this._buildDecor(mapDefinition);

    const fixtureTextureByKind = {
      BOARD: "assets/generated/world/board.png",
      STOVE: "assets/generated/world/stove.png",
      COUNTER: "assets/generated/world/counter.png",
      STORAGE: "assets/generated/world/storage.png",
      TABLE: "assets/generated/world/table.png",
    };
    const markerTexture = this._textures.get(HUD_ICON_PATH["world.interaction_marker"]);
    let stoveMarker = null;
    const tableShadows = [];
    for (const object of mapDefinition.objects ?? []) {
      const relativePath = fixtureTextureByKind[object.kind];
      const texture = relativePath ? this._textures.get(relativePath) : null;
      if (!texture) continue;
      const sprite = new PIXI.Sprite(texture);
      sprite.anchor.set(0.5, 0.8);
      const scale = (TILE_SIZE * 1.6) / Math.max(texture.width, texture.height);
      sprite.scale.set(scale);
      sprite.x = object.rect.x + object.rect.width / 2;
      sprite.y = object.rect.y + object.rect.height / 2;
      this._containers.above.addChild(sprite);
      this._propSprites.push(sprite);

      if (markerTexture && object.kind !== "TABLE") {
        const marker = new PIXI.Sprite(markerTexture);
        marker.anchor.set(0.5, 1);
        marker.width = 18;
        marker.height = 18;
        marker.x = object.rect.x + object.rect.width / 2;
        marker.y = object.rect.y - 3;
        this._containers.overlay.addChild(marker);
        this._zoneMarkerSprites.push(marker);
        if (object.kind === "STOVE") stoveMarker = marker;
      }
      // r13-light: 탁자·설비 밑 접지 그림자. 그림 바닥(약 y+8.6)보다 조금 위에 두어 아래·옆으로만 비어져 나온다.
      tableShadows.push(object.kind === "TABLE"
        ? { x: sprite.x, y: sprite.y + 8, rx: 28, ry: 7, alpha: 0.66 }
        : { x: sprite.x, y: sprite.y + 8, rx: 26, ry: 6, alpha: 0.62 });
      if (object.kind === "TABLE") {
        const dressing = TABLE_DRESSING[object.objectId] ?? { items: [], candle: true };
        this._dressTable(object, dressing.items ?? []);
        // 테이블 그림에 촛불이 이미 그려져 있으므로 촛불 그림은 더하지 않고 그 자리에 빛만 둔다.
        // 차림마다 밝기를 조금 달리해 홀 전체가 같은 빛으로 반복되지 않게 한다.
        const { color, radius, strength } = DECOR.candleLight;
        this._addLight({
          x: (object.rect.x + object.rect.width / 2 - 5) / TILE_SIZE,
          y: (object.rect.y + object.rect.height / 2 - 22) / TILE_SIZE,
          color,
          radius: dressing.candle ? radius : radius * 0.8,
          strength: dressing.candle ? strength : strength * 0.7,
        });
      }
    }
    // 조명은 테이블·설비보다 위에서 더하기 혼합으로 밝힌다. 무대(stage) 컨테이너 순서 계약을
    // 바꾸지 않으려고 above 컨테이너 안의 마지막 자식으로 둔다.
    this._worldSize = { width: mapDefinition.width * (mapDefinition.tileSize ?? TILE_SIZE), height: mapDefinition.height * (mapDefinition.tileSize ?? TILE_SIZE) };
    this._buildLightmap(this._worldSize);
    this._bindStationFx(mapDefinition, stoveMarker);
    this._lightLayer = new PIXI.Container();
    this._lightLayer.label = "lights";
    for (const light of this._lights) this._lightLayer.addChild(light.sprite);
    this._containers.above.addChild(this._lightLayer);
    this._buildAmbience(tableShadows);
    // 맵을 다시 깔면 산 것도 다시 놓는다(반짝임 없이). 다음 render가 목록을 다시 맞춘다.
    this._growthKey = null;

    this._layoutKey = "";
    this.resize();
  }

  /**
   * 방의 공기(ambience.js): 창의 하늘·빛줄기·먼지, 가구와 캐릭터 그림자, 벽난로 불티, 냄비 김.
   * 창과 벽난로 위치는 꾸밈 배치(world-decor.js)에서 읽는다.
   */
  _buildAmbience(tableShadows) {
    if (!this._ambience) this._ambience = new RoomAmbience({ glowTexture: this._textures.get(ART_PATH.glow) ?? null });
    const windows = DECOR.wall.filter((item) => item.art === "window").map((item) => ({ x: Math.round(item.x * TILE_SIZE), y: 0 }));
    const fireplace = (DECOR.solid ?? []).find((item) => item.art === "fireplace");
    const hearth = fireplace ? { x: Math.round(fireplace.x * TILE_SIZE), y: Math.round(fireplace.footY * TILE_SIZE) - 16 } : null;
    // 손님이 구경하는 곳: 벽난로와 손님 입구(표시 전용).
    this._fireplacePoint = hearth;
    const door = (DECOR.doors ?? [])[0];
    this._doorPoint = door ? { x: Math.round((door.x + 0.5) * TILE_SIZE), y: Math.round(door.y * TILE_SIZE) } : null;
    this._hearthLight = hearth
      ? this._lights.filter((light) => light.pulse).sort((a, b) =>
        Math.hypot(a.sprite.x - hearth.x, a.sprite.y - hearth.y) - Math.hypot(b.sprite.x - hearth.x, b.sprite.y - hearth.y))[0] ?? null
      : null;
    const furniture = [...tableShadows];
    for (const item of DECOR.floor) {
      const size = PROP_SHADOW[item.art];
      if (!size || item.flat) continue;
      furniture.push({ x: item.x * TILE_SIZE + 16, y: item.y * TILE_SIZE + TILE_SIZE - 1, rx: size[0], ry: size[1] });
    }
    for (const item of DECOR.solid ?? []) {
      // 감출 수 있는 가구(id)는 가구와 함께 사라지도록 _placeSolid가 따로 그린다.
      if (item.id) continue;
      const size = PROP_SHADOW[item.art];
      if (!size) continue;
      furniture.push({ x: item.x * TILE_SIZE, y: item.footY * TILE_SIZE - 1, rx: size[0], ry: size[1] });
    }
    this._ambience.build({
      containers: this._containers,
      lightmap: this._lightmap ? { scene: this._lightmap.scene, downscale: LIGHTMAP_DOWNSCALE } : null,
      windows,
      hearth,
      furniture,
      worldSize: this._worldSize,
    });
  }

  /** 하루 중 위치(0..1)를 천천히 따라간다. 단계가 바뀌어도 빛이 툭 바뀌지 않게 한다. */
  _syncDaylight(target) {
    if (Number.isFinite(target)) {
      if (this._daylightT === null) this._daylightT = target;
      else this._daylightT += (target - this._daylightT) * 0.05;
    }
    const state = sampleDaylight(this._daylightT ?? DAYLIGHT.AFTERNOON);
    this._daylightState = state;
    if (this._lightmap?.ambient) this._lightmap.ambient.tint = state.ambient;
    if (this._vignette) this._vignette.alpha = state.vignette;
    return state;
  }

  /** 화로가 일하는 모습·보관고 재고 표시(station-fx.js). 화로 조명은 화로 칸에 가장 가까운 빛이다. */
  _bindStationFx(mapDefinition, stoveMarker) {
    if (!this._stationFx) {
      // r11-craft: 보관고 재료 아이콘·냄비로 날아가는 재료·화로 위 요리 아이콘은 쓸 때 불러온다(이미 있는 아이콘 그림).
      const pending = new Set();
      const failed = new Set();
      const textureFor = (path) => {
        const held = this._textures.get(path);
        if (held || pending.has(path) || failed.has(path) || !this._app) return held ?? null;
        pending.add(path);
        this._loadTexture(path).catch(() => failed.add(path)).finally(() => pending.delete(path));
        return null;
      };
      this._stationFx = new StationFx({ container: this._containers.overlay, glowTexture: this._textures.get(ART_PATH.glow) ?? null, textureFor });
    }
    const stoveZone = (mapDefinition.zones ?? []).find((zone) => zone.semantic === "stove");
    let stoveLight = null;
    if (stoveZone) {
      const cx = stoveZone.rect.x + stoveZone.rect.width / 2;
      const cy = stoveZone.rect.y + stoveZone.rect.height / 2;
      let best = 64;
      for (const light of this._lights) {
        const distance = Math.hypot(light.sprite.x - cx, light.sprite.y - cy);
        if (distance < best) {
          best = distance;
          stoveLight = light;
        }
      }
    }
    this._stationFx.bindStove({ light: stoveLight, marker: stoveMarker });
  }

  _tileSprite(texturePath, x, y) {
    const texture = this._textures.get(texturePath);
    if (!texture) return null;
    const sprite = new PIXI.Sprite(texture);
    sprite.x = x;
    sprite.y = y;
    this._containers.tileGround.addChild(sprite);
    this._floorTiles.push(sprite);
    return sprite;
  }

  /** 바닥(나무/주방 돌), 위쪽 벽 정면, 나머지 벽 윗면과 바닥 쪽 테두리, 벽 그림자. */
  _buildGround(mapDefinition) {
    const { width, height } = mapDefinition;
    const blockedAt = (x, y) => x < 0 || y < 0 || x >= width || y >= height || mapDefinition.layers.collision[y * width + x] === 1;
    const edges = new PIXI.Graphics();
    const shadow = new PIXI.Graphics();
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        const pick = tileHash(x, y);
        if (!blockedAt(x, y)) {
          const inKitchen = x >= KITCHEN_TILES.x0 && x <= KITCHEN_TILES.x1 && y >= KITCHEN_TILES.y0 && y <= KITCHEN_TILES.y1;
          const variants = inKitchen ? ART_PATH.floorStone : ART_PATH.floorWood;
          const tile = this._tileSprite(variants[Math.floor(pick * variants.length)], px, py);
          if (tile) tile.tint = inKitchen ? SURFACE_TINT.stone : SURFACE_TINT.wood;
          continue;
        }
        // 위쪽 벽(아래가 바닥인 0행)은 정면을 보여주고, 나머지 벽은 위에서 본 윗면을 그린다.
        if (y === 0 && x > 0 && x < width - 1) {
          const face = this._tileSprite(ART_PATH.wallFace[Math.floor(pick * ART_PATH.wallFace.length)], px, py);
          if (face) face.tint = SURFACE_TINT.wallFace;
          continue;
        }
        const cap = this._tileSprite(ART_PATH.wallCap, px, py);
        if (cap) cap.tint = SURFACE_TINT.wallCap;
        const rim = 0x463a44;
        if (!blockedAt(x + 1, y)) edges.rect(px + TILE_SIZE - 3, py, 3, TILE_SIZE).fill(rim);
        if (!blockedAt(x - 1, y)) edges.rect(px, py, 3, TILE_SIZE).fill(rim);
        if (!blockedAt(x, y - 1)) edges.rect(px, py, TILE_SIZE, 3).fill(rim);
        if (!blockedAt(x, y + 1)) edges.rect(px, py + TILE_SIZE - 3, TILE_SIZE, 3).fill(rim);
      }
    }
    // 위쪽 벽 아래로 드리우는 그림자, 양옆 벽 옆 그림자 (몇 줄을 점점 옅게).
    for (let step = 0; step < 6; step += 1) {
      const alpha = 0.34 * (1 - step / 6);
      shadow.rect(TILE_SIZE, TILE_SIZE + step * 2, (width - 2) * TILE_SIZE, 2).fill({ color: 0x000000, alpha });
      shadow.rect(TILE_SIZE + step * 2, TILE_SIZE, 2, (height - 2) * TILE_SIZE).fill({ color: 0x000000, alpha: alpha * 0.6 });
      shadow.rect((width - 1) * TILE_SIZE - (step + 1) * 2, TILE_SIZE, 2, (height - 2) * TILE_SIZE).fill({ color: 0x000000, alpha: alpha * 0.6 });
    }
    const wear = new PIXI.Graphics();
    wear.label = "floor-wear";
    this._drawFloorWear(wear, mapDefinition, blockedAt);
    this._drawFloorClutter(wear);
    const walls = new PIXI.Graphics();
    this._drawWallTops(walls, mapDefinition, blockedAt);
    // 갓돌 색은 wall-face 그림에서 따왔으므로 정면 벽과 같은 따뜻한 tint를 입힌다.
    walls.tint = SURFACE_TINT.wallFace;
    // 주방 돌바닥과 홀 나무 바닥 사이 문턱: 어두운 줄 위에 밝은 줄 하나.
    const trim = new PIXI.Graphics();
    const kx = (KITCHEN_TILES.x1 + 1) * TILE_SIZE;
    const ky = (KITCHEN_TILES.y1 + 1) * TILE_SIZE;
    const kTop = KITCHEN_TILES.y0 * TILE_SIZE;
    const kLeft = KITCHEN_TILES.x0 * TILE_SIZE;
    trim.rect(kx - 2, kTop, 4, ky - kTop + 2).fill(0x2a2026);
    trim.rect(kLeft, ky - 2, kx - kLeft + 2, 4).fill(0x2a2026);
    trim.rect(kx + 2, kTop, 1, ky - kTop + 3).fill({ color: 0x9a7a52, alpha: 0.7 });
    trim.rect(kLeft, ky + 2, kx - kLeft + 3, 1).fill({ color: 0x9a7a52, alpha: 0.7 });
    this._containers.tileGround.addChild(wear, edges, walls, shadow, trim);
    this._floorTiles.push(trim);
    this._floorTiles.push(wear, edges, walls, shadow);
  }

  /**
   * 홀 나무 바닥의 결: 판자 이음매를 엇갈려 더 긋고 판자마다 색을 조금 달리한다. 옹이와 못 자국,
   * 늘 밟는 길(FLOOR_WEAR)의 닳아 밝아진 자리와 긁힌 자국도 그린다. 바닥 타일 그림은 판자가 타일
   * 경계를 그대로 넘어가 넓은 바닥이 한 장처럼 보이기 때문이다. tileHash로 고르므로 늘 같은 모습이다.
   * 판자 높이는 floor-wood 그림과 같은 8px(이음 줄은 각 판자 마지막 줄)이다.
   */
  _drawFloorWear(graphics, mapDefinition, blockedAt) {
    const { width, height } = mapDefinition;
    const inKitchen = (x, y) => x >= KITCHEN_TILES.x0 && x <= KITCHEN_TILES.x1 && y >= KITCHEN_TILES.y0 && y <= KITCHEN_TILES.y1;
    const isWood = (x, y) => !blockedAt(x, y) && !inKitchen(x, y);
    const JOINT = 0x24150c;
    const PLANK = 8;
    // 1) 판자 줄마다 판자를 끊어 이음매를 긋고, 몇 장은 어둡게·밝게 칠한다.
    for (let y = 0; y < height; y += 1) {
      for (let row = 0; row < 4; row += 1) {
        const py = y * TILE_SIZE + row * PLANK;
        // 판자 길이 24~88px. 이음매 위치는 줄마다 엇갈린다.
        let pos = Math.floor(tileHash(row * 7 + 3, y * 13 + 1) * 4) * 8 + 4;
        let index = 0;
        while (pos < width * TILE_SIZE) {
          const length = 24 + Math.floor(tileHash(index * 3 + row, y * 5 + 17) * 5) * 16;
          const end = pos + length;
          const startTile = Math.floor(pos / TILE_SIZE);
          if (isWood(startTile, y)) {
            graphics.rect(pos, py, 1, PLANK - 1).fill({ color: JOINT, alpha: 0.75 });
            graphics.rect(pos + 1, py, 1, PLANK - 1).fill({ color: 0xc89a66, alpha: 0.18 });
            // 이음매 옆 못 두 개
            if (tileHash(startTile + 41, y * 4 + row) < 0.55) {
              graphics.rect(pos + 2, py + 1, 1, 1).fill({ color: JOINT, alpha: 0.6 });
              graphics.rect(pos + 2, py + PLANK - 3, 1, 1).fill({ color: JOINT, alpha: 0.6 });
            }
          }
          const tone = tileHash(pos + 7, py + 11);
          for (let tx = startTile; tx * TILE_SIZE < end; tx += 1) {
            if (!isWood(tx, y)) continue;
            const left = Math.max(pos + 1, tx * TILE_SIZE);
            const right = Math.min(end, (tx + 1) * TILE_SIZE);
            if (right <= left) continue;
            if (tone < 0.2) graphics.rect(left, py, right - left, PLANK - 1).fill({ color: 0x1c0e06, alpha: 0.12 });
            else if (tone > 0.84) graphics.rect(left, py, right - left, PLANK - 1).fill({ color: 0xffd8a0, alpha: 0.07 });
          }
          pos = end;
          index += 1;
        }
      }
    }
    // 2) 옹이(진한 타원 + 밝은 테)와 결 따라 난 짧은 금
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!isWood(x, y)) continue;
        const pick = tileHash(x + 101, y + 57);
        if (pick < 0.16) {
          const row = Math.floor(tileHash(x + 5, y + 9) * 4);
          const kx = x * TILE_SIZE + 4 + Math.floor(tileHash(x + 9, y + 3) * 22);
          const ky = y * TILE_SIZE + row * PLANK + 2;
          graphics.rect(kx - 1, ky, 5, 3).fill({ color: 0xa87a4a, alpha: 0.25 });
          graphics.rect(kx, ky + 1, 3, 1).fill({ color: 0x2a170c, alpha: 0.7 });
          graphics.rect(kx + 1, ky, 1, 3).fill({ color: 0x2a170c, alpha: 0.45 });
        } else if (pick > 0.9) {
          const row = Math.floor(tileHash(x + 15, y + 2) * 4);
          const gx = x * TILE_SIZE + 3 + Math.floor(tileHash(x + 2, y + 31) * 16);
          graphics.rect(gx, y * TILE_SIZE + row * PLANK + 3, 6 + Math.floor(pick * 8), 1).fill({ color: 0x2a170c, alpha: 0.35 });
        }
      }
    }
    // 3) 늘 밟는 길: 가장자리는 옅게, 가운데는 조금 더 밝게. 그 위에 신발에 긁힌 자국.
    for (const lane of FLOOR_WEAR) {
      const x0 = lane.x0 * TILE_SIZE;
      const y0 = lane.y0 * TILE_SIZE;
      const w = (lane.x1 - lane.x0 + 1) * TILE_SIZE;
      const h = (lane.y1 - lane.y0 + 1) * TILE_SIZE;
      graphics.rect(x0 - 6, y0 - 6, w + 12, h + 12).fill({ color: 0xffe0b0, alpha: 0.025 });
      graphics.rect(x0 + 2, y0 + 2, w - 4, h - 4).fill({ color: 0xffe0b0, alpha: 0.045 });
      for (let ty = lane.y0; ty <= lane.y1; ty += 1) {
        for (let tx = lane.x0; tx <= lane.x1; tx += 1) {
          if (!isWood(tx, ty)) continue;
          for (let n = 0; n < 2; n += 1) {
            const pick = tileHash(tx * 5 + n + 300, ty * 3 + 77);
            if (pick > 0.6) continue;
            const sx = tx * TILE_SIZE + Math.floor(tileHash(tx + n, ty + 200) * 26);
            const sy = ty * TILE_SIZE + Math.floor(tileHash(tx + 200, ty + n) * 30);
            graphics.rect(sx, sy, 3 + Math.floor(pick * 6), 1).fill({ color: 0x2a170c, alpha: 0.22 });
          }
        }
      }
    }
  }

  /**
   * 바닥의 생활 흔적(FLOOR_CLUTTER): 빵부스러기, 지푸라기, 엎지른 술 자국, 견과 껍질, 동전, 채소 껍질.
   * 몇 px짜리 점·선이라 길을 막지 않고, 넓은 빈 바닥이 막 닦은 판자처럼 보이지 않게 한다. tileHash로 골라 늘 같다.
   */
  _drawFloorClutter(graphics) {
    const dot = (x, y, w, h, color, alpha = 1) => graphics.rect(Math.round(x), Math.round(y), w, h).fill({ color, alpha });
    FLOOR_CLUTTER.forEach((spot, index) => {
      const cx = spot.x * TILE_SIZE;
      const cy = spot.y * TILE_SIZE;
      const r = (n) => tileHash(index * 11 + n, n * 7 + 3);
      switch (spot.kind) {
        case "crumbs":
          for (let n = 0; n < 6; n += 1) dot(cx + (r(n) - 0.5) * 14, cy + (r(n + 9) - 0.5) * 8, r(n + 20) > 0.7 ? 2 : 1, 1, n % 2 ? 0xd9a35c : 0xb27a3e, 0.85);
          break;
        case "straw":
          for (let n = 0; n < 4; n += 1) {
            const len = 4 + Math.floor(r(n) * 5);
            const sx = cx + (r(n + 4) - 0.5) * 12;
            const sy = cy + (r(n + 8) - 0.5) * 8;
            const slope = r(n + 12) > 0.5 ? 1 : -1;
            for (let k = 0; k < len; k += 1) dot(sx + k, sy + Math.floor(k / 3) * slope, 1, 1, k % 3 ? 0xd8b25a : 0xa8823a, 0.8);
          }
          break;
        case "stain":
          // 엎지른 술: 바닥보다 어두운 얼룩 위에 작은 반사광 한 점.
          graphics.ellipse(cx, cy, 9, 3.5).fill({ color: 0x24120a, alpha: 0.28 });
          graphics.ellipse(cx + 5, cy + 1, 4, 2).fill({ color: 0x24120a, alpha: 0.22 });
          dot(cx - 3, cy - 1, 2, 1, 0xffd9a0, 0.35);
          break;
        case "shells":
          for (let n = 0; n < 4; n += 1) {
            const sx = cx + (r(n) - 0.5) * 12;
            const sy = cy + (r(n + 5) - 0.5) * 6;
            dot(sx, sy, 2, 2, 0x8a5a2e, 0.9);
            dot(sx, sy, 1, 1, 0xc89458, 0.9);
          }
          break;
        case "coin":
          dot(cx - 1, cy - 1, 3, 2, 0x7a4a12, 0.9);
          dot(cx - 1, cy - 2, 3, 2, 0xf0c040, 1);
          dot(cx - 1, cy - 2, 1, 1, 0xfff0a0, 1);
          break;
        case "peel":
          for (let n = 0; n < 3; n += 1) {
            const sx = cx + (r(n) - 0.5) * 10;
            const sy = cy + (r(n + 3) - 0.5) * 6;
            dot(sx, sy, 3, 1, n % 2 ? 0x9a6a2e : 0x7c8a3a, 0.85);
            dot(sx + 1, sy + 1, 2, 1, 0x5a4020, 0.5);
          }
          break;
        // r13-light: 주방 돌바닥의 생활 흔적 — 엎지른 밀가루와 물 빠지는 쇠 거름망.
        case "flour":
          graphics.ellipse(cx, cy, 8, 3).fill({ color: 0xf4ead2, alpha: 0.22 });
          for (let n = 0; n < 7; n += 1) dot(cx + (r(n) - 0.5) * 18, cy + (r(n + 9) - 0.5) * 7, r(n + 20) > 0.6 ? 2 : 1, 1, 0xfff6e0, 0.6);
          break;
        case "hatch":
          // 지하 저장고 뚜껑: 테두리 쇠띠, 판자 넷, 쇠 고리. 밟고 지나가는 바닥 그림이다.
          dot(cx - 12, cy - 8, 24, 16, 0x1c120c, 0.9);
          dot(cx - 11, cy - 7, 22, 14, 0x6e4a2c, 1);
          for (let n = 0; n < 4; n += 1) {
            dot(cx - 11 + n * 5.5, cy - 7, 1, 14, 0x3a2416, 0.8);
            dot(cx - 10 + n * 5.5, cy - 7, 3, 1, 0x8e6440, 0.9);
          }
          dot(cx - 11, cy - 4, 22, 2, 0x4a4038, 1);
          dot(cx - 11, cy + 3, 22, 2, 0x4a4038, 1);
          dot(cx - 11, cy - 4, 22, 1, 0x7a6a5a, 0.9);
          dot(cx - 11, cy + 3, 22, 1, 0x7a6a5a, 0.9);
          graphics.circle(cx + 6, cy, 2.5).stroke({ width: 1, color: 0x9a8a78, alpha: 0.95 });
          break;
        case "drain":
          dot(cx - 6, cy - 4, 12, 8, 0x1c120c, 0.8);
          dot(cx - 5, cy - 3, 10, 6, 0x4a4038, 1);
          for (let n = 0; n < 4; n += 1) dot(cx - 4 + n * 3, cy - 2, 1, 4, 0x140c08, 0.9);
          dot(cx - 5, cy - 3, 10, 1, 0x7a6a5a, 0.9);
          break;
        default:
          break;
      }
    });
  }

  /**
   * 양옆·아래 벽 윗면(벽 캡 타일)에 돌 갓돌과 나무 걸레받이를 그린다. 캡 타일만 있으면 홀 가장자리가
   * 빈 검은 띠처럼 보이므로, 위쪽 벽 정면과 같은 색의 돌 블록을 엇갈려 쌓고 바닥과 닿는 곳에 정면 벽의
   * 나무 판과 같은 색의 걸레받이를 둔다. 그림 파일 없이 Graphics로 그린다(색은 wall-face 그림에서 따왔다).
   */
  _drawWallTops(graphics, mapDefinition, blockedAt) {
    const { width, height } = mapDefinition;
    const STONE = { joint: 0x1f1a20, light: 0x5c4c53, mid: 0x493b42, dark: 0x3d3137, lit: 0x6a5960 };
    const WOOD = { light: 0x86603b, mid: 0x4a3020, dark: 0x2c1c12 };
    const SKIRT = 3;
    // 갓돌은 세 줄(홀 쪽부터 9·9·8px)로, 블록 길이 16px를 반 칸씩 엇갈려 쌓는다. 바깥 3px만 어두운
    // 캡으로 남아 벽 두께의 그림자 선이 된다.
    const COURSES = [
      { depth: 9, shift: 0, face: STONE.mid },
      { depth: 9, shift: 8, face: STONE.mid },
      { depth: 8, shift: 4, face: STONE.dark },
    ];
    const BLOCK = 16;
    // 벽 한 칸의 갓돌: along은 벽을 따라가는 축(x 또는 y), across는 홀에서 바깥으로 가는 축.
    // rect(a0, a1, c0, c1)는 따라가는 축 a0~a1, 가로지르는 축 c0~c1(홀 쪽 가장자리에서 잰 거리) 사각형이다.
    const drawStretch = (rect, along0, along1) => {
      rect(along0, along1, 0, SKIRT, WOOD.mid);
      rect(along0, along1, 0, 1, WOOD.light);
      rect(along0, along1, SKIRT - 1, SKIRT, WOOD.dark);
      let depth = SKIRT;
      COURSES.forEach((course, index) => {
        rect(along0, along1, depth, depth + course.depth, STONE.joint);
        for (let blockStart = Math.floor((along0 - course.shift) / BLOCK) * BLOCK + course.shift; blockStart < along1; blockStart += BLOCK) {
          const a0 = Math.max(along0, blockStart + 1);
          const a1 = Math.min(along1, blockStart + BLOCK);
          if (a1 - a0 < 1) continue;
          const c0 = depth + (index === 0 ? 0 : 1);
          const c1 = depth + course.depth - 1;
          rect(a0, a1, c0, c1, course.face);
          // 홀을 향한 모서리는 빛을 받아 밝고, 블록 끝은 조금 어둡다.
          rect(a0, a1, c0, c0 + 1, index === 0 ? STONE.lit : STONE.light);
          if (a1 - a0 > 2) rect(a1 - 1, a1, c0, c1, STONE.dark);
        }
        depth += course.depth;
      });
    };
    // 세로 벽(왼쪽 x=0, 오른쪽 x=width-1). 위쪽 벽 정면 높이(0행)부터 아래 벽 바로 위까지 잇는다.
    for (const [x, inward] of [[0, 1], [width - 1, -1]]) {
      const innerEdge = inward > 0 ? (x + 1) * TILE_SIZE : x * TILE_SIZE;
      const rect = (a0, a1, c0, c1, color) => {
        const left = inward > 0 ? innerEdge - c1 : innerEdge + c0;
        graphics.rect(left, a0, c1 - c0, a1 - a0).fill(color);
      };
      let runStart = 0;
      for (let y = 1; y <= height - 1; y += 1) {
        const open = y < height - 1 && !blockedAt(x + inward, y);
        if (open) continue;
        if (y > runStart) drawStretch(rect, runStart * TILE_SIZE, y * TILE_SIZE);
        runStart = y + 1;
      }
    }
    // 아래쪽 벽: 홀 쪽(위)에 걸레받이와 갓돌. 문 그림이 그 위를 덮는다.
    const innerEdge = (height - 1) * TILE_SIZE;
    const rect = (a0, a1, c0, c1, color) => graphics.rect(a0, innerEdge + c0, a1 - a0, c1 - c0).fill(color);
    drawStretch(rect, TILE_SIZE, (width - 1) * TILE_SIZE);
  }


  /** 러그·의자·벽 장식·바닥 소품·큰 가구·고양이·문, 그리고 조명 목록. */
  _buildDecor(mapDefinition) {
    // 러그 밑 그림자: 오른쪽·아래로 2px 어둡게 깔아 러그가 바닥 위에 놓인 천으로 읽히게 한다(타일 층, 러그 아래).
    const rugShadows = new PIXI.Graphics();
    rugShadows.label = "rug-shadows";
    for (const rug of RUGS) {
      const x = Math.round(rug.x * TILE_SIZE);
      const y = Math.round(rug.y * TILE_SIZE);
      if (rug.art === "rugRound") {
        rugShadows.ellipse(x + 49, y + 34, 47, 30).fill({ color: 0x140a06, alpha: 0.32 });
        continue;
      }
      const w = Math.max(2, Math.round((rug.width * TILE_SIZE) / 16)) * 16;
      const h = Math.max(2, Math.round((rug.height * TILE_SIZE) / 16)) * 16;
      rugShadows.rect(x + 2, y + 2, w, h).fill({ color: 0x140a06, alpha: 0.3 });
      rugShadows.rect(x + 1, y + h, w, 1).fill({ color: 0x140a06, alpha: 0.25 });
    }
    this._containers.tileGround.addChild(rugShadows);
    this._floorTiles.push(rugShadows);
    for (const rug of RUGS) {
      const texture = this._textures.get(ART_PATH[rug.art] ?? ART_PATH.rug);
      if (!texture) continue;
      const x = rug.x * TILE_SIZE;
      const y = rug.y * TILE_SIZE;
      if (rug.art === "rugRound") {
        // 둥근 러그는 늘리면 픽셀이 뭉개지므로 원본 크기(3×2칸) 그대로 깐다.
        const sprite = new PIXI.Sprite(texture);
        sprite.x = Math.round(x);
        sprite.y = Math.round(y);
        this._containers.tileBelow.addChild(sprite);
        this._propSprites.push(sprite);
        continue;
      }
      this._buildRug(texture, x, y, rug.width * TILE_SIZE, rug.height * TILE_SIZE, rug.tint);
      if (rug.id) this._hideableProps.set(rug.id, this._propSprites.at(-1));
    }
    // r13-light: 손님 의자 밑 접지 그림자. 의자와 같은 층(tileBelow)에서 의자보다 먼저 깔아 의자 다리를 덮지 않는다.
    const seatShadows = new PIXI.Graphics();
    seatShadows.label = "seat-shadows";
    this._containers.tileBelow.addChild(seatShadows);
    this._propSprites.push(seatShadows);
    for (const seat of mapDefinition.navigation?.seatPoints ?? []) {
      const art = seatArtFor(TABLE_DRESSING[seat.tableId], seat.seatId);
      const [srx, sry] = PROP_SHADOW[art] ?? PROP_SHADOW.chair;
      drawContactShadow(seatShadows, seat.tileX * TILE_SIZE + 16, seat.tileY * TILE_SIZE + TILE_SIZE + (art === "stool" ? -3 : 0), srx, sry, 0.6);
      const texture = this._textures.get(ART_PATH[art]);
      if (!texture) continue;
      const chair = new PIXI.Sprite(texture);
      chair.anchor.set(0.5, 1);
      // 의자 그림은 오른쪽(테이블 쪽)을 본다. 왼쪽을 보는 자리는 좌우 반전.
      if (seat.facing === "LEFT") chair.scale.x = -1;
      chair.x = seat.tileX * TILE_SIZE + 16;
      chair.y = seat.tileY * TILE_SIZE + TILE_SIZE + (art === "stool" ? -2 : 2);
      this._containers.tileBelow.addChild(chair);
      this._propSprites.push(chair);
      const seatKey = `${seat.tileX},${seat.tileY}`;
      this._seatSprites.push({ sprite: chair, art, seatKey });
      this._setSeatTop(seatKey, chair, art);
    }
    const place = (container, art, x, y, anchorX, anchorY) => {
      const texture = this._textures.get(ART_PATH[art]);
      if (!texture) return null;
      const sprite = new PIXI.Sprite(texture);
      sprite.anchor.set(anchorX, anchorY);
      sprite.x = Math.round(x);
      sprite.y = Math.round(y);
      container.addChild(sprite);
      this._propSprites.push(sprite);
      return sprite;
    };
    for (const item of DECOR.wall) place(this._containers.tileBelow, item.art, item.x * TILE_SIZE, 0, 0, 0);
    for (const item of DECOR.doors) place(this._containers.tileBelow, item.art, item.x * TILE_SIZE, item.y * TILE_SIZE, 0, 0);
    for (const item of DECOR.floor) {
      const container = item.flat ? this._containers.tileBelow : this._containers.above;
      place(container, item.art, item.x * TILE_SIZE + 16, item.y * TILE_SIZE + TILE_SIZE, 0.5, 1);
    }
    for (const item of DECOR.solid ?? []) this._placeSolid(item);
    this._placeCat(DECOR.cat);
    for (const light of DECOR.lights) this._addLight(light);
    this._buildShabby();
  }

  /**
   * r12-growth: 평판이 낮은 첫 며칠의 허름함 — 벽 모서리 거미줄과 벽 밑 먼지 뭉치(Graphics, 표시 전용).
   * 평판 1단계(renown.1)가 "shabby"를 감춘다(_placeGrowth의 hides).
   */
  _buildShabby() {
    const graphics = new PIXI.Graphics();
    graphics.label = "shabby";
    const web = 0xd8d2c8;
    for (const corner of SHABBY.cobwebs) {
      const sign = corner.flip ? -1 : 1;
      const px = (dx, dy, w = 1, h = 1, alpha = 0.55) => graphics.rect(corner.x + (sign > 0 ? dx : -dx - w), corner.y + dy, w, h).fill({ color: web, alpha });
      // 모서리에서 퍼지는 실 세 가닥과, 그 사이를 잇는 둥근 고리 두 줄.
      for (let i = 0; i < 15; i += 1) {
        px(i, i, 1, 1, 0.6);
        if (i < 13) px(i, 0, 1, 1, 0.45);
        if (i < 13) px(0, i, 1, 1, 0.45);
        if (i < 10) px(Math.round(i * 1.6), Math.round(i * 0.6), 1, 1, 0.5);
        if (i < 10) px(Math.round(i * 0.6), Math.round(i * 1.6), 1, 1, 0.5);
      }
      for (const radius of [6, 11]) {
        for (let a = 0; a <= 12; a += 1) {
          const angle = (a / 12) * (Math.PI / 2);
          const sag = Math.sin(angle * 4) * 0.8;
          px(Math.round(Math.cos(angle) * (radius - sag)), Math.round(Math.sin(angle) * (radius - sag)), 1, 1, 0.42);
        }
      }
      // 거미줄 끝에 매달린 실 한 가닥.
      for (let i = 0; i < 7; i += 1) px(9, 9 + i, 1, 1, 0.35);
    }
    for (const spot of SHABBY.dust) {
      const x = Math.round(spot.x * TILE_SIZE);
      const y = Math.round(spot.y * TILE_SIZE);
      graphics.ellipse(x, y, 5, 2.5).fill({ color: 0x8c8070, alpha: 0.42 });
      graphics.ellipse(x - 2, y - 1, 3, 2).fill({ color: 0xb4a894, alpha: 0.5 });
      graphics.rect(x + 2, y - 2, 1, 1).fill({ color: 0xd8cfc0, alpha: 0.6 });
      graphics.rect(x - 5, y, 1, 1).fill({ color: 0xd8cfc0, alpha: 0.5 });
    }
    this._containers.tileBelow.addChild(graphics);
    this._propSprites.push(graphics);
    this._hideableProps.set("shabby", graphics);
  }

  /**
   * 캐릭터와 앞뒤가 바뀌는 큰 가구를 entity 층에 세운다(_sortEntitiesByFootY가 발 밑 y로 정렬).
   * 벽난로에는 따로 움직이는 불꽃 스프라이트를 얹는다.
   */
  _placeSolid(item) {
    const texture = this._textures.get(ART_PATH[item.art]);
    if (!texture) return;
    const sprite = new PIXI.Sprite(texture);
    sprite.label = `decor.${item.art}.${item.x}.${item.footY}`;
    sprite.anchor.set(0.5, 1);
    sprite.x = Math.round(item.x * TILE_SIZE);
    sprite.y = Math.round(item.footY * TILE_SIZE);
    if (item.flipX) sprite.scale.x = -1;
    this._containers.entity.addChild(sprite);
    this._propSprites.push(sprite);
    if (item.id) {
      this._hideableProps.set(item.id, sprite);
      // r13-light: 감출 수 있는 가구의 접지 그림자는 따로 두어 가구와 함께 숨는다(_syncHidden).
      const size = PROP_SHADOW[item.art];
      if (size) {
        const shadow = new PIXI.Graphics();
        drawContactShadow(shadow, sprite.x, sprite.y - 1, size[0], size[1], 0.6);
        this._containers.shadow.addChild(shadow);
        this._propSprites.push(shadow);
        sprite._contactShadow = shadow;
      }
    }
    // 상자 탁자 위 촛불(candle.png). 빛은 DECOR.lights에 따로 있다.
    const candleTexture = item.candle ? this._textures.get(ART_PATH.candle) : null;
    if (candleTexture) {
      const candle = new PIXI.Sprite(candleTexture);
      candle.anchor.set(0.5, 1);
      candle.x = sprite.x + item.candle.dx;
      candle.y = sprite.y + item.candle.dy;
      candle._sortY = sprite.y + 0.25;
      this._containers.entity.addChild(candle);
      this._propSprites.push(candle);
    }
    // 소품 위에 올린 잔·빵(table-items). 소품 바로 앞에 그리려고 정렬 기준을 조금 키운다.
    for (const extra of item.items ?? []) this._addTableItem(extra.item, sprite.x + extra.dx, sprite.y + extra.dy, this._containers.entity, sprite.y + 0.25);
    if (item.art === "fireplace") {
      const fireTexture = this._textures.get(ART_PATH.fire);
      if (!fireTexture) return;
      const fire = new PIXI.Sprite(new PIXI.Texture({ source: fireTexture.source, frame: new PIXI.Rectangle(0, 0, FIRE_FRAME.width, FIRE_FRAME.height) }));
      fire.label = `${sprite.label}.fire`;
      fire.anchor.set(0.5, 1);
      fire.x = sprite.x;
      fire.y = sprite.y - 6;
      // 불꽃은 벽난로 바로 앞에 그려야 하므로 정렬 기준 y를 벽난로보다 조금 크게 둔다.
      fire._sortY = sprite.y + 0.5;
      this._containers.entity.addChild(fire);
      this._propSprites.push(fire);
      this._animatedProps.push({ sprite: fire, source: fireTexture.source, frameWidth: FIRE_FRAME.width, frameHeight: FIRE_FRAME.height, frames: [0, 1, 2, 1], ticksPerFrame: 7, frame: -1 });
    }
  }

  _placeCat(cat) {
    const texture = cat ? this._textures.get(ART_PATH.cat) : null;
    if (!texture) return;
    const frames = CAT_FRAME[cat.pose] ?? CAT_FRAME.sleep;
    const sprite = new PIXI.Sprite(new PIXI.Texture({ source: texture.source, frame: new PIXI.Rectangle(frames[0] * CAT_FRAME.width, 0, CAT_FRAME.width, CAT_FRAME.height) }));
    sprite.label = "decor.cat";
    sprite.anchor.set(0.5, 1);
    sprite.x = Math.round(cat.x * TILE_SIZE);
    sprite.y = Math.round(cat.y * TILE_SIZE);
    this._containers.entity.addChild(sprite);
    this._propSprites.push(sprite);
    // 자는 고양이는 느리게 숨 쉬고, 앉은 고양이는 가끔 꼬리를 흔든다.
    const anim = { sprite, source: texture.source, frameWidth: CAT_FRAME.width, frameHeight: CAT_FRAME.height, frames, ticksPerFrame: cat.pose === "sit" ? 40 : 55, frame: -1 };
    this._animatedProps.push(anim);
    // 고양이 마실(_updateCatVisit): 가끔 일어나 근처 손님에게 가서 쓰다듬어 달라고 앉는다.
    this._cat = { sprite, anim, home: { x: sprite.x, y: sprite.y }, restFrames: frames, restTicks: anim.ticksPerFrame };
    this._catVisit = null;
  }

  /**
   * 고양이 마실(표시 전용): 벽난로 앞 러그에서 자던 고양이가 CAT_VISIT_PERIOD 틱마다 일어나 러그에서 6칸 안에
   * 앉은 느긋한 손님(평론가·급한 손님 빼고) 중 한 명에게 걸어가(앉은 그림 두 칸을 빠르게 넘기며 1px씩 통통) 의자 바깥쪽에 앉는다. 손님은 고양이
   * 쪽을 보고 손을 뻗어 쓰다듬고(_applySeatedHabit) 작은 하트가 오른다. 다 쓰다듬으면 러그로 돌아가 다시 잔다.
   * 손님이 일어나거나 화가 나면 바로 돌아간다. "동작 줄이기"면 마실을 가지 않는다.
   */
  _updateCatVisit(guests) {
    const cat = this._cat;
    if (!cat || cat.sprite.destroyed) return;
    const tick = this._renderTick;
    const pinned = this.qaShowHabits === "all";
    const seatedById = new Map();
    for (const guest of guests) {
      if (guest.seated && !guest.moving && !(guest.reactionKind && guest.reactionKind !== "SUCCESS") && catWelcomes(guest.guestKind ?? "normal")) {
        seatedById.set(guest.guestId, guest);
      }
    }
    let visit = this._catVisit;
    if (!visit) visit = this._catVisit = { phase: "rest", born: tick, guestId: null, target: null };
    if (this._calm && visit.phase === "rest") return;
    const pickTarget = () => {
      let best = null;
      for (const guest of seatedById.values()) {
        const outer = String(guest.direction).toUpperCase() === "LEFT" ? 1 : -1;
        const spot = { x: Math.round(guest.x + outer * 18), y: Math.round(guest.y + 8) };
        const distance = Math.hypot(spot.x - cat.home.x, spot.y - cat.home.y);
        if (distance > TILE_SIZE * 6) continue;
        // 같은 거리면 guestId로 정해 늘 같은 손님을 고른다(결정적).
        const score = distance + (Number.parseInt(String(guest.guestId).replace(/\D/g, "").slice(-3) || "0", 10) % 7) * 9;
        if (!best || score < best.score) best = { guest, spot, score };
      }
      return best;
    };
    if (visit.phase === "rest") {
      const due = pinned || tick - visit.born >= CAT_VISIT_PERIOD;
      const choice = due ? pickTarget() : null;
      if (choice) {
        visit.guestId = choice.guest.guestId;
        visit.target = choice.spot;
        visit.phase = pinned ? "pet" : "go";
        visit.born = tick;
        if (pinned) cat.sprite.position.set(choice.spot.x, choice.spot.y);
      } else if (due) {
        visit.born = tick;
      }
    }
    const guest = visit.guestId ? seatedById.get(visit.guestId) : null;
    if ((visit.phase === "go" || visit.phase === "pet") && !guest) {
      visit.phase = "back";
      visit.born = tick;
    }
    const step = (to) => {
      const dx = to.x - cat.sprite.x;
      const dy = to.y - cat.sprite.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= CAT_SPEED_PX) {
        cat.sprite.position.set(to.x, to.y);
        return true;
      }
      cat.sprite.x += (dx / distance) * CAT_SPEED_PX;
      cat.sprite.y += (dy / distance) * CAT_SPEED_PX;
      if (Math.abs(dx) > 0.5) cat.sprite.scale.x = Math.abs(cat.sprite.scale.x) * (dx < 0 ? -1 : 1);
      return false;
    };
    const walking = visit.phase === "go" || visit.phase === "back";
    if (visit.phase === "go" && step(visit.target)) {
      visit.phase = "pet";
      visit.born = tick;
    } else if (visit.phase === "pet") {
      // 손님 쪽을 보고 앉는다.
      cat.sprite.scale.x = Math.abs(cat.sprite.scale.x) * (guest && guest.x < cat.sprite.x ? -1 : 1);
      if (tick - visit.born === 16) this._motionFx?.hearts(cat.sprite.x, cat.sprite.y - 16, 1);
      if (!pinned && tick - visit.born >= CAT_PET_TICKS) {
        visit.phase = "back";
        visit.born = tick;
      }
    } else if (visit.phase === "back" && step(cat.home)) {
      visit.phase = "rest";
      visit.born = tick;
      visit.guestId = null;
      cat.sprite.scale.x = Math.abs(cat.sprite.scale.x);
    }
    // 걸을 때는 앉은 그림 두 칸을 빠르게 넘기고 1px 통통 튄다. 앉아 있으면 꼬리를 흔들고, 쉬면 잔다.
    const frames = visit.phase === "rest" ? cat.restFrames : CAT_FRAME.sit;
    const ticksPerFrame = visit.phase === "rest" ? cat.restTicks : walking ? 6 : 40;
    if (cat.anim.frames !== frames || cat.anim.ticksPerFrame !== ticksPerFrame) {
      cat.anim.frames = frames;
      cat.anim.ticksPerFrame = ticksPerFrame;
      cat.anim.frame = -1;
    }
    const bob = walking && Math.floor(tick / 6) % 2 === 0 ? 1 : 0;
    cat.sprite._sortY = Math.round(cat.sprite.y);
    cat.sprite.pivot.y = bob;
  }

  /** 손님 테이블 위 소품(잔·빵·병 등). 테이블 그림보다 위(above 층)에 놓는다. */
  _dressTable(object, items) {
    const cx = object.rect.x + object.rect.width / 2;
    const cy = object.rect.y + object.rect.height / 2;
    const slots = [[-9, -6], [8, -3], [0, -9]];
    items.slice(0, slots.length).forEach((item, index) => {
      const [dx, dy] = slots[index];
      this._addTableItem(item, cx + dx, cy + dy, this._containers.above);
    });
  }

  _addTableItem(index, x, y, container, sortY) {
    const texture = this._textures.get(ART_PATH.tableItems);
    if (!texture) return null;
    const sprite = new PIXI.Sprite(new PIXI.Texture({ source: texture.source, frame: new PIXI.Rectangle(index * 16, 0, 16, 16) }));
    sprite.label = `table-item.${index}.${Math.round(x)}.${Math.round(y)}`;
    sprite.anchor.set(0.5, 1);
    sprite.x = Math.round(x);
    sprite.y = Math.round(y);
    if (sortY !== undefined) sprite._sortY = sortY;
    container.addChild(sprite);
    this._propSprites.push(sprite);
    return sprite;
  }

  /** 시트에서 잘라 쓰는 소품(벽난로 불, 고양이)의 프레임을 렌더 틱으로 넘긴다. 표시 전용. */
  _animateProps() {
    for (const prop of this._animatedProps) {
      const step = Math.floor(this._renderTick / prop.ticksPerFrame) % prop.frames.length;
      if (step === prop.frame || prop.sprite.destroyed) continue;
      prop.frame = step;
      prop.sprite.texture.frame = new PIXI.Rectangle(prop.frames[step] * prop.frameWidth, 0, prop.frameWidth, prop.frameHeight);
      prop.sprite.texture.updateUvs();
    }
  }

  /** 48×48 러그 그림을 16px 9칸으로 나눠, 모서리는 그대로·가장자리와 가운데는 반복해 깐다. */
  _buildRug(texture, x, y, width, height, tint = 0xffffff) {
    const piece = (sx, sy) => new PIXI.Texture({ source: texture.source, frame: new PIXI.Rectangle(sx, sy, 16, 16) });
    const columns = Math.max(2, Math.round(width / 16));
    const rows = Math.max(2, Math.round(height / 16));
    const rug = new PIXI.Container();
    rug.label = "rug";
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const sx = column === 0 ? 0 : column === columns - 1 ? 32 : 16;
        const sy = row === 0 ? 0 : row === rows - 1 ? 32 : 16;
        const sprite = new PIXI.Sprite(piece(sx, sy));
        sprite.x = Math.round(x) + column * 16;
        sprite.y = Math.round(y) + row * 16;
        sprite.tint = tint;
        rug.addChild(sprite);
      }
    }
    this._containers.tileBelow.addChild(rug);
    this._propSprites.push(rug);
  }

  /**
   * 빛 하나는 두 장으로 그린다: 곱하기 조명판(lightmap)에 밝기를 되돌리는 넓은 원, 그리고 장면 위에
   * 더하기로 얹는 작은 원(불 가까이의 따뜻한 번짐).
   */
  _addLight({ x, y, color, radius, strength, pulse = false, window = false, fill = false }) {
    const texture = this._textures.get(ART_PATH.glow);
    if (!texture) return;
    const sprite = new PIXI.Sprite(texture);
    sprite.anchor.set(0.5);
    sprite.x = x * TILE_SIZE;
    sprite.y = y * TILE_SIZE;
    sprite.width = radius * 2 * TILE_SIZE;
    sprite.height = radius * 2 * TILE_SIZE;
    sprite.tint = color;
    sprite.alpha = strength * 0.7;
    sprite.blendMode = "add";
    const pool = new PIXI.Sprite(texture);
    pool.anchor.set(0.5);
    pool.x = (x * TILE_SIZE) / LIGHTMAP_DOWNSCALE;
    pool.y = (y * TILE_SIZE) / LIGHTMAP_DOWNSCALE;
    pool.width = (radius * 2.6 * TILE_SIZE) / LIGHTMAP_DOWNSCALE;
    pool.height = (radius * 2.6 * TILE_SIZE) / LIGHTMAP_DOWNSCALE;
    pool.tint = color;
    pool.blendMode = "add";
    const poolStrength = Math.min(1, strength * 1.5);
    pool.alpha = poolStrength;
    this._lights.push({ sprite, pool, strength: strength * 0.7, poolStrength, poolSize: pool.width, glowSize: sprite.width, pulse: Boolean(pulse), window: Boolean(window), fill: Boolean(fill), phase: (x * 7.1 + y * 3.3) % (Math.PI * 2) });
  }

  /**
   * 곱하기 조명판. 낮은 해상도 RenderTexture에 바탕 어둠(ambient)을 깔고 빛 원을 더한 뒤, 월드
   * 크기로 늘려 장면 위에 multiply로 얹는다. 빛이 없는 곳은 어둡고 등불 주변에 빛 웅덩이가 생긴다.
   */
  _buildLightmap(worldSize) {
    if (!this._app?.renderer || !worldSize) return;
    const width = Math.max(1, Math.ceil(worldSize.width / LIGHTMAP_DOWNSCALE));
    const height = Math.max(1, Math.ceil(worldSize.height / LIGHTMAP_DOWNSCALE));
    const texture = PIXI.RenderTexture.create({ width, height, resolution: 1 });
    texture.source.scaleMode = "linear";
    const scene = new PIXI.Container();
    // 바탕은 흰색으로 그리고 tint로 하루의 밝기(daylight.js)를 입힌다.
    const ambient = new PIXI.Graphics().rect(0, 0, width, height).fill(0xffffff);
    ambient.tint = this._daylightState?.ambient ?? DECOR.ambient ?? 0xffffff;
    scene.addChild(ambient);
    for (const light of this._lights) scene.addChild(light.pool);
    const sprite = new PIXI.Sprite(texture);
    sprite.label = "lightmap";
    sprite.width = worldSize.width;
    sprite.height = worldSize.height;
    sprite.blendMode = "multiply";
    this._containers.above.addChild(sprite);
    this._lightmap = { texture, scene, sprite, ambient };
  }

  _updateLightmap() {
    if (!this._lightmap || !this._app?.renderer) return;
    this._app.renderer.render({ container: this._lightmap.scene, target: this._lightmap.texture, clear: true });
  }

  _destroyLightmap() {
    if (!this._lightmap) return;
    this._lightmap.scene.destroy({ children: true });
    this._lightmap.sprite.destroy();
    this._lightmap.texture.destroy(true);
    this._lightmap = null;
  }

  /** 횃불·촛불이 살짝 일렁이게 한다. 화면 표시만 바꾸고 게임 상태는 건드리지 않는다. */
  _flickerLights() {
    this._renderTick += 1;
    const t = this._renderTick / 60;
    const day = this._daylightState;
    for (const light of this._lights) {
      // r13-light: 조리 중인 화로(boost > 1)는 불길이 세져 더 빠르고 크게 일렁이고, 빛 웅덩이도 넓어진다.
      const heat = Math.max(0, (light.boost ?? 1) - 1);
      const wobble = (Math.sin(t * 7.3 + light.phase) * 0.06 + Math.sin(t * 13.1 + light.phase * 2) * 0.04) * (1 + heat * 1.6)
        + (heat > 0 ? Math.sin(t * 19.7 + light.phase) * 0.05 * heat : 0);
      if (light.poolSize && (heat > 0 || light.pool.width !== light.poolSize)) {
        const grow = 1 + heat * 0.3;
        light.pool.width = light.poolSize * grow;
        light.pool.height = light.poolSize * grow;
        light.sprite.width = light.glowSize * (1 + heat * 0.2);
        light.sprite.height = light.glowSize * (1 + heat * 0.2);
      }
      // 화로 불빛은 느리게 숨 쉬듯 크게 밝아졌다 어두워진다.
      const breath = light.pulse ? Math.sin(t * 2.1 + light.phase) * 0.16 + Math.sin(t * 5.3) * 0.05 : 0;
      // boost: 조리 중인 화로처럼 잠시 더 밝아지는 빛(station-fx.js가 정한다).
      // 하루의 빛: 횃불·촛불·벽난로는 어두워질수록 세지고, 반사광은 옅어지며, 창빛은 하늘색을 따른다.
      const boost = (light.boost ?? 1) * (light.window ? 0.7 + day.shaftAlpha * 3 : light.fill ? day.fill : day.artificial);
      if (light.window) {
        light.sprite.tint = day.shaft;
        if (light.pool) light.pool.tint = day.shaft;
      }
      // 장면 위에 더하는 번짐은 하루 배율을 덜 받게 해(제곱근) 밤에 불 주변이 하얗게 타지 않게 한다.
      const glowBoost = light.window || light.fill ? boost : (light.boost ?? 1) * Math.sqrt(day.artificial);
      light.sprite.alpha = Math.max(0, light.strength * glowBoost * (1 + wobble + breath));
      if (light.pool) light.pool.alpha = Math.max(0, Math.min(1, light.poolStrength * Math.sqrt(boost) * (1 + wobble * 0.6 + breath * 0.6)));
    }
  }

  _entitySprite(key, texturePath) {
    let sprite = this._entitySprites.get(key);
    if (!sprite) {
      sprite = new PIXI.Sprite(this._frameTexture(texturePath));
      sprite.label = key;
      sprite.anchor.set(0.5, 0.9);
      this._containers.entity.addChild(sprite);
      this._entitySprites.set(key, sprite);
    }
    return sprite;
  }

  _removeEntitySprite(key) {
    const sprite = this._entitySprites.get(key);
    if (!sprite) return;
    for (const outline of this._outlineSprites.get(key) ?? []) outline.destroy();
    this._outlineSprites.delete(key);
    this._warmSprites?.get(key)?.destroy();
    this._warmSprites?.delete(key);
    sprite.texture?.destroy(false);
    sprite.destroy();
    this._entitySprites.delete(key);
  }

  /*
   * r12 캐릭터 가독성: 주인장과 손님 둘레에 어두운 1px 윤곽을 둘러 나무 바닥·러그·탁자와 떨어져 보이게 한다.
   * 같은 그림(같은 Texture라 걷기 칸이 바뀌면 같이 바뀐다)을 검게 칠해 네 방향으로 1px씩 밀어 캐릭터 바로 뒤에
   * 깐다. 그림 파일은 그대로이고, 매 프레임 새로 만드는 것 없이 위치·크기·기울기만 따라간다.
   */
  _syncCharacterOutline(key, sprite) {
    let outlines = this._outlineSprites.get(key);
    if (!outlines) {
      outlines = OUTLINE_OFFSETS.map(() => {
        const outline = new PIXI.Sprite(sprite.texture);
        outline.label = `${key}:outline`;
        outline.tint = 0x000000;
        this._containers.entity.addChild(outline);
        return outline;
      });
      this._outlineSprites.set(key, outlines);
    }
    const sortY = (sprite._sortY ?? sprite.y) - 0.01;
    for (let index = 0; index < outlines.length; index += 1) {
      const outline = outlines[index];
      const [dx, dy] = OUTLINE_OFFSETS[index];
      if (outline.texture !== sprite.texture) outline.texture = sprite.texture;
      outline.anchor.copyFrom(sprite.anchor);
      outline.scale.copyFrom(sprite.scale);
      outline.skew.copyFrom(sprite.skew);
      outline.x = sprite.x + dx;
      outline.y = sprite.y + dy;
      outline.alpha = sprite.alpha * OUTLINE_ALPHA;
      outline.visible = sprite.visible;
      outline._sortY = sortY;
    }
    this._syncCharacterWarmth(key, sprite);
  }

  /*
   * r13-light 빛을 받는 캐릭터: 촛불·등불·횃불·벽난로·화로 가까이, 또는 바닥의 창빛 속을 지나면 몸이 그 빛 색으로
   * 물든다. 같은 그림을 빛 색으로 칠해 더하기로 한 장 얹는다(그림 파일 없음). 빛의 지금 밝기(일렁임·하루의 빛·
   * 조리 중 화로 boost가 이미 들어간 sprite.alpha)를 그대로 읽어, 불이 일렁이면 얼굴빛도 일렁이고 화로가
   * 세지면 요리사가 더 붉게 빛난다. 캐릭터 하나에 빛 수(약 30)만큼 거리 계산뿐이라 프레임 부담이 거의 없다.
   */
  _syncCharacterWarmth(key, sprite) {
    if (!this._warmSprites) this._warmSprites = new Map();
    let warm = this._warmSprites.get(key);
    if (!warm) {
      warm = new PIXI.Sprite(sprite.texture);
      warm.label = `${key}:warm`;
      warm.blendMode = "add";
      this._containers.entity.addChild(warm);
      this._warmSprites.set(key, warm);
    }
    const cx = sprite.x;
    const cy = (sprite._sortY ?? sprite.y) - 16;
    let total = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    const add = (x, y, range, color, strength) => {
      if (!(strength > 0.005) || !(range > 0)) return;
      const dx = x - cx;
      const dy = y - cy;
      if (Math.abs(dx) > range || Math.abs(dy) > range) return;
      const near = 1 - Math.hypot(dx, dy) / range;
      if (near <= 0) return;
      const k = near * Math.sqrt(near) * strength;
      total += k;
      r += ((color >> 16) & 0xff) * k;
      g += ((color >> 8) & 0xff) * k;
      b += (color & 0xff) * k;
    };
    for (const light of this._lights) {
      if (light.window || light.fill || light.sprite.destroyed) continue;
      add(light.sprite.x, light.sprite.y, light.sprite.width * 0.45, light.sprite.tint, light.sprite.alpha);
    }
    for (const patch of this._ambience?.sunPatches() ?? []) add(patch.x, patch.y, 44, patch.color, patch.strength);
    const visible = sprite.visible && total > 0.01;
    warm.visible = visible;
    if (!visible) return;
    if (warm.texture !== sprite.texture) warm.texture = sprite.texture;
    warm.anchor.copyFrom(sprite.anchor);
    warm.scale.copyFrom(sprite.scale);
    warm.skew.copyFrom(sprite.skew);
    warm.rotation = sprite.rotation;
    warm.x = sprite.x;
    warm.y = sprite.y;
    warm.tint = (Math.round(r / total) << 16) | (Math.round(g / total) << 8) | Math.round(b / total);
    warm.alpha = sprite.alpha * Math.min(WARMTH_MAX, total * WARMTH_GAIN);
    // 캐릭터 바로 앞(같은 발 y, 이름순으로 뒤)에 그린다.
    warm._sortY = sprite._sortY ?? sprite.y;
  }

  /** 의자 앉는 면 높이(px): 의자 그림 아래 끝(anchor 1)에서 그림 높이만큼 올라가 SEAT_TOP_TEXEL 줄을 더한다. */
  _setSeatTop(seatKey, chair, art) {
    const texel = SEAT_TOP_TEXEL[art];
    if (texel === undefined) {
      this._seatTops.delete(seatKey);
      return;
    }
    const height = chair.texture?.orig?.height ?? TILE_SIZE;
    this._seatTops.set(seatKey, chair.y - height + texel);
  }

  /**
   * 앉은 손님의 의자 자세(r12): 앉는 순간 SIT_TICKS 동안 의자 높이까지 내려앉고, 다리는 의자 앞에서 감춘다.
   * 돌려주는 sink만큼 그림·머리 위 표시·소품을 내리고, cropRow는 그림을 그린 뒤 _applySeatCrop이 쓴다.
   * 의자 그림을 모르는 자리(맵 밖 QA 등)는 서 있는 그대로 둔다.
   */
  _seatSit(guest, life) {
    if (!guest.seated || guest.moving) {
      if (life.sitStart !== undefined) life.standTick = this._renderTick;
      life.sitStart = undefined;
      life.sit = null;
      return 0;
    }
    const key = `${Math.floor(guest.x / TILE_SIZE)},${Math.floor(guest.y / TILE_SIZE)}`;
    const seatY = this._seatTops.get(key);
    if (seatY === undefined) {
      life.sit = null;
      return 0;
    }
    if (life.sitStart === undefined) life.sitStart = life.everMoved ? this._renderTick : this._renderTick - SIT_TICKS;
    const progress = this._calm ? 1 : (this._renderTick - life.sitStart) / SIT_TICKS;
    const hipTexel = SIT_HIP_TEXEL_BY_ARCHETYPE[guest.archetypeId] ?? SIT_HIP_TEXEL;
    const scale = GUEST_VISUAL_HEIGHT_PX / GUEST_SHEET.frameHeight;
    const pose = seatedSitPose(guest.y, seatY, scale, { progress, hipTexel });
    life.sit = { seatY, hipTexel, progress, sink: pose.sink };
    return pose.sink;
  }

  /** 앉은 손님 그림의 아래쪽(다리)을 감춘다: 그림 칸 높이를 줄이고 발 기준점(anchor)을 그만큼 옮긴다. */
  _applySeatCrop(sprite, guest, life, pose) {
    const frameHeight = GUEST_SHEET.frameHeight;
    let rows = frameHeight;
    if (life.sit) {
      const scale = GUEST_VISUAL_HEIGHT_PX / frameHeight;
      rows = seatedSitPose(guest.y, life.sit.seatY, scale, {
        progress: life.sit.progress, lift: pose.lift, squashY: pose.squashY, hipTexel: life.sit.hipTexel,
      }).cropRow;
    }
    const texture = sprite.texture;
    if (rows < frameHeight && texture?.frame) {
      const frame = texture.frame;
      frame.height = rows;
      texture.orig.height = rows;
      texture.update();
    }
    sprite.anchor.y = SPRITE_FOOT_TEXEL / rows;
  }

  /**
   * pure presentation update. snapshot: {camera, player, guests[], vfxEvents[], simulationTimeMs}.
   * GameStore/revision/RNG/scheduler를 전혀 건드리지 않는다 — 여기서 읽기만 한다.
   */
  render(snapshot) {
    if (!this._ready) return;
    this._calm = reducedMotion();
    // r13-craft: 연출 소리 콜백(hub가 넘긴다, 없으면 조용하다). 렌더러는 소리를 직접 다루지 않는다.
    this._soundCue = typeof snapshot.soundCue === "function" ? snapshot.soundCue : null;
    const cameraOrigin = snapshot.camera?.origin ?? { x: 0, y: 0 };
    // 머리 위에 판매·화남 글자가 떠 있는 손님. 그동안 그 손님의 말풍선·감정 말풍선을 잠시 접어
    // 글자와 겹치지 않게 하고, 글자가 끝나면 남은 시간만큼 다시 보여 준다.
    this._popupOwners = new Set((snapshot.vfxEvents ?? [])
      .filter((event) => event.kind === "text" && event.ownerId)
      .map((event) => event.ownerId));
    for (const name of ["tileGround", "tileBelow", "shadow", "entity", "above", "overlay", "vfx"]) {
      this._containers[name].position.set(-cameraOrigin.x, -cameraOrigin.y);
    }

    this._motionFx ??= new CharacterMotionFx({
      shadowLayer: this._containers.shadow,
      overlayLayer: this._containers.overlay,
      gestureLayer: this._containers.vfx,
      coinTexture: this._textures.get(HUD_ICON_PATH["hud.gold"]) ?? null,
    });
    this._motionFx.begin(this._renderTick, this._calm);
    this._guestProps ??= new GuestPropsFx({ layer: this._containers.overlay });
    this._guestProps.begin(this._renderTick, this._calm);
    // r13-craft: 설비 연출을 주인장보다 먼저 맞춘다(주인장이 재료를 나르는 중이면 그 모습으로 그린다).
    this._stationFx?.sync(snapshot.stations ?? null, this._renderTick, this._calm, snapshot.player ?? null);
    const playerPose = snapshot.player ? this._syncPlayer(snapshot) : null;
    this._stationFx?.syncCarryBundle(playerPose);

    const seenGuestKeys = new Set();
    // 같은 테이블에 앉은 손님끼리(일행의 몸짓에 쓴다).
    const tablemates = new Map();
    for (const guest of snapshot.guests ?? []) {
      if (!guest.seated || guest.moving || !guest.tableId) continue;
      if (!tablemates.has(guest.tableId)) tablemates.set(guest.tableId, []);
      tablemates.get(guest.tableId).push(guest);
    }
    this._guestViews.length = 0;
    for (const raw of snapshot.guests ?? []) {
      const key = `guest:${raw.guestId}`;
      seenGuestKeys.add(key);
      const texturePath = GUEST_ARCHETYPE_TEXTURE[raw.archetypeId];
      if (!texturePath) throw new Error(`등록되지 않은 guest archetype texture입니다: ${raw.archetypeId}`);
      const sprite = this._entitySprite(key, texturePath);
      const life = this._guestLifeFor(raw);
      // 앉은 손님은 의자 높이까지 내려 그린다(r12). 머리 위 표시·소품·몸짓은 내려앉은 자리(guest.y + sink)를 쓰고,
      // 앞뒤 정렬만 원래 발 위치로 한다.
      const sink = this._seatSit(raw, life);
      const guest = sink ? { ...raw, y: raw.y + sink } : raw;
      this._guestViews.push(guest);
      const pose = this._guestPose(guest, life, raw.tableId ? tablemates.get(raw.tableId) : null, snapshot.player ?? null);
      sprite.x = Math.round(guest.x) + pose.dx;
      sprite.y = Math.round(guest.y);
      // 정렬은 발 위치로 하고, 숨쉬기·깡충은 그림만 올린다.
      sprite._sortY = Math.round(raw.y);
      sprite.y -= pose.lift;
      const row = resolveDirectionRow(GUEST_SHEET.directionRowOrder, pose.direction ?? guest.direction);
      const column = guest.moving ? GUEST_SHEET.idleColumn + 1 + pose.walkIndex : GUEST_SHEET.idleColumn;
      this._applyFrame(sprite, {
        x: column * GUEST_SHEET.frameWidth,
        y: row * GUEST_SHEET.frameHeight,
        width: GUEST_SHEET.frameWidth,
        height: GUEST_SHEET.frameHeight,
      });
      this._applySeatCrop(sprite, raw, life, pose);
      const base = GUEST_VISUAL_HEIGHT_PX / GUEST_SHEET.frameHeight;
      sprite.scale.set(base * pose.scaleX, base * pose.squashY);
      sprite.skew.x = pose.skew;
      sprite.alpha = pose.alpha;
      this._applyGuestSquash(sprite, guest, life);
      sprite.tint = guestTintFor(guest.guestId);
      this._syncCharacterOutline(key, sprite);
      this._motionFx.shadow(guest.x + pose.dx, guest.y, { lift: Math.max(0, pose.lift), width: guest.seated ? 8 : 9, alpha: guest.seated ? 0.42 : 0.7 });
      this._syncGuestEmote(guest, life);
      this._syncGuestBadge(guest, life, pose);
      this._syncGuestSpeech(guest, life);
    }
    for (const key of [...this._entitySprites.keys()]) {
      if (key.startsWith("guest:") && !seenGuestKeys.has(key)) this._removeEntitySprite(key);
    }
    for (const [guestId, life] of [...this._guestLife]) {
      if (seenGuestKeys.has(`guest:${guestId}`)) continue;
      this._destroyGuestLife(life);
      this._guestLife.delete(guestId);
    }
    this._syncOrderMarkers(this._guestViews);
    this._updateCatVisit(snapshot.guests ?? []);

    this._syncCarriedDish(snapshot.carriedDish ?? null, snapshot.player ?? null, playerPose);
    // r13-light: 고양이도 바닥에 앉아 보이게 발밑 그림자를 깐다(손님 곁으로 옮겨 가도 따라간다).
    const catSprite = this._cat?.sprite;
    if (catSprite && !catSprite.destroyed && catSprite.visible) this._motionFx.shadow(catSprite.x, catSprite.y - 2, { width: 8, alpha: 0.55 });
    this._motionFx.end();
    this._syncVfxSprites(snapshot.vfxEvents ?? []);
    if (snapshot.growth) this._syncGrowth(snapshot.growth, { panelOpen: Boolean(snapshot.panelOpen), names: snapshot.growthNames ?? null, quiet: Boolean(snapshot.growthQuiet) });
    this._updateGrowthReveals();
    this._updateRevealLabels();
    this._updateRevealLook();
    this._sortEntitiesByFootY();
    this._syncDaylight(snapshot.daylight);
    this._flickerLights();
    this._syncAmbience(snapshot);
    this._syncHintPointer(snapshot.hint ?? null, cameraOrigin);
    this._animateProps();
    this._updateLightmap();
  }

  /** 방의 공기를 한 프레임 진행한다. 캐릭터 발밑 좌표는 이미 정한 스프라이트 위치에서 읽기만 한다. */
  _syncAmbience(snapshot) {
    if (!this._ambience) return;
    const entities = [];
    for (const [key, sprite] of this._entitySprites) {
      if (key !== "player" && !key.startsWith("guest:")) continue;
      if (!sprite.visible || sprite.destroyed) continue;
      entities.push({ x: sprite.x, y: sprite._sortY ?? sprite.y, size: key === "player" ? 1.05 : 0.95 });
    }
    const stove = snapshot.stations?.stove ?? null;
    const hearth = this._hearthLight;
    this._ambience.update({
      daylight: this._daylightState,
      tick: this._renderTick,
      calm: this._calm,
      entities,
      // 발밑 그림자는 몸짓(character-motion.js)이 들썩임에 맞춰 그린다. 여기서는 빛만 맞춘다.
      characterShadows: false,
      stovePot: stove && !stove.cooking ? this._stationFx?.potPoint ?? null : null,
      hearthGlow: hearth?.pool ? hearth.pool.alpha / Math.max(0.01, hearth.poolStrength) : 1,
    });
  }

  /**
   * 주인장 그리기: 걸은 거리로 걷기 그림(1~8칸)을 넘기고, 걸음마다 들썩임·눌림·먼지, 방향 전환 때 좁아짐,
   * 옆으로 걸을 때 기울기, 멈출 때 털썩, 서 있을 때 숨쉬기를 더한다. 화로에서 조리 중이면 냄비를 젓고,
   * 식재료 창고를 열었거나 요리를 막 집어 들면 팔을 뻗듯 몸을 늘인다. 모두 표시 전용이다.
   * 돌려주는 값(머리 위치 변화)은 머리 위에 든 요리가 몸을 따라 움직이게 하는 데 쓴다.
   */
  _syncPlayer(snapshot) {
    // r13-craft: 재료를 나르는 중이면 게임 속 위치 대신 나르는 모습(위치·방향·걷기)으로 그린다(표시 전용).
    const carry = this._stationFx?.carryPose?.() ?? null;
    const player = carry ? { ...snapshot.player, x: carry.x, y: carry.y, dir: carry.dir, moving: carry.moving } : snapshot.player;
    const sprite = this._entitySprite("player", PLAYER_SHEET.texturePath);
    const tick = this._renderTick;
    const calm = this._calm;
    const dir = String(player.dir ?? "down").toUpperCase();
    const m = this._playerMotion ??= {
      distance: 0, lastX: player.x, lastY: player.y, lastDir: dir, turnTick: -99, lean: 0,
      wasMoving: false, stopTick: -99, reachTick: -99, lastWalkIndex: -1, storagePulse: null, carrying: false,
    };
    const travelled = Math.hypot(player.x - m.lastX, player.y - m.lastY);
    m.lastX = player.x;
    m.lastY = player.y;
    if (player.moving && !m.wasMoving) m.distance = 0;
    if (!player.moving && m.wasMoving) m.stopTick = tick;
    m.wasMoving = player.moving;
    // 순간이동(맵 이동 등)은 걸음으로 세지 않는다.
    if (player.moving && travelled < (carry ? 32 : 12)) m.distance += travelled;
    if (dir !== m.lastDir) {
      m.turnTick = tick;
      m.lastDir = dir;
    }
    const walkIndex = player.moving ? Math.floor(m.distance / PLAYER_STRIDE_PX) % WALK_FRAMES : -1;
    const vec = directionVector(dir);
    let lift = 0;
    let squashY = 1;
    let scaleX = 1;
    let sway = 0;
    let faceDir = dir;
    if (player.moving) {
      const step = walkStepPose(walkIndex);
      lift = step.lift;
      squashY = step.squashY;
      if (step.contact && walkIndex !== m.lastWalkIndex) this._motionFx.dust(player.x, player.y, { dirX: vec.x, dirY: vec.y });
    } else {
      const stopAge = tick - m.stopTick;
      squashY = stopAge < 8
        ? 1 - 0.06 * Math.sin((stopAge / 8) * Math.PI)
        : 1 + 0.018 * Math.max(0, Math.sin(tick * 0.05));
    }
    m.lastWalkIndex = walkIndex;
    m.lean += ((player.moving ? -vec.x * 0.07 : 0) - m.lean) * 0.3;
    const turn = turnSquash(tick - m.turnTick);
    scaleX *= turn.scaleX;
    squashY *= turn.scaleY;

    // 화로 앞에서 조리 중이면 화로 쪽을 보고 냄비를 젓는다(몸이 좌우로 살짝 흔들리며 숙였다 폈다).
    const stove = snapshot.stations?.stove ?? null;
    const stoveCenter = stove ? { x: stove.x + stove.w / 2, y: stove.y + stove.h / 2 } : null;
    const atStove = stoveCenter && Math.hypot(player.x - stoveCenter.x, player.y - stoveCenter.y) < 64;
    if (!player.moving && atStove && (stove.cooking || snapshot.activePanel === "stove")) {
      faceDir = directionToward(player, { x: stoveCenter.x, y: stoveCenter.y + 8 });
      const stir = Math.sin(tick * 0.3);
      sway += stir * 0.08;
      squashY *= 1 - 0.04 * Math.abs(stir);
    }
    // 창고를 열어 두었으면 선반을 뒤지듯 가끔 몸을 늘이고, 재료가 들어오거나 요리를 집어 들면 한 번 늘인다.
    const storage = snapshot.stations?.storage ?? null;
    const storageCenter = storage ? { x: storage.x + storage.w / 2, y: storage.y + storage.h / 2 } : null;
    const atStorage = storageCenter && Math.hypot(player.x - storageCenter.x, player.y - storageCenter.y) < 72;
    if (storage && m.storagePulse !== null && storage.pulse !== m.storagePulse && atStorage) m.reachTick = tick;
    m.storagePulse = storage?.pulse ?? null;
    if (!player.moving && atStorage && snapshot.activePanel === "storage" && (tick % 70) === 0) m.reachTick = tick;
    // r13-craft: 선반에서 재료 보따리를 집는 순간 몸을 한 번 늘인다.
    if (carry && Number.isFinite(carry.grabTick) && carry.grabTick > m.reachTick) m.reachTick = carry.grabTick;
    const carrying = Boolean(snapshot.carriedDish);
    if (carrying && !m.carrying) m.reachTick = tick;
    m.carrying = carrying;
    const reachAge = tick - m.reachTick;
    if (reachAge >= 0 && reachAge < 16) {
      const k = Math.sin((reachAge / 16) * Math.PI);
      squashY *= 1 + 0.1 * k;
      scaleX *= 1 - 0.05 * k;
      if (!player.moving && atStorage) faceDir = directionToward(player, storageCenter);
    }

    // 한동안 가만히 서 있으면 가끔 고개를 돌려 오래 기다린 손님(없으면 화면 쪽)을 본다.
    const idleAge = player.moving ? 0 : tick - m.stopTick;
    if (!player.moving && faceDir === dir && idleAge > 200 && ((idleAge - 200) % 280) < 50) {
      let waiting = null;
      for (const guest of snapshot.guests ?? []) {
        if (!guest.waitingOrder || !Number.isFinite(guest.patienceRatio) || guest.patienceRatio > 0.5) continue;
        if (Math.hypot(guest.x - player.x, guest.y - player.y) > 220) continue;
        if (!waiting || guest.patienceRatio < waiting.patienceRatio) waiting = guest;
      }
      faceDir = waiting ? directionToward(player, waiting) : "DOWN";
    }
    if (calm) {
      lift = 0;
      squashY = 1;
      scaleX = 1;
      sway = 0;
      m.lean = 0;
    }
    const row = resolveDirectionRow(PLAYER_SHEET.directionRowOrder, faceDir);
    const column = player.moving ? 1 + walkIndex : 0;
    this._applyFrame(sprite, {
      x: column * PLAYER_SHEET.frameWidth,
      y: row * PLAYER_SHEET.frameHeight,
      width: PLAYER_SHEET.frameWidth,
      height: PLAYER_SHEET.frameHeight,
    });
    const base = PLAYER_VISUAL_HEIGHT_PX / PLAYER_SHEET.frameHeight;
    sprite.x = Math.round(player.x);
    sprite._sortY = Math.round(player.y);
    sprite.y = sprite._sortY - lift;
    sprite.scale.set(base * scaleX, base * squashY);
    sprite.skew.x = m.lean + sway;
    this._syncCharacterOutline("player", sprite);
    this._motionFx.shadow(player.x, player.y, { lift, width: 10 });
    const headHeight = PLAYER_VISUAL_HEIGHT_PX * 0.85;
    return {
      lift,
      headDx: -headHeight * Math.sin(sprite.skew.x),
      headDy: headHeight * (1 - squashY),
      moving: player.moving,
    };
  }

  /**
   * 손님 몸짓 한 프레임. 걸을 때는 걸음 들썩임·먼지·방향 전환·기울기(화나서 나가면 쿵쿵), 들어올 때 문에서
   * 서서히 나타나기, 앉을 때 털썩 자리 잡고 둘러보기(단골은 주인장에게 손 흔들기), 기다릴 때 주방을 힐끔 보고
   * 인내심이 줄수록 발을 더 자주 까딱이기, 좋아하는 요리를 받으면 깡충깡충과 하트, 화나면 부르르 떨기와 김,
   * 기분 좋게 나가면 손을 흔들고 탁자에 동전을 남긴다. 일행은 서로 쪽으로 몸을 기울이고 번갈아 고개를 끄덕인다.
   */
  _guestPose(guest, life, tablemates, player) {
    const tick = this._renderTick;
    const calm = this._calm;
    const fx = this._motionFx;
    const pose = { lift: 0, dx: 0, direction: null, squashY: 1, scaleX: 1, alpha: 1, walkIndex: 0 };
    const headY = guest.y - GUEST_VISUAL_HEIGHT_PX;
    if (life.bornTick === undefined) life.bornTick = tick;
    const leaving = guest.guestState === "MOVING_TO_EXIT";
    if (leaving && life.exitTick === undefined) {
      life.exitTick = tick;
      life.exitMood = life.lastReaction === "SUCCESS" ? "happy" : life.lastReaction ? "angry" : "plain";
      const table = life.tableId ? this._tableCenters?.get(life.tableId) : null;
      if (life.exitMood === "happy" && table && life.seatPos) {
        fx.leaveCoins(table.x + (life.seatPos.x < table.x ? -9 : 9), table.y - 4, Math.floor(life.phase * 1000));
      }
    }
    // 반응이 바뀌는 순간(요리를 받음·화남)을 기억한다.
    if (guest.reactionKind && guest.reactionKind !== life.poseReaction) {
      life.reactTick = tick;
      if (guest.reactionKind === "SUCCESS") {
        life.reactKind = guest.favoriteServed ? "favorite" : "served";
        if (guest.favoriteServed) fx.hearts(guest.x, headY - 2, 3);
      } else {
        life.reactKind = "angry";
        fx.steam(guest.x, headY + 6);
        fx.dust(guest.x, guest.y, { heavy: true });
      }
    }
    life.poseReaction = guest.reactionKind ?? life.poseReaction;

    if (guest.moving) {
      life.everMoved = true;
      const stomp = leaving && life.exitMood === "angry";
      // 걷기 칸은 걸은 거리로 넘긴다(주인장과 같은 방식, r12): 발이 바닥에서 덜 미끄러지고 멈추면 바로 선다.
      // 쿵쿵 걷는 손님은 보폭을 줄여 더 자주 발을 구른다.
      const travelled = life.walkX === undefined ? 0 : Math.hypot(guest.x - life.walkX, guest.y - life.walkY);
      life.walkX = guest.x;
      life.walkY = guest.y;
      if (travelled < 12) life.walkDistance = (life.walkDistance ?? 0) + travelled;
      const walkIndex = strideWalkIndex(life.walkDistance ?? 0, stomp ? GUEST_STRIDE_PX * 0.8 : GUEST_STRIDE_PX);
      pose.walkIndex = walkIndex;
      const step = walkStepPose(walkIndex, { stomp });
      pose.lift = step.lift;
      pose.squashY = step.squashY;
      // 의자에서 막 일어났으면 눌렸다 늘어나며 일어선다.
      pose.squashY *= standUpPose(tick - (life.standTick ?? -99)).squashY;
      const vec = directionVector(guest.direction);
      // 손님 먼지는 두 걸음에 한 번(쿵쿵 걸음은 매 걸음)만 일으켜 홀이 뿌옇지 않게 한다.
      if (step.contact && walkIndex !== life.lastWalkIndex && (stomp || walkIndex === 0)) {
        fx.dust(guest.x, guest.y, { dirX: vec.x, dirY: vec.y, heavy: stomp });
      }
      life.lastWalkIndex = walkIndex;
      if (life.lastDir && life.lastDir !== guest.direction) life.turnTick = tick;
      life.lastDir = guest.direction;
      const turn = turnSquash(tick - (life.turnTick ?? -99));
      pose.scaleX *= turn.scaleX;
      pose.squashY *= turn.scaleY;
      life.lean = (life.lean ?? 0) + (-vec.x * (stomp ? 0.08 : 0.05) - (life.lean ?? 0)) * 0.25;
      // 문에서 들어올 때 서서히 나타난다.
      const bornAge = tick - life.bornTick;
      if (guest.guestState === "MOVING_TO_SEAT" && bornAge < 12) pose.alpha = Math.max(0.15, bornAge / 12);
      if (leaving) {
        const exitAge = tick - life.exitTick;
        // 손은 늘 오른쪽에 든다(왼쪽 위에는 손님 종류 배지가 있다).
        if (life.exitMood === "happy" && exitAge < WAVE_TICKS) fx.wave(guest.x, headY, 1, exitAge);
        if (life.exitMood === "angry" && exitAge < 110 && exitAge % 26 === 0) fx.steam(guest.x, headY + 6);
      }
    } else {
      life.lastWalkIndex = -1;
      life.walkX = undefined;
      // 앉아 있으면 손님 종류마다 자세가 다르다(급한 손님은 탁자 쪽으로 몸을 내밀고, 단골은 기대 앉고, 평론가는 꼿꼿이).
      const posture = guest.seated ? seatedPosture(guest.guestKind, propSide(life.facing ?? guest.direction)) : null;
      life.lean = (life.lean ?? 0) + ((posture?.skew ?? 0) - (life.lean ?? 0)) * 0.25;
      if (posture && !(guest.reactionKind && guest.reactionKind !== "SUCCESS")) pose.squashY *= posture.squashY;
    }

    if (guest.seated && !guest.moving) {
      if (life.seatTick === undefined) {
        life.seatTick = tick;
        life.settleFromWalk = Boolean(life.everMoved);
        life.seatPos = { x: guest.x, y: guest.y };
        life.tableId = guest.tableId ?? null;
        life.facing = guest.direction;
      }
      const idle = this._seatedIdle(guest, life);
      pose.lift = idle.lift;
      pose.direction = idle.direction;
      const seatAge = tick - life.seatTick;
      if (life.settleFromWalk) {
        pose.squashY *= settlePose(seatAge).squashY;
        const regular = guest.guestKind === "regular";
        if (regular && player && seatAge < WAVE_TICKS && !guest.reactionKind) {
          // 단골은 앉자마자 주인장 쪽을 보며 손을 흔든다.
          pose.direction = directionToward(guest, player);
          fx.wave(guest.x, headY, 1, seatAge);
        } else if (!regular && seatAge < LOOK_AROUND_TICKS) {
          pose.direction = lookAroundDirection(seatAge, guest.direction) ?? pose.direction;
        }
      }
      const t = tick + life.offset;
      const reacting = Boolean(guest.reactionKind);
      // 일행: 같은 테이블에 앉은 사람끼리 이야기한다(몸을 서로 쪽으로 기울이고 번갈아 끄덕임).
      const mate = !reacting && seatAge > LOOK_AROUND_TICKS ? tablemates?.find((other) => other.guestId !== guest.guestId) : null;
      let talking = false;
      if (mate && !mate.reactionKind) {
        const tableHash = [...String(guest.tableId ?? "")].reduce((sum, char) => sum + char.charCodeAt(0), 0);
        const window = (tick + tableHash * 37) % 330;
        if (window < 160) {
          talking = true;
          const mateOnRight = mate.x > guest.x;
          life.lean = (life.lean ?? 0) + ((mateOnRight ? -0.06 : 0.06) - (life.lean ?? 0)) * 0.2;
          const speaking = (window < 80) === (guest.x < mate.x);
          pose.lift = speaking ? ((window % 14) < 5 ? 1 : 0) : ((window % 40) < 6 ? 1 : 0);
          pose.direction = guest.direction;
          // 이야기 끝에 둘이 같이 웃는다(작게 깡충).
          const laugh = hopPose(window - 140, { hops: 1, height: 2, ticks: 12 });
          if (laugh && (Math.floor((tick + tableHash * 37) / 330) % 2 === 0)) {
            pose.lift = laugh.lift;
            pose.squashY *= laugh.squashY;
          }
        }
      }
      if (guest.waitingOrder && Number.isFinite(guest.patienceRatio) && !reacting) {
        const fidget = impatience(guest.patienceRatio, t);
        pose.lift = Math.max(pose.lift, fidget.lift);
        pose.dx = fidget.dx;
        if (fidget.glance && !talking && seatAge > LOOK_AROUND_TICKS) pose.direction = kitchenGlanceDirection(guest.direction);
      }
      // 단골은 주인장이 곁을 지나가면 돌아보고 손을 흔들며 말을 건다. 그 밖에는 종류마다 버릇을 보인다.
      const greeting = this._regularGreeting(guest, life, pose, { player, seatAge, headY });
      if (!greeting) this._applySeatedHabit(guest, life, pose, { tablemates, talking, reacting, seatAge });
      const reactAge = tick - (life.reactTick ?? -999);
      if (reacting && life.reactKind === "favorite") {
        const hop = hopPose(reactAge - 10, { hops: 3, height: 5 });
        if (hop) {
          pose.lift = hop.lift;
          pose.squashY *= hop.squashY;
        }
      } else if (reacting && life.reactKind === "served") {
        const hop = hopPose(reactAge - 16, { hops: 1, height: 2 });
        if (hop) {
          pose.lift = hop.lift;
          pose.squashY *= hop.squashY;
        }
      } else if (reacting && life.reactKind === "angry") {
        pose.dx = shakeOffset(reactAge);
        if (reactAge < 8) pose.squashY *= 0.9;
        if (reactAge === 14) fx.steam(guest.x, headY + 6);
      }
    }
    if (calm) {
      pose.dx = 0;
      pose.squashY = 1;
      pose.scaleX = 1;
      life.lean = 0;
      if (guest.moving || pose.lift > 1) pose.lift = 0;
    }
    pose.skew = life.lean ?? 0;
    return pose;
  }

  /**
   * 단골 인사: 앉은 단골 곁(GREET_RADIUS_PX)을 주인장이 지나가면 주인장 쪽을 보고 손을 흔들며 말을 건다.
   * 처음에는 좋아하는 요리를 기억하냐고 묻고(passFavorite), 그다음부터는 자기 말버릇(pass)을 한다.
   * 한 번 인사하면 GREET_COOLDOWN_TICKS 동안 쉰다. 화가 난 단골은 인사하지 않는다. 인사 중이면 true.
   */
  _regularGreeting(guest, life, pose, { player, seatAge, headY }) {
    if (guest.guestKind !== "regular" || !player) return false;
    const tick = this._renderTick;
    const angry = guest.reactionKind && guest.reactionKind !== "SUCCESS";
    if (angry) return false;
    const near = Math.hypot(player.x - guest.x, player.y - guest.y) < GREET_RADIUS_PX;
    const rested = life.greetTick === undefined || tick - life.greetTick > GREET_COOLDOWN_TICKS;
    if (near && rested && (seatAge > LOOK_AROUND_TICKS || this.qaShowHabits)) {
      life.greetTick = tick;
      life.greetCount = (life.greetCount ?? 0) + 1;
      const lines = guest.chatter;
      const text = life.greetCount === 1 && lines?.passFavorite ? lines.passFavorite : lines?.pass;
      // 주인장에게 직접 하는 말이라 앉을 때 한 말은 거두고 바로 띄운다.
      if (text) {
        if (life.speech) life.speech.visible = false;
        this._queueSpeech(life, text, true);
      }
    }
    if (life.greetTick === undefined) return false;
    let greetAge = tick - life.greetTick;
    // QA 사진: 주인장이 곁에 있는 동안 인사를 손 흔드는 순간에 붙든다.
    if (this.qaShowHabits && near) greetAge = Math.min(greetAge, 20);
    if (greetAge >= WAVE_TICKS) return false;
    pose.direction = directionToward(guest, player);
    this._motionFx.wave(guest.x, headY, 1, greetAge);
    if (!this._calm && greetAge < 12) pose.lift = Math.max(pose.lift, greetAge < 6 ? 1 : 0);
    return true;
  }

  /**
   * 앉은 손님의 버릇(guest-habits.js): 평론가는 수첩에 적고, 일행은 건배하고, 급한 손님은 회중시계를 보고,
   * 단골은 잔을 홀짝이고, 보통 손님은 벽난로나 새 장식을 구경한다. 화났거나 막 앉았거나 일행끼리 이야기
   * 중이면(건배 빼고) 쉬고, 인내심이 바닥이면 시계 보기와 수첩 말고는 하지 않는다. 표시 전용이다.
   */
  _applySeatedHabit(guest, life, pose, { tablemates, talking, reacting, seatAge }) {
    const tick = this._renderTick;
    // QA(&habits=eat): 앉은 손님 모두 한 입 먹는 순간에 멈춰 먹기 몸짓을 사진에 담는다.
    const qaEat = this.qaShowHabits === "eat";
    const eating = guest.reactionKind === "SUCCESS" || qaEat;
    const kind = guest.guestKind ?? "normal";
    const pinned = this.qaShowHabits === "all" || (this.qaShowHabits === "kinds" && kind !== "normal");
    if ((reacting && !eating) || (seatAge <= LOOK_AROUND_TICKS && !pinned && !qaEat)) return null;
    // 방금 새 장식을 들였으면 가까운 손님이 그쪽을 보며 감탄한다(조금씩 엇갈려 반짝).
    const admire = this._admire && tick - this._admire.born < 150 ? this._admire.points
      .filter((point) => Math.hypot(point.x - guest.x, point.y - guest.y) < TILE_SIZE * 10)
      .sort((a, b) => Math.hypot(a.x - guest.x, a.y - guest.y) - Math.hypot(b.x - guest.x, b.y - guest.y))[0] : null;
    if (admire) {
      pose.direction = directionToward(guest, admire);
      if (life.admiredBorn !== this._admire.born && tick - this._admire.born >= 8 + (life.offset % 30)) {
        life.admiredBorn = this._admire.born;
        this._startEmote(life, EMOTE.SPARKLE, 90);
      }
      return "admire";
    }
    // 고양이가 곁에 와 앉았으면 고양이 쪽을 보고 쓰다듬는다.
    const visit = this._catVisit;
    if (visit?.phase === "pet" && visit.guestId === guest.guestId && this._cat && !this._cat.sprite.destroyed) {
      const catSprite = this._cat.sprite;
      pose.direction = catSprite.x < guest.x ? "LEFT" : "RIGHT";
      const toward = catSprite.x < guest.x ? -1 : 1;
      // r13-light: 손은 앉은 고양이 머리(그림 가운데보다 1px 왼쪽, 바닥에서 15px 위) 위에 얹는다.
      this._guestProps.pet(catSprite.x - Math.sign(catSprite.scale.x || 1), catSprite.y - 15, tick - visit.born,
        { x: guest.x + toward * 7, y: catSprite.y - 17 });
      return "cat";
    }
    const reactAge = tick - (life.reactTick ?? -999);
    if (eating && reactAge < 60 && !qaEat) return null;
    const mate = tablemates?.find((other) => other.guestId !== guest.guestId) ?? null;
    const partner = mate && !(mate.reactionKind && mate.reactionKind !== "SUCCESS") ? mate : null;
    const decor = this._nearestDecorFocus(guest);
    const habit = seatedHabitFor({ kind, guestId: guest.guestId, hasMate: Boolean(partner), nearDecor: Boolean(decor) });
    const patience = guest.waitingOrder && Number.isFinite(guest.patienceRatio) ? guest.patienceRatio : 1;
    if (!pinned && patience < 0.3 && habit !== GUEST_HABIT.WATCH && habit !== GUEST_HABIT.NOTES) return null;
    if (!pinned && talking && habit !== GUEST_HABIT.TOAST) return null;
    const tableHash = [...String(guest.tableId ?? "")].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    // 건배는 테이블 시계를 같이 써서 둘이 동시에 잔을 든다.
    const clock = habit === GUEST_HABIT.TOAST ? tick + tableHash * 37 + 180 : tick + life.offset;
    let phase = habitPhase(habit, clock, { hurry: 1 - patience });
    // 평론가는 요리를 받으면 바로 수첩을 꺼내 한참 적는다.
    if (kind === "critic" && eating && reactAge < 60 + HABIT_TIMING[GUEST_HABIT.NOTES].active) {
      phase = { habit, age: reactAge - 60, length: HABIT_TIMING[GUEST_HABIT.NOTES].active };
    }
    if (pinned) phase = { habit, age: HABIT_SHOWCASE_AGE[habit], length: HABIT_TIMING[habit].active };
    const props = this._guestProps;
    const facing = life.facing ?? guest.direction;
    const side = propSide(facing);
    // 먹기(r12): 요리를 받은 손님은 버릇 대신 숟가락으로 한 입씩 떠먹고 오물오물 씹는다.
    // 평론가가 수첩에 적는 동안과 일행이 건배하는 순간은 그쪽을 먼저 보인다.
    const criticNotes = kind === "critic" && phase?.habit === GUEST_HABIT.NOTES;
    const toasting = habit === GUEST_HABIT.TOAST && phase;
    if (eating && !criticNotes && !toasting) {
      const bite = eatBite(qaEat ? (life.offset % 2 ? 14 : 26) : tick + life.offset);
      pose.direction = facing;
      if (bite.chew && !this._calm) pose.lift = Math.floor((tick + life.offset) / 5) % 2;
      else if (bite.scoop && !this._calm) pose.lift = 0;
      props.spoon(guest.x, guest.y - pose.lift, side, this._calm ? 0.5 : bite.raise, { loaded: bite.loaded });
      life.habit = "eat";
      return "eat";
    }
    if (!phase) return null;
    const age = phase.age;
    // 소품은 그림이 들썩인 만큼 같이 올라간다.
    const footY = guest.y - pose.lift;
    switch (habit) {
      case GUEST_HABIT.NOTES:
        pose.direction = facing;
        props.notebook(guest.x, footY, side, age);
        break;
      case GUEST_HABIT.TOAST: {
        const toward = partner && partner.x < guest.x ? -1 : 1;
        pose.direction = toward > 0 ? "RIGHT" : "LEFT";
        const raise = toastRaise(age);
        props.mug(guest.x, footY, toward, raise, { tilt: age >= TOAST_CLINK_AGE - 4 && age < TOAST_CLINK_AGE + 10 });
        if (age >= TOAST_CLINK_AGE && age < TOAST_CLINK_AGE + 6) pose.lift = Math.max(pose.lift, 1);
        // 쨍 반짝임은 왼쪽 사람이 한 번만 그린다(두 잔 사이 위).
        if (partner && toward > 0) props.clink((guest.x + partner.x) / 2, guest.y - 34, age - TOAST_CLINK_AGE);
        break;
      }
      case GUEST_HABIT.WATCH:
        pose.direction = age < 34 ? "DOWN" : directionToward(guest, this._doorPoint ?? { x: guest.x, y: guest.y + 100 });
        if (age < 40) props.watch(guest.x, footY, side, age);
        break;
      case GUEST_HABIT.SIP: {
        pose.direction = facing;
        const raise = sipRaise(age);
        props.mug(guest.x, footY, side, raise);
        break;
      }
      case GUEST_HABIT.FIRE:
        if (this._fireplacePoint) pose.direction = sideGlance(guest, this._fireplacePoint, facing);
        if (!this._calm && age > 20 && age < 70) pose.lift = Math.max(pose.lift, (Math.floor(age / 18) % 2));
        if ((age === 24 || (pinned && !life.qaEmoted)) && life.emoteIndex < 0) {
          life.qaEmoted = pinned;
          this._startEmote(life, EMOTE.NOTE, pinned ? 900 : 66);
        }
        break;
      case GUEST_HABIT.DECOR:
        if (decor) pose.direction = sideGlance(guest, decor, facing);
        if ((age === 12 || (pinned && !life.qaEmoted)) && life.emoteIndex < 0) {
          life.qaEmoted = pinned;
          this._startEmote(life, EMOTE.SPARKLE, pinned ? 900 : 72);
        }
        break;
      default:
        return null;
    }
    life.habit = habit;
    return habit;
  }

  /** 손님 자리에서 9칸 안의 새로 들인 장식(성장 장식의 focus) 중 가장 가까운 곳. 없으면 null. */
  _nearestDecorFocus(guest) {
    let best = null;
    let bestDistance = TILE_SIZE * 9;
    for (const point of this._decorFoci) {
      const distance = Math.hypot(point.x - guest.x, point.y - guest.y);
      if (distance < bestDistance) {
        best = point;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** 손님별 표시 상태(위상, 반응 말풍선). 게임 상태가 아니라 화면 연출용 기억이다. */
  _guestLifeFor(guest) {
    let life = this._guestLife.get(guest.guestId);
    if (!life) {
      let h = 2166136261;
      for (const char of String(guest.guestId)) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
      life = { phase: ((h >>> 0) % 6283) / 1000, offset: (h >>> 8) % 600, lastReaction: null, emote: null, emoteIndex: -1, emoteBorn: 0, emoteTicks: 0 };
      this._guestLife.set(guest.guestId, life);
    }
    return life;
  }

  /**
   * 앉은 손님의 작은 움직임: 숨쉬듯 1px 오르내리고, 가끔 고개를 돌려 화면 쪽을 본다. 먹는 중에는
   * 더 빨리 들썩인다. 걷는 손님은 걸음 프레임이 있으니 건드리지 않는다.
   */
  _seatedIdle(guest, life) {
    if (guest.moving || !guest.seated) return { lift: 0, direction: null };
    const t = this._renderTick + life.offset;
    const eating = guest.reactionKind === "SUCCESS";
    // 먹는 동안의 들썩임은 숟가락 몸짓(_applySeatedHabit의 먹기)이 씹을 때만 준다.
    const lift = eating ? 0 : (Math.sin(t * 0.06 + life.phase) > 0.55 ? 1 : 0);
    const lookAround = !eating && (t % 420) < 50;
    return { lift, direction: lookAround ? "DOWN" : null };
  }

  /**
   * 요리를 받는 순간(반응이 SUCCESS로 바뀔 때) 손님이 아래로 꾹 눌렸다가 위로 쭉 늘어나며 돌아온다.
   * 발 기준(anchor 0.9)이라 발은 제자리에 있다. 표시 전용.
   */
  _applyGuestSquash(sprite, guest, life) {
    if (guest.reactionKind === "SUCCESS" && life.squashReaction !== "SUCCESS") life.squashBorn = this._renderTick;
    life.squashReaction = guest.reactionKind ?? null;
    if (life.squashBorn === undefined || this._calm) return;
    const age = this._renderTick - life.squashBorn;
    if (age < 0 || age >= GUEST_SQUASH_TICKS) return;
    const t = age / GUEST_SQUASH_TICKS;
    // 처음엔 눌리고(0.82), 그다음 늘어나고(1.12), 잦아든다.
    const stretch = 1 + Math.sin(t * Math.PI * 2 - 0.6) * 0.14 * (1 - t);
    sprite.scale.y *= stretch;
    sprite.scale.x *= 1 / Math.sqrt(stretch);
  }

  /**
   * 손님 머리 옆 감정 말풍선: 요리를 받으면 하트, 놓치거나 재료가 없으면 화남, 인내심이 바닥이면
   * 땀방울, 여유 있게 기다리면 가끔 음표. 주문 말풍선과 겹치지 않게 오른쪽 위에 띄운다.
   */
  _syncGuestEmote(guest, life) {
    const texture = this._textures.get(ART_PATH.emotes);
    if (!texture) return;
    if (guest.reactionKind && guest.reactionKind !== life.lastReaction) {
      this._startEmote(life, guest.reactionKind === "SUCCESS" ? EMOTE.HEART : EMOTE.ANGRY, 150);
    }
    life.lastReaction = guest.reactionKind ?? life.lastReaction;
    if (this._popupOwners?.has(guest.guestId)) {
      // 판매 글자가 끝날 때까지 감정 말풍선은 숨기고 나이를 멈춘다(끝나면 처음부터 톡 튀어나온다).
      if (life.emoteIndex >= 0) life.emoteBorn += 1;
      if (life.emote) life.emote.visible = false;
      return;
    }
    const age = this._renderTick - life.emoteBorn;
    if (life.emoteIndex >= 0 && age >= life.emoteTicks) life.emoteIndex = -1;
    if (life.emoteIndex < 0 && guest.waitingOrder && Number.isFinite(guest.patienceRatio)) {
      const t = this._renderTick + life.offset;
      if (guest.patienceRatio <= 0.3) this._startEmote(life, EMOTE.SWEAT, 70);
      else if (guest.patienceRatio > 0.65 && t % 520 === 0) this._startEmote(life, EMOTE.NOTE, 80);
    }
    if (life.emoteIndex < 0) {
      if (life.emote) life.emote.visible = false;
      return;
    }
    if (!life.emote) {
      life.emote = new PIXI.Sprite(new PIXI.Texture({ source: texture.source, frame: new PIXI.Rectangle(0, 0, 16, 16) }));
      life.emote.label = `emote.${guest.guestId}`;
      life.emote.anchor.set(0.5, 1);
      this._containers.overlay.addChild(life.emote);
    }
    const emote = life.emote;
    if (emote._index !== life.emoteIndex) {
      emote._index = life.emoteIndex;
      emote.texture.frame = new PIXI.Rectangle(life.emoteIndex * 16, 0, 16, 16);
      emote.texture.updateUvs();
    }
    const ageNow = this._renderTick - life.emoteBorn;
    emote.visible = true;
    emote.scale.set(ageNow < POP_TICKS ? Math.max(0.05, easeOutBack(ageNow / POP_TICKS)) : 1);
    emote.alpha = ageNow > life.emoteTicks - 20 ? Math.max(0, (life.emoteTicks - ageNow) / 20) : 1;
    const besideBubble = guest.waitingOrder && !guest.moving;
    // 말풍선이 떠 있으면 감정 말풍선은 그 오른쪽 끝 옆에 둔다(겹치지 않게).
    const besideSpeech = !besideBubble && life.speech?.visible && (life.speechDuck ?? 1) > 0;
    emote.x = Math.round(guest.x) + (besideBubble ? 20 : besideSpeech ? Math.ceil((life.speechWidth ?? 0) / 2) + 9 : 9);
    emote.y = Math.round(guest.y) - GUEST_VISUAL_HEIGHT_PX + (besideBubble ? -10 : -2) - Math.min(6, Math.floor(ageNow / 10));
  }

  _destroyGuestLife(life) {
    life.emote?.destroy();
    life.badge?.destroy();
    life.speech?.destroy({ children: true });
  }

  /**
   * 손님 종류 배지: 머리 왼쪽 위의 작은 색 칸과 점 그림(번개=급한 손님, 하트=단골,
   * 별=미식 평론가, 두 사람=일행). 감정 말풍선은 오른쪽, 주문 말풍선은 가운데라 겹치지 않는다.
   */
  _syncGuestBadge(guest, life, idle) {
    const badge = guestBadgeFor(guest.guestKind);
    if (!badge) {
      if (life.badge) life.badge.visible = false;
      return;
    }
    if (!life.badge || life.badgeKind !== guest.guestKind) {
      life.badge?.destroy();
      const graphics = new PIXI.Graphics();
      graphics.label = `guest-badge.${guest.guestId}`;
      const size = GUEST_BADGE_SIZE;
      graphics.rect(-1, -1, size + 2, size + 2).fill({ color: 0x2a1712 });
      graphics.rect(0, 0, size, size).fill({ color: badge.color });
      badge.glyph.forEach((row, y) => {
        [...row].forEach((cell, x) => {
          if (cell === "X") graphics.rect(2 + x * GUEST_BADGE_PIXEL, 2 + y * GUEST_BADGE_PIXEL, GUEST_BADGE_PIXEL, GUEST_BADGE_PIXEL).fill({ color: 0xfff4dc });
        });
      });
      this._containers.overlay.addChild(graphics);
      life.badge = graphics;
      life.badgeKind = guest.guestKind;
    }
    life.badge.visible = true;
    life.badge.x = Math.round(guest.x) - 16;
    life.badge.y = Math.round(guest.y) - GUEST_VISUAL_HEIGHT_PX + 4 - (idle?.lift ?? 0);
  }

  /**
   * 손님 말풍선(짧은 한마디): 자리에 앉을 때, 오래 기다릴 때, 요리를 받았을 때, 화나서 떠날 때.
   * 문장은 PrototypeHubAdapter가 t()로 만들어 넘긴다. 시끄럽지 않게 한 번에 3개까지,
   * 새 말풍선 사이에 간격을 둔다. 화난 퇴장은 중요한 정보라 간격을 기다리지 않는다.
   */
  _syncGuestSpeech(guest, life) {
    const lines = guest.chatter;
    if (lines) {
      if (guest.seated && !life.chatSeated) {
        life.chatSeated = true;
        if (lines.arrive) this._queueSpeech(life, lines.arrive, false);
      }
      if (guest.waitingOrder && Number.isFinite(guest.patienceRatio)
        && guest.patienceRatio <= SPEECH_WAIT_LONG_RATIO && !life.chatWaitShown) {
        life.chatWaitShown = true;
        if (lines.waitLong) this._queueSpeech(life, lines.waitLong, false);
      }
      if (guest.reactionKind && guest.reactionKind !== life.chatReaction) {
        life.chatReaction = guest.reactionKind;
        // 요리를 받았거나 화가 났으면 그 전 말("아직인가…")은 낡은 말이라 바로 거둔다.
        if (life.speech) life.speech.visible = false;
        if (guest.reactionKind === "SUCCESS") {
          const text = guest.favoriteServed ? lines.favoriteGreat : lines.great;
          if (text) this._queueSpeech(life, text, false);
        } else if (lines.angry) {
          this._queueSpeech(life, lines.angry, true);
        }
      }
    }
    // 머리 위에 판매 글자가 떠 있는 동안에는 새 말풍선을 띄우지 않고 기다린다(기다리는 동안 버리지 않는다).
    const ducked = this._popupOwners?.has(guest.guestId) ?? false;
    if (life.speechPending && ducked) life.speechPending.queuedTick = this._renderTick;
    if (life.speechPending && this._renderTick - life.speechPending.queuedTick > SPEECH_PENDING_TICKS) life.speechPending = null;
    if (life.speechPending && !ducked) {
      const visible = [...this._guestLife.values()].filter((other) => other.speech?.visible).length;
      const free = this._renderTick - this._lastSpeechTick >= SPEECH_GAP_TICKS && visible < SPEECH_MAX_VISIBLE;
      if (life.speechPending.urgent || free) {
        this._showSpeech(guest, life, life.speechPending.text);
        life.speechPending = null;
      }
    }
    const speech = life.speech;
    if (!speech?.visible) return;
    // 이미 떠 있던 말풍선은 글자가 떠 있는 동안 바로 숨고 나이를 멈췄다가, 끝나면 서서히 다시 보인다.
    if (ducked) life.speechBorn += 1;
    life.speechDuck = ducked ? 0 : Math.min(1, (life.speechDuck ?? 1) + 0.2);
    const age = this._renderTick - life.speechBorn;
    if (age >= SPEECH_SHOW_TICKS) {
      speech.visible = false;
      return;
    }
    speech.scale.set(age < POP_TICKS ? Math.max(0.05, easeOutBack(age / POP_TICKS)) : 1);
    speech.alpha = (age > SPEECH_SHOW_TICKS - 20 ? Math.max(0, (SPEECH_SHOW_TICKS - age) / 20) : 1) * life.speechDuck;
    const aboveMarker = guest.waitingOrder && !guest.moving;
    speech.x = Math.round(guest.x);
    speech.y = Math.round(guest.y) - GUEST_VISUAL_HEIGHT_PX - (aboveMarker ? 30 : 4);
  }

  _queueSpeech(life, text, urgent) {
    life.speechPending = { text, urgent, queuedTick: this._renderTick };
  }

  _showSpeech(guest, life, text) {
    if (!life.speech) {
      const container = new PIXI.Container();
      container.label = `guest-speech.${guest.guestId}`;
      const background = new PIXI.Graphics();
      const label = new PIXI.Text({
        text: "",
        style: { fontFamily: "Pixelify Sans, monospace", fontSize: 10, fill: 0x2a1712 },
      });
      label.anchor.set(0.5, 1);
      container.addChild(background, label);
      this._containers.overlay.addChild(container);
      life.speech = container;
    }
    const [background, label] = life.speech.children;
    if (label.text !== text) label.text = text;
    const width = Math.ceil(label.width) + 8;
    const height = Math.ceil(label.height) + 4;
    life.speechWidth = width;
    // 꼬리(아래 가운데 삼각형)가 손님 머리를 가리킨다.
    background.clear();
    background.rect(-width / 2 - 1, -height - 5, width + 2, height + 2).fill({ color: 0x2a1712 });
    background.rect(-width / 2, -height - 4, width, height).fill({ color: 0xfff4dc });
    background.poly([-3, -4, 3, -4, 0, 0]).fill({ color: 0xfff4dc });
    label.y = -6;
    life.speech.visible = true;
    life.speechBorn = this._renderTick;
    this._lastSpeechTick = this._renderTick;
  }

  /**
   * 첫날 안내: 가리킬 곳 위에서 통통 튀는 노란 화살표, 그 둘레의 빛나는 테두리, 화살표 위 한 줄 문장.
   * 그림 파일 없이 Graphics로 그린다. 가장자리 어둡게(vignette)에 묻히지 않게 화면 좌표 층(worldHud)에
   * 두고, 가리킬 곳이 화면 밖이면 화면 가장자리에서 그쪽을 향하게 돌린다. 게임 상태는 건드리지 않는다.
   */
  _syncHintPointer(hint, cameraOrigin) {
    if (!hint) {
      if (this._hintPointer) this._hintPointer.visible = false;
      return;
    }
    if (!this._hintPointer) {
      const container = new PIXI.Container();
      container.label = "onboarding-hint";
      const glow = new PIXI.Graphics();
      const arrow = new PIXI.Graphics();
      // 아래를 가리키는 화살표(끝점이 0,0).
      arrow.poly([-8, -20, 8, -20, 8, -11, 15, -11, 0, 3, -15, -11, -8, -11]).fill({ color: 0x2a1712 });
      arrow.poly([-6, -18, 6, -18, 6, -9, 10, -9, 0, 0, -10, -9, -6, -9]).fill({ color: 0xffd25e });
      arrow.rect(-4, -17, 3, 7).fill({ color: 0xfff7d6 });
      const bubble = new PIXI.Graphics();
      const label = new PIXI.Text({
        text: "",
        style: { fontFamily: "Pixelify Sans, monospace", fontSize: 10, fill: 0x2a1712 },
      });
      label.anchor.set(0.5, 1);
      container.addChild(glow, arrow, bubble, label);
      this._containers.worldHud.addChild(container);
      this._hintPointer = container;
      this._hintPointerKey = "";
    }
    const container = this._hintPointer;
    const [glow, arrow, bubble, label] = container.children;
    container.visible = true;
    // 가장자리 어둡게보다 위에 둔다(창 크기가 바뀌면 vignette가 다시 들어올 수 있다).
    if (container.parent && container.parent.children.at(-1) !== container) container.parent.addChild(container);
    const camX = cameraOrigin?.x ?? 0;
    const camY = cameraOrigin?.y ?? 0;
    const viewW = this._viewport.width;
    const viewH = this._viewport.height;
    const isGuest = hint.kind === "guest";
    // 화면 좌표. 설비는 상호작용 표시 위, 손님은 주문 말풍선 위를 가리킨다.
    const targetX = Math.round(hint.x - camX);
    const targetY = Math.round((isGuest ? hint.y - GUEST_VISUAL_HEIGHT_PX - 26 : hint.y - 26) - camY);
    const bounce = Math.round(Math.abs(Math.sin(this._renderTick * 0.1)) * 4);
    const margin = 26;
    const onScreen = targetX >= margin && targetX <= viewW - margin && targetY >= margin && targetY <= viewH - 4;

    const pulse = 0.45 + 0.4 * Math.abs(Math.sin(this._renderTick * 0.06));
    glow.clear();
    if (isGuest) {
      glow.ellipse(Math.round(hint.x - camX), Math.round(hint.y - camY) + 1, 14, 6).stroke({ width: 2, color: 0xffd25e, alpha: pulse });
    } else {
      // 설비 그림은 칸 위로 솟아 있으므로 테두리도 위로 늘린다.
      const w = hint.w ?? 32;
      const h = hint.h ?? 32;
      glow.rect(Math.round(hint.x - w / 2 - camX) - 4, Math.round(hint.y - camY) - 16, w + 8, h + 18)
        .stroke({ width: 2, color: 0xffd25e, alpha: pulse });
    }

    let tipX = targetX;
    let tipY = targetY;
    if (onScreen) {
      arrow.rotation = 0;
      arrow.position.set(tipX, tipY - bounce);
    } else {
      // 화면 밖: 가장자리 안쪽에 붙이고 가리킬 곳 쪽으로 돌린다(화살표 그림은 아래가 0도).
      tipX = Math.min(Math.max(targetX, margin), viewW - margin);
      tipY = Math.min(Math.max(targetY, margin + 18), viewH - margin);
      const angle = Math.atan2(targetY - tipY, targetX - tipX);
      arrow.rotation = angle - Math.PI / 2;
      arrow.position.set(tipX + Math.cos(angle) * bounce, tipY + Math.sin(angle) * bounce);
    }

    const key = `${hint.id}|${hint.text}`;
    if (this._hintPointerKey !== key) {
      this._hintPointerKey = key;
      label.text = hint.text;
      const width = Math.ceil(label.width) + 10;
      const height = Math.ceil(label.height) + 4;
      bubble.clear();
      bubble.rect(-width / 2 - 1, -height - 1, width + 2, height + 2).fill({ color: 0x2a1712 });
      bubble.rect(-width / 2, -height, width, height).fill({ color: 0xffe9a8 });
      bubble._size = { width, height };
    }
    const { width, height } = bubble._size;
    // 문장은 화살표 위(화면 밖을 가리킬 때는 화살표 옆). 화면 끝에 잘리지 않게 안쪽으로 붙인다.
    const halfWidth = width / 2 + 2;
    const besideX = onScreen ? tipX : tipX + (targetX < tipX ? halfWidth + 14 : targetX > tipX ? -halfWidth - 14 : 0);
    const bubbleX = Math.round(Math.min(Math.max(besideX, halfWidth), viewW - halfWidth));
    const preferredBottom = onScreen ? tipY - bounce - 22 : tipY + (targetY < tipY ? height + 16 : -22);
    const bubbleBottom = Math.round(Math.min(Math.max(preferredBottom, height + 3), viewH - 3));
    bubble.position.set(bubbleX, bubbleBottom);
    label.position.set(bubbleX, bubbleBottom - 2);
  }

  _startEmote(life, index, ticks) {
    life.emoteIndex = index;
    life.emoteBorn = this._renderTick;
    life.emoteTicks = ticks;
  }

  /**
   * 손님 머리 위 표시.
   * - 앉았지만 아직 주문을 안 받은 손님: 느낌표 표시.
   * - 주문을 넣고 기다리는 손님: 말풍선 안에 원하는 요리 아이콘, 그 아래 인내심 막대
   *   (초록 → 노랑 → 빨강). 들고 있는 요리가 맞으면 말풍선을 키운다.
   * 마커 하나는 Container이고 자식이 [느낌표, 말풍선, 요리 아이콘, 인내심 막대] 순서다.
   */
  _syncOrderMarkers(guests) {
    const markerTexture = this._textures.get(HUD_ICON_PATH["world.interaction_marker"]);
    const bubbleTexture = this._textures.get(ART_PATH.orderBubble);
    const seen = new Set();
    const bob = Math.round(Math.sin(this._renderTick * 0.12) * 2);
    for (const guest of guests) {
      if (!markerTexture || !guest.waitingOrder || guest.moving) continue;
      seen.add(guest.guestId);
      let marker = this._orderMarkers.get(guest.guestId);
      if (!marker) {
        marker = new PIXI.Container();
        marker.label = `order-marker.${guest.guestId}`;
        const exclamation = new PIXI.Sprite(markerTexture);
        exclamation.anchor.set(0.5, 1);
        const bubble = new PIXI.Sprite(bubbleTexture ?? PIXI.Texture.EMPTY);
        bubble.anchor.set(0.5, 1);
        const dish = new PIXI.Sprite(PIXI.Texture.EMPTY);
        dish.anchor.set(0.5, 0.5);
        const patience = new PIXI.Graphics();
        marker.addChild(exclamation, bubble, dish, patience);
        this._containers.overlay.addChild(marker);
        this._orderMarkers.set(guest.guestId, marker);
        marker._popTick = this._renderTick;
      }
      const [exclamation, bubble, dish, patience] = marker.children;
      const dishPath = guest.orderRecipeId ? RECIPE_TEXTURE_PATH[guest.orderRecipeId] : null;
      const dishTexture = dishPath ? this._textures.get(dishPath) : null;
      const showBubble = Boolean(dishTexture && bubbleTexture);
      exclamation.visible = !showBubble;
      bubble.visible = showBubble;
      dish.visible = showBubble;
      patience.visible = showBubble && Number.isFinite(guest.patienceRatio);
      // 느낌표가 주문 말풍선으로 바뀌는 순간 다시 한 번 튀어나오게 한다.
      if (marker._showedBubble !== showBubble) {
        if (marker._showedBubble !== undefined) marker._popTick = this._renderTick;
        marker._showedBubble = showBubble;
      }
      const popAge = this._renderTick - (marker._popTick ?? -POP_TICKS);
      marker.scale.set(popAge < POP_TICKS ? Math.max(0.05, easeOutBack(popAge / POP_TICKS)) : 1);
      marker.x = Math.round(guest.x);
      marker.y = Math.round(guest.y) - GUEST_VISUAL_HEIGHT_PX - 2 + bob;
      if (!showBubble) {
        const size = 14;
        exclamation.width = size;
        exclamation.height = size;
        exclamation.alpha = 0.85;
        continue;
      }
      const scale = guest.matchesCarriedDish ? 1.25 : 1;
      bubble.scale.set(scale);
      if (dish.texture !== dishTexture) dish.texture = dishTexture;
      dish.width = 18 * scale;
      dish.height = 18 * scale;
      dish.y = -Math.round(17 * scale);
      if (patience.visible) {
        const ratio = Math.max(0, Math.min(1, guest.patienceRatio));
        const color = ratio > 0.5 ? 0x6cc04a : ratio > 0.25 ? 0xe8b83a : 0xd8443a;
        const width = 22;
        // 거의 다 떨어지면 깜빡여서 눈에 띄게 한다.
        const blinkOff = ratio <= 0.25 && Math.floor(this._renderTick / 8) % 2 === 1;
        patience.clear();
        patience.rect(-width / 2 - 1, 1, width + 2, 5).fill({ color: 0x2a1712 });
        if (!blinkOff) patience.rect(-width / 2, 2, Math.max(1, Math.round(width * ratio)), 3).fill({ color });
      }
    }
    for (const [guestId, marker] of [...this._orderMarkers]) {
      if (!seen.has(guestId)) {
        marker.destroy({ children: true });
        this._orderMarkers.delete(guestId);
      }
    }
    for (const marker of this._zoneMarkerSprites) {
      if (marker._baseY === undefined) marker._baseY = marker.y;
      marker.y = marker._baseY + bob;
    }
  }

  _applyFrame(sprite, frame) {
    const texture = sprite.texture;
    if (!texture || texture === PIXI.Texture.EMPTY) return;
    // orig도 같이 바꿔야 한다. Pixi 8 Texture는 frame 없이 만들면 orig가 처음 frame(시트 전체
    // 576×256)을 가리키고, frame만 새 Rectangle로 바꾸면 orig가 시트 크기로 남는다. 그러면
    // Sprite가 64×64 칸을 시트 비율(2.25:1)로 늘려 그려 캐릭터가 납작하고 뚱뚱해진다.
    const rect = new PIXI.Rectangle(frame.x, frame.y, frame.width, frame.height);
    texture.frame = rect;
    texture.orig = rect;
    texture.noFrame = false;
    texture.update();
  }

  _sortEntitiesByFootY() {
    const children = [...this._containers.entity.children];
    const footY = (child) => child._sortY ?? child.y;
    children.sort((a, b) => (footY(a) - footY(b)) || (a.label ?? "").localeCompare(b.label ?? ""));
    children.forEach((child, index) => { child.zIndex = index; });
    this._containers.entity.sortableChildren = true;
  }

  _syncCarriedDish(carriedDish, player, pose = null) {
    // 서빙 연출(_updateShape "plate")이 요리가 날아갈 출발점으로 쓴다: 주인장 머리 위.
    if (player) {
      this._serveOrigin = {
        x: Math.round(player.x + (pose?.headDx ?? 0)),
        y: Math.round(player.y - 47 - (pose?.lift ?? 0) + (pose?.headDy ?? 0)),
        tick: this._renderTick,
        carrying: Boolean(carriedDish),
      };
    }
    if (!carriedDish || !player) {
      if (this._carriedDishSprite) {
        this._carriedDishSprite.destroy();
        this._carriedDishSprite = null;
      }
      return;
    }
    const texturePath = resolveCarriedDishTexturePath(carriedDish);
    if (!texturePath) throw new Error(`등록되지 않은 carried dish recipe texture입니다: ${carriedDish.recipeId}`);
    if (!this._carriedDishSprite || this._carriedDishSprite.label !== carriedDish.recipeId) {
      this._carriedDishSprite?.destroy();
      this._carriedDishSprite = new PIXI.Sprite(this._textures.get(texturePath));
      this._carriedDishSprite.label = carriedDish.recipeId;
      this._carriedDishSprite.anchor.set(0.5, 0.5);
      this._carriedDishSprite.width = 24;
      this._carriedDishSprite.height = 24;
      this._carriedDishSprite._baseScale = this._carriedDishSprite.scale.y;
      this._carriedDishSprite._bornTick = this._renderTick;
      // 화로 앞에서 막 완성했으면 냄비에서 주인장 머리 위로 톡 튀어 올라온다.
      const pot = this._stationFx?.potPoint ?? null;
      this._carriedDishSprite._from = pot && Math.hypot(pot.x - player.x, pot.y - player.y) < 96 ? pot : null;
      this._containers.overlay.addChild(this._carriedDishSprite);
    }
    const sprite = this._carriedDishSprite;
    // 요리는 머리 위로 받쳐 든다. 걸음에 맞춰 같이 들썩이고, 몸이 기울거나 눌리면 머리를 따라간다.
    const targetX = Math.round(player.x + (pose?.headDx ?? 0));
    const targetY = Math.round(player.y - 47 - (pose?.lift ?? 0) + (pose?.headDy ?? 0));
    const age = this._renderTick - (sprite._bornTick ?? -Infinity);
    if (!this._calm && age >= 0 && age < CARRIED_DISH_POP_TICKS) {
      const t = age / CARRIED_DISH_POP_TICKS;
      const from = sprite._from ?? { x: targetX, y: targetY + 8 };
      const e = easeOutCubic(t);
      sprite.x = Math.round(from.x + (targetX - from.x) * e);
      sprite.y = Math.round(from.y + (targetY - from.y) * e - Math.sin(t * Math.PI) * 14);
      sprite.scale.set(sprite._baseScale * (0.55 + 0.45 * easeOutBack(t)));
      return;
    }
    // 머리 위에 내려앉으면 납작하게 눌렸다가(가로로 퍼지고) 돌아온다.
    const squashAge = age - CARRIED_DISH_POP_TICKS;
    if (!this._calm && squashAge >= 0 && squashAge < CARRIED_DISH_SQUASH_TICKS) {
      const k = Math.sin((squashAge / CARRIED_DISH_SQUASH_TICKS) * Math.PI) * (1 - squashAge / (CARRIED_DISH_SQUASH_TICKS * 1.6));
      sprite.scale.set(sprite._baseScale * (1 + 0.26 * k), sprite._baseScale * (1 - 0.3 * k));
      sprite.x = targetX;
      sprite.y = Math.round(targetY + 3 * k);
      return;
    }
    sprite.scale.set(sprite._baseScale);
    sprite.x = targetX;
    sprite.y = targetY;
  }

  /** vfxContainer 동기화 — VfxSystem.update()가 계산해준 활성 인스턴스만큼만 스프라이트를 유지한다. */
  _syncVfxSprites(vfxEvents) {
    const seen = new Set();
    for (const event of vfxEvents) {
      seen.add(event.instanceId);
      let sprite = this._vfxSprites.get(event.instanceId);
      if (event.kind === "shape") {
        if (!sprite) {
          sprite = this._createShape(event);
          if (!sprite) continue;
          sprite.label = event.instanceId;
          sprite._bornTick = this._renderTick;
          this._containers.vfx.addChild(sprite);
          this._vfxSprites.set(event.instanceId, sprite);
        }
        this._updateShape(sprite, event);
        continue;
      }
      if (event.kind === "text") {
        if (!sprite) {
          sprite = this._createFloatingText(event);
          sprite.label = event.instanceId;
          sprite._bornTick = this._renderTick;
          this._containers.vfx.addChild(sprite);
          this._vfxSprites.set(event.instanceId, sprite);
        }
        sprite.x = Math.round(event.x);
        sprite.y = Math.round(event.y);
        sprite.alpha = event.alpha;
        const textAge = this._renderTick - (sprite._bornTick ?? 0);
        sprite.scale.set(textAge < POP_TICKS ? 0.5 + 0.5 * easeOutBack(textAge / POP_TICKS) : 1);
        continue;
      }
      if (!sprite) {
        const texturePath = VFX_TEXTURE_PATH[event.vfxId];
        if (!texturePath) continue;
        sprite = new PIXI.Sprite(this._frameTexture(texturePath));
        sprite._ownsFrameTexture = true;
        sprite.label = event.instanceId;
        sprite.anchor.set(0.5, event.anchor === "BOTTOM_CENTER" ? 1 : 0.5);
        this._containers.vfx.addChild(sprite);
        this._vfxSprites.set(event.instanceId, sprite);
        if (event.vfxId === "vfx.sale_success") this._spawnCoins(event.x, event.y);
      }
      sprite.x = Math.round(event.x);
      sprite.y = Math.round(event.y);
      this._applyFrame(sprite, this._plannedFrame(sprite, event));
    }
    for (const [instanceId, sprite] of [...this._vfxSprites]) {
      if (!seen.has(instanceId)) {
        this._destroyVfxSprite(sprite);
        this._vfxSprites.delete(instanceId);
      }
    }
    this._updateCoins();
  }

  /**
   * VFX_FRAME_PLAN이 있는 시트는 진행도로 칸을 다시 고르고, 처음엔 톡 커지며 나타났다가 끝에서 오그라든다.
   * 진행도는 simulationTimeMs에서 나오므로 시계가 멈추면 연출도 그 칸에 멈춘다.
   */
  _plannedFrame(sprite, event) {
    const plan = VFX_FRAME_PLAN[event.vfxId];
    if (!plan || !Number.isFinite(event.progress)) return event.frame;
    const p = event.progress;
    const index = plan.frames[Math.min(plan.frames.length - 1, Math.floor(p * plan.frames.length))];
    const { width, height } = event.frame;
    const columns = Math.max(1, Math.round(sprite.texture.source.width / width));
    // 끝은 반투명하게 옅어지면 흐린 회색 덩어리처럼 보이므로, 또렷한 채로 작게 오그라들며 사라진다.
    const out = p < plan.fadeFrom ? 0 : (p - plan.fadeFrom) / (1 - plan.fadeFrom);
    let scale = 1;
    if (!this._calm && p < plan.popUntil) scale = 0.6 + 0.4 * easeOutBack(p / plan.popUntil);
    else if (out > 0) scale = Math.max(0, 1 - out * out);
    sprite.alpha = this._calm && out > 0 ? 1 - out : 1;
    sprite.scale.set(scale);
    return { x: (index % columns) * width, y: Math.floor(index / columns) * height, width, height };
  }

  /** 시트 프레임 스프라이트만 자기 프레임 텍스처를 가진다. 글자·도형·요리 그림은 공유 텍스처라 그대로 둔다. */
  _destroyVfxSprite(sprite) {
    if (sprite._ownsFrameTexture) sprite.texture?.destroy(false);
    sprite.destroy({ children: true });
  }

  /** 떠오르는 글자. icon "coin"이면 금화 그림을 앞에 붙여 돈이라는 걸 바로 알게 한다. */
  _createFloatingText(event) {
    const text = new PIXI.Text({
      text: event.text,
      style: {
        fontFamily: "Pixelify Sans, monospace",
        fontSize: event.size ?? 13,
        fontWeight: "bold",
        fill: event.color,
        // 나무 바닥·러그·말풍선 위에서도 읽히게 두꺼운 테두리와 아래로 1px 그림자를 준다.
        stroke: { color: 0x1a0e08, width: 4, join: "round" },
        dropShadow: { color: 0x000000, alpha: 0.6, angle: Math.PI / 2, distance: 2, blur: 0 },
        letterSpacing: 1,
      },
    });
    text.anchor.set(0.5, 1);
    const coinTexture = event.icon === "coin" ? this._textures.get(HUD_ICON_PATH["hud.gold"]) : null;
    if (!coinTexture) return text;
    const container = new PIXI.Container();
    const coin = new PIXI.Sprite(coinTexture);
    const coinSize = Math.round((event.size ?? 13) * 0.95);
    coin.anchor.set(0.5, 1);
    coin.width = coinSize;
    coin.height = coinSize;
    const gap = 0;
    const total = coinSize + gap + text.width;
    coin.x = -total / 2 + coinSize / 2;
    coin.y = -2;
    text.x = -total / 2 + coinSize + gap + text.width / 2;
    container.addChild(coin, text);
    return container;
  }

  _createShape(event) {
    if (event.shape === "plate") {
      const path = event.recipeId ? RECIPE_TEXTURE_PATH[event.recipeId] : null;
      const texture = path ? this._textures.get(path) : null;
      if (!texture) return null;
      const container = new PIXI.Container();
      const shadow = new PIXI.Graphics();
      shadow.ellipse(0, 0, 9, 3).fill({ color: 0x1a0e08, alpha: 0.45 });
      const dish = new PIXI.Sprite(texture);
      dish.anchor.set(0.5, 1);
      dish.width = 20;
      dish.height = 20;
      dish._baseScale = dish.scale.y;
      // r13-craft: 탁자에 내려앉은 뒤 갓 나온 요리에서 김이 몇 가닥 오른다.
      const steam = new PIXI.Graphics();
      container.addChild(shadow, dish, steam);
      // 주인장이 막 요리를 들고 있었거나(또는 바로 곁에 서 있으면) 그 머리 위에서 탁자로 날아간다.
      const origin = this._serveOrigin;
      const rest = { x: event.x, y: event.y - 10 };
      if (origin && this._renderTick - origin.tick <= 20 &&
          Math.hypot(origin.x - rest.x, origin.y - rest.y) <= SERVE_ARC_REACH_PX) {
        container._arcFrom = { x: origin.x, y: origin.y };
      }
      return container;
    }
    return new PIXI.Graphics();
  }

  /**
   * 코드로 그리는 연출의 한 프레임. 시작·위치는 VfxSystem(simulationTimeMs), 모양의 튐은 렌더 틱으로
   * 계산한다(기존 글자 연출과 같은 방식). progress는 0~1.
   */
  _updateShape(node, event) {
    // qaShapeAgeHold: QA 사진용으로 서빙 접시를 비행 중 한 순간에 멈춘다(store-showcase &arcHold).
    const held = event.shape === "plate" && Number.isFinite(this.qaShapeAgeHold) ? this.qaShapeAgeHold : null;
    const age = held ?? this._renderTick - (node._bornTick ?? this._renderTick);
    const p = event.progress;
    const calm = this._calm;
    node.x = Math.round(event.x);
    if (event.shape === "plate") {
      // 탁자 위에서 톡 나타나 탁자로 떨어지며 납작하게 눌렸다가 돌아온다.
      const [shadow, dish, steam] = node.children;
      steam?.clear();
      const rest = event.y - 10;
      node.y = Math.round(rest);
      const arcFrom = calm ? null : node._arcFrom;
      // 주인장 머리 위에서 출발했으면 포물선을 그리며 탁자로 날아와 내려앉는다(살짝 돌며).
      if (arcFrom && age < SERVE_ARC_TICKS) {
        const t = age / SERVE_ARC_TICKS;
        const dx = arcFrom.x - node.x;
        const dy = arcFrom.y - rest;
        const peak = 18 + Math.min(14, Math.abs(dx) * 0.12);
        dish.x = Math.round(dx * (1 - t));
        dish.y = Math.round(dy * (1 - t) * (1 - t) - Math.sin(t * Math.PI) * peak);
        dish.rotation = (1 - t) * 0.35 * Math.sign(dx || 1);
        dish.scale.set(dish._baseScale * (1.1 - 0.1 * t));
        shadow.alpha = 0.2 + 0.6 * t;
        shadow.scale.set(0.5 + 0.5 * t);
        node.alpha = 1;
        return;
      }
      dish.x = 0;
      dish.rotation = 0;
      shadow.scale.set(1);
      const landAge = arcFrom ? age - SERVE_ARC_TICKS + 9 : age;
      const dropTicks = 9;
      const fall = calm ? 1 : Math.min(1, landAge / dropTicks);
      const top = event.y - 36;
      dish.y = Math.round((top - rest) * (1 - fall * fall));
      shadow.alpha = 0.3 + 0.7 * fall;
      let squashY = 1;
      if (!calm) {
        if (landAge < dropTicks) squashY = 0.7 + 0.3 * easeOutBack(landAge / dropTicks);
        else if (landAge < dropTicks + 8) squashY = 1 - 0.28 * Math.sin(((landAge - dropTicks) / 8) * Math.PI);
      }
      dish.scale.y = dish._baseScale * squashY;
      dish.scale.x = dish._baseScale / Math.sqrt(squashY);
      node.alpha = p < 0.75 ? 1 : Math.max(0, 1 - (p - 0.75) / 0.25);
      if (steam && !calm && landAge >= dropTicks) {
        // r13-craft: 김 세 가닥이 차례로 올라가며 커지고 옅어진다(접시 윗면에서).
        const since = landAge - dropTicks;
        for (let index = 0; index < 3; index += 1) {
          const local = (since - index * 6) / SERVE_STEAM_TICKS;
          if (local <= 0 || local >= 1) continue;
          const x = (index - 1) * 5 + Math.sin((since + index * 11) * 0.25) * 1.5;
          const y = -16 - local * 16;
          steam.circle(Math.round(x), Math.round(y), 1.5 + local * 3).fill({ color: 0xf2ece4, alpha: 0.65 * (1 - local) * Math.min(1, local * 5) });
        }
      }
      return;
    }
    node.y = Math.round(event.y - GUEST_VISUAL_HEIGHT_PX * 0.55);
    node.clear();
    if (calm) return;
    if (event.shape === "flash") {
      // 완벽 조리: 하얀 원이 잠깐 번지며 옅어진다.
      const radius = 10 + 26 * easeOutCubic(p);
      node.circle(0, 0, radius).fill({ color: event.color, alpha: 0.55 * (1 - p) });
      node.circle(0, 0, radius * 0.45).fill({ color: 0xffffff, alpha: 0.8 * Math.max(0, 1 - p * 2) });
      return;
    }
    if (event.shape === "puff") {
      this._drawFailurePuff(node, event, p);
      return;
    }
    if (event.shape === "burst") {
      // 팁: 주황 빛살 여덟 줄이 바깥으로 튀며 짧아진다.
      const rays = 8;
      const inner = 8 + 16 * easeOutCubic(p);
      const length = 9 * (1 - p);
      for (let index = 0; index < rays; index += 1) {
        const angle = (index / rays) * Math.PI * 2 + 0.2;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        node.moveTo(cos * inner, sin * inner).lineTo(cos * (inner + length), sin * (inner + length));
      }
      node.stroke({ color: event.color, width: 2, alpha: 1 - p * 0.8 });
    }
  }

  /**
   * 주문 실패: 판매 성공의 금빛 반짝임과 짝을 이루는 붉은 연기. 테두리 있는 붉은 연기 덩이가 먹구름
   * 둘레로 부풀며 옅어지고, 깨진 접시 조각 세 개가 튀어 올랐다 떨어진다. 위치·모양은 진행도로만
   * 정해져 난수가 없고, 시계가 멈추면 그 순간에 멈춘다.
   */
  _drawFailurePuff(node, event, p) {
    const OUTLINE = 0x1a0e08;
    // 먹구름 시트(바닥 기준 64px)의 구름 한가운데에 맞춘다.
    node.y = Math.round(event.y - FAILURE_PUFF_RISE_PX);
    const grow = easeOutCubic(Math.min(1, p / 0.55));
    const fade = p < 0.45 ? 1 : Math.max(0, 1 - (p - 0.45) / 0.55);
    // 연기 덩이 아홉 개가 서로 겹쳐 먹구름 둘레에 울퉁불퉁한 고리를 만든다. 아래쪽은 짙게 그늘져 공처럼
    // 반짝이지 않고 연기처럼 보인다.
    const puffs = 9;
    const ring = [];
    for (let index = 0; index < puffs; index += 1) {
      const angle = (index / puffs) * Math.PI * 2 - Math.PI / 2 + 0.25;
      const distance = 16 + 10 * grow;
      const size = [6, 4.5, 5.5, 4, 6.5, 4.5, 5, 4, 5.5][index];
      const radius = Math.max(1, size * (0.55 + 0.45 * grow) * (1 - 0.45 * Math.max(0, p - 0.5)));
      // 연기는 살짝 위로 피어오른다.
      ring.push({ x: Math.cos(angle) * distance, y: Math.sin(angle) * distance * 0.85 - 5 * grow, radius });
    }
    for (const puff of ring) node.circle(puff.x, puff.y, puff.radius + 1.5).fill({ color: OUTLINE, alpha: 0.8 * fade });
    for (const puff of ring) node.circle(puff.x, puff.y, puff.radius).fill({ color: 0x8a2a24, alpha: fade });
    for (const puff of ring) node.circle(puff.x - puff.radius * 0.15, puff.y - puff.radius * 0.25, puff.radius * 0.8).fill({ color: event.color, alpha: fade });
    // 깨진 접시 조각: 크림색 삼각형이 구름 양옆에서 튀어 올랐다가 중력으로 떨어지며 돈다.
    const shards = [
      { x0: -13, vx: -1.6, vy: -2.0, spin: -5 },
      { x0: 13, vx: 1.7, vy: -1.8, spin: 6 },
      { x0: -4, vx: -0.5, vy: -2.6, spin: 4 },
    ];
    const tt = p * 26;
    const shardAlpha = p < 0.7 ? 1 : Math.max(0, 1 - (p - 0.7) / 0.3);
    for (const shard of shards) {
      const sx = shard.x0 + shard.vx * tt;
      const sy = 6 + shard.vy * tt + 0.14 * tt * tt;
      const turn = shard.spin * p;
      const points = [[-4, -2.5], [4, -1.5], [-0.5, 3.5]].map(([x, y]) => [
        sx + x * Math.cos(turn) - y * Math.sin(turn),
        sy + x * Math.sin(turn) + y * Math.cos(turn),
      ]);
      node.poly(points.flat()).fill({ color: 0xf2e6c8, alpha: shardAlpha }).stroke({ color: OUTLINE, width: 1.5, alpha: shardAlpha });
    }
  }

  /**
   * 판매 순간 금화 몇 개가 튀어 올랐다 떨어지며 사라진다. 순수 화면 연출이라 게임 상태·시간과
   * 무관하게 렌더 틱으로만 움직이고, 흩어지는 방향은 위치에서 나온 고정값이라 난수를 쓰지 않는다.
   */
  _spawnCoins(x, y) {
    const texture = this._textures.get(HUD_ICON_PATH["hud.gold"]);
    if (!texture) return;
    for (let index = 0; index < COIN_COUNT; index += 1) {
      const sprite = new PIXI.Sprite(texture);
      sprite.anchor.set(0.5);
      sprite.width = 9;
      sprite.height = 9;
      const spread = (index - (COIN_COUNT - 1) / 2) / ((COIN_COUNT - 1) / 2);
      this._containers.vfx.addChild(sprite);
      this._coins.push({
        sprite,
        bornTick: this._renderTick + index,
        x0: x,
        y0: y - 6,
        vx: spread * 1.25 + Math.sin(x * 0.37 + index) * 0.25,
        vy: -3.1 - (index % 2) * 0.6,
      });
    }
  }

  _updateCoins() {
    if (this._coins.length === 0) return;
    const alive = [];
    for (const coin of this._coins) {
      const age = this._renderTick - coin.bornTick;
      if (age >= COIN_TICKS) {
        coin.sprite.destroy();
        continue;
      }
      const tick = Math.max(0, age);
      coin.sprite.visible = age >= 0;
      coin.sprite.x = Math.round(coin.x0 + coin.vx * tick);
      coin.sprite.y = Math.round(coin.y0 + coin.vy * tick + 0.14 * tick * tick);
      coin.sprite.alpha = tick < COIN_TICKS * 0.6 ? 1 : 1 - (tick - COIN_TICKS * 0.6) / (COIN_TICKS * 0.4);
      // 동전이 도는 것처럼 가로 폭만 줄였다 늘린다.
      coin.sprite.scale.x = coin.sprite.scale.y * Math.max(0.2, Math.abs(Math.cos(tick * 0.35)));
      alive.push(coin);
    }
    this._coins = alive;
  }


  // ------------------------------------------------------------ 식당 성장

  /**
   * 산 시설·장식 목록(정렬된 ID)을 방에 맞춘다. 목록이 바뀔 때만 다시 놓는다. 처음 맞출 때(불러오기)는
   * 조용히 놓고, 그 뒤 새로 생긴 것은 창이 닫혀 있을 때 반짝이며 튀어나온다.
   */
  _syncGrowth(ids, { panelOpen = false, names = null, quiet = false } = {}) {
    if (names) this._growthNames = names;
    const key = ids.join("|");
    if (key !== this._growthKey) {
      // quiet(스토어 쇼케이스의 미리 보기): 새로 생긴 것도 연출 없이 조용히 놓는다.
      if (quiet) this._growthKnown = null;
      // 창이 열린 채 여러 개를 사도, 아직 안 보여 준 것은 모두 창을 닫을 때 나타난다.
      const waiting = new Set(this._growthPending.map((pending) => pending.id));
      const fresh = this._growthKnown ? ids.filter((id) => !this._growthKnown.has(id) || waiting.has(id)) : [];
      this._clearGrowth();
      const placedById = new Map();
      for (const id of ids) {
        const spec = GROWTH_DECOR[id];
        if (spec) placedById.set(id, this._placeGrowth(spec));
      }
      this._growthKey = key;
      this._growthKnown = new Set(ids);
      // 손님이 구경하는 장식 자리(focus, 타일 → 월드 좌표).
      this._decorFoci = ids.flatMap((id) => {
        const focus = GROWTH_DECOR[id]?.focus;
        return (Array.isArray(focus) ? focus : focus ? [focus] : []).map((point) => ({ x: point.x * TILE_SIZE, y: point.y * TILE_SIZE }));
      });
      for (const id of fresh) {
        const placed = placedById.get(id);
        if (!placed) continue;
        for (const sprite of placed) sprite.visible = false;
        this._growthPending.push({ id, sprites: placed, focus: GROWTH_DECOR[id].focus });
      }
    }
    if (!panelOpen && this._growthPending.length > 0) {
      // 한꺼번에 들어온 것은 차례로 하나씩 나타난다(r12).
      this._growthPending.forEach((pending, index) => this._startReveal(pending, this._calm ? 0 : index * REVEAL_STAGGER_TICKS));
      this._growthPending = [];
    }
  }

  /**
   * r12-growth: 새로 들어온 것을 바라보는 카메라 초점(월드 px)과 세기(0~1). hub가 카메라를 그쪽으로 잠깐
   * 끌어당긴다. 나타남 연출이 없으면 세기 0. 표시 전용(게임 상태와 무관).
   */
  revealCameraFocus() {
    return this._look.weight > 0.002 ? { x: this._look.x, y: this._look.y, weight: this._look.weight } : null;
  }

  _updateRevealLook() {
    const tick = this._renderTick;
    this._revealLooks = this._revealLooks.filter((look) => tick < look.born + REVEAL_LOOK_TICKS);
    const active = [...this._revealLooks].reverse().find((look) => tick >= look.born);
    const pending = this._revealLooks.some((look) => tick < look.born);
    const look = this._look;
    const target = active ? 1 : pending && look.weight > 0 ? 1 : 0;
    if (active) {
      if (look.weight <= 0.002) {
        look.x = active.x;
        look.y = active.y;
      }
      look.x += (active.x - look.x) * 0.12;
      look.y += (active.y - look.y) * 0.12;
    }
    look.weight += (target - look.weight) * (target > look.weight ? 0.09 : 0.06);
    if (look.weight < 0.002) look.weight = 0;
  }

  _clearGrowth() {
    for (const sprite of this._growthSprites) if (!sprite.destroyed) sprite.destroy({ children: true });
    this._growthSprites = [];
    for (const light of this._growthLights) {
      this._lights = this._lights.filter((entry) => entry !== light);
      light.sprite.destroy();
      light.pool.destroy();
    }
    this._growthLights = [];
    for (const sprite of this._hideableProps.values()) {
      sprite.visible = true;
      if (sprite._contactShadow && !sprite._contactShadow.destroyed) sprite._contactShadow.visible = true;
    }
    for (const seat of this._seatSprites) {
      const texture = this._textures.get(ART_PATH[seat.art]);
      if (texture && !seat.sprite.destroyed) seat.sprite.texture = texture;
      if (seat.seatKey && !seat.sprite.destroyed) this._setSeatTop(seat.seatKey, seat.sprite, seat.art);
    }
    for (const reveal of this._growthReveals) {
      for (const sprite of reveal.sprites) {
        if (sprite.destroyed) continue;
        sprite.visible = true;
        sprite.alpha = 1;
      }
    }
    this._growthReveals = [];
    this._growthPending = [];
  }

  /** 조명판보다 아래에 그려야 같은 어둠을 받는다(above 층의 마지막 자식은 조명판과 빛). */
  _addUnderLights(container, sprite) {
    const lightmapSprite = this._lightmap?.sprite;
    if (container === this._containers.above && lightmapSprite && lightmapSprite.parent === container) {
      container.addChildAt(sprite, container.getChildIndex(lightmapSprite));
    } else {
      container.addChild(sprite);
    }
  }

  /** 시설·장식 하나를 놓고, 반짝임 연출에 쓸 스프라이트 목록을 돌려준다. */
  _placeGrowth(spec) {
    const placed = [];
    const sprite = (art, container, x, y, anchorX, anchorY, { flipX = false, sortY } = {}) => {
      const texture = this._textures.get(ART_PATH[art]);
      if (!texture) return null;
      const result = new PIXI.Sprite(texture);
      result.label = `growth.${art}.${Math.round(x)}.${Math.round(y)}`;
      result.anchor.set(anchorX, anchorY);
      if (flipX) result.scale.x = -1;
      result.x = Math.round(x);
      result.y = Math.round(y);
      if (sortY !== undefined) result._sortY = sortY;
      this._addUnderLights(container, result);
      this._growthSprites.push(result);
      placed.push(result);
      return result;
    };
    for (const rug of spec.rugs ?? []) {
      const texture = this._textures.get(ART_PATH[rug.art]);
      if (!texture) continue;
      const before = this._propSprites.length;
      this._buildRug(texture, rug.x * TILE_SIZE, rug.y * TILE_SIZE, rug.width * TILE_SIZE, rug.height * TILE_SIZE);
      // _buildRug은 기본 소품 목록에 넣는다. 성장 목록으로 옮겨 따로 치운다.
      const built = this._propSprites.splice(before);
      // 바꿔 까는 깔개(hides)는 걷어 낸 깔개 자리에, 새 깔개는 맨 아래에 둔다(의자도 같은 층에 있다).
      const replaced = (spec.hides ?? []).map((id) => this._hideableProps.get(id)).find((entry) => entry?.parent === this._containers.tileBelow);
      for (const entry of built) {
        this._containers.tileBelow.setChildIndex(entry, replaced ? this._containers.tileBelow.getChildIndex(replaced) : 0);
        this._growthSprites.push(entry);
        placed.push(entry);
      }
    }
    for (const item of spec.wall ?? []) sprite(item.art, this._containers.tileBelow, item.x * TILE_SIZE, item.dy ?? 0, 0, 0);
    // r13-light: 새로 들인 바닥 소품·가구도 접지 그림자를 깐다(성장 목록에 넣어 같이 치운다).
    const growthShadow = (art, x, y) => {
      const size = PROP_SHADOW[art];
      if (!size) return;
      const shadow = new PIXI.Graphics();
      shadow.label = `growth-shadow.${art}`;
      drawContactShadow(shadow, Math.round(x), Math.round(y) - 1, size[0], size[1], 0.6);
      this._containers.shadow.addChild(shadow);
      this._growthSprites.push(shadow);
    };
    for (const item of spec.floor ?? []) {
      sprite(item.art, this._containers.above, item.x * TILE_SIZE + 16, item.y * TILE_SIZE + TILE_SIZE, 0.5, 1);
      growthShadow(item.art, item.x * TILE_SIZE + 16, item.y * TILE_SIZE + TILE_SIZE);
    }
    for (const item of spec.overlays ?? []) sprite(item.art, this._containers.above, item.x, item.y, 0.5, 1);
    for (const item of spec.solid ?? []) {
      sprite(item.art, this._containers.entity, item.x * TILE_SIZE, item.footY * TILE_SIZE, 0.5, 1, { flipX: item.flipX });
      growthShadow(item.art, item.x * TILE_SIZE, item.footY * TILE_SIZE);
    }
    // r12-growth: 탁자 위 소품(꽃병 등), 벽을 가로지르는 깃발·전구 줄, 굴뚝의 금별 현판.
    for (const extra of spec.items ?? []) {
      const center = this._tableCenters?.get(extra.table);
      if (!center) continue;
      const item = this._addTableItem(extra.item, center.x + extra.dx, center.y + extra.dy, this._containers.above);
      if (!item) continue;
      // _addTableItem은 기본 소품 목록에 넣는다. 성장 목록으로 옮겨 따로 치운다.
      this._propSprites = this._propSprites.filter((entry) => entry !== item);
      this._addUnderLights(this._containers.above, item);
      this._growthSprites.push(item);
      placed.push(item);
    }
    for (const garland of spec.garlands ?? []) {
      const graphics = drawGarland(garland);
      this._addUnderLights(this._containers.tileBelow, graphics);
      this._growthSprites.push(graphics);
      placed.push(graphics);
    }
    for (const plaque of spec.plaques ?? []) {
      const graphics = drawRenownPlaque(plaque);
      graphics._sortY = 2 * TILE_SIZE + 0.5;
      this._containers.entity.addChild(graphics);
      this._growthSprites.push(graphics);
      placed.push(graphics);
    }
    for (const id of spec.hides ?? []) {
      const hidden = this._hideableProps.get(id);
      if (hidden) hidden.visible = false;
      if (hidden?._contactShadow && !hidden._contactShadow.destroyed) hidden._contactShadow.visible = false;
    }
    if (spec.seatArt) {
      for (const seat of this._seatSprites) {
        const art = spec.seatArt[seat.art];
        const texture = art ? this._textures.get(ART_PATH[art]) : null;
        if (texture && !seat.sprite.destroyed) seat.sprite.texture = texture;
        if (texture && seat.seatKey && !seat.sprite.destroyed) this._setSeatTop(seat.seatKey, seat.sprite, art);
      }
    }
    for (const light of spec.lights ?? []) {
      this._addLight(light);
      const added = this._lights[this._lights.length - 1];
      this._growthLights.push(added);
      this._lightLayer?.addChild(added.sprite);
      this._lightmap?.scene.addChild(added.pool);
    }
    return placed;
  }

  /**
   * 새로 들여놓은 것: 그림은 튀어 오르며 나타나고, 그 자리에 반짝이가 퍼진다. r12: 바닥에 놓인 것은
   * 먼지가 폴싹 일고, 이름표가 떠오르며, 카메라가 잠깐 그쪽을 본다. delay만큼 늦게 시작한다(차례로 나타남).
   */
  _startReveal({ id, sprites, focus }, delay = 0) {
    const born = this._renderTick + delay;
    const reveal = { born, sprites: sprites.map((sprite) => ({ sprite, baseX: sprite.scale.x, baseY: sprite.scale.y })) };
    for (const entry of reveal.sprites) {
      entry.sprite.visible = true;
      entry.sprite.alpha = 0;
    }
    this._growthReveals.push({ ...reveal, id, sounded: false, sprites: reveal.sprites.map((entry) => entry.sprite), entries: reveal.sprites });
    if (!focus) return;
    const foci = Array.isArray(focus) ? focus : [focus];
    // 앉은 손님들이 새 장식 쪽을 돌아본다(_applySeatedHabit).
    if (!this._admire || delay === 0) this._admire = { born, points: foci.map((point) => ({ x: point.x * TILE_SIZE, y: point.y * TILE_SIZE })) };
    for (const point of foci) this._burstSparkles(point, born, Math.max(6, Math.round(REVEAL_SPARKLE_COUNT / foci.length)));
    // 바닥에 세운 것은 발밑에서 먼지가 폴싹 인다.
    for (const entry of reveal.entries) {
      if (entry.sprite.anchor?.y !== 1 || entry.sprite.destroyed) continue;
      this._burstPuff(entry.sprite.x, entry.sprite.y, born + 4);
    }
    const name = id ? this._growthNames?.[id] : null;
    const first = foci[0];
    if (name) this._showRevealLabel(name, String(id).startsWith("renown."), first, born);
    if (!this._calm) {
      // 카메라는 여러 자리의 가운데를 본다.
      const cx = foci.reduce((sum, point) => sum + point.x, 0) / foci.length;
      const cy = foci.reduce((sum, point) => sum + point.y, 0) / foci.length;
      this._revealLooks.push({ born, x: cx * TILE_SIZE, y: cy * TILE_SIZE + TILE_SIZE * 2 });
    }
  }

  /** r12-growth: 발밑에서 사방으로 퍼지며 옅어지는 먼지 몇 덩이(Graphics). */
  _burstPuff(x, y, born) {
    if (this._calm) return;
    for (let index = 0; index < 7; index += 1) {
      const puff = new PIXI.Graphics().circle(0, 0, 3).fill({ color: 0xe6d8bc }).circle(-1, -1, 1.6).fill({ color: 0xfff6e0 });
      const side = index % 2 === 0 ? -1 : 1;
      const vx = side * (0.5 + (index % 3) * 0.35);
      puff.visible = false;
      this._containers.vfx.addChild(puff);
      this._sparkles.push({ sprite: puff, born, puff: true, x0: x + side * 4, y0: y - 2, vx, vy: -0.18 - (index % 2) * 0.12 });
    }
  }

  /** r12-growth: 새로 들인 것의 이름표. 크림색 띠에 금별, 평판 단계는 붉은 띠. 떠오르다 사라진다. */
  _showRevealLabel(text, renown, point, born) {
    const container = new PIXI.Container();
    container.label = "growth-reveal-label";
    const background = new PIXI.Graphics();
    const label = new PIXI.Text({
      text,
      style: { fontFamily: "Pixelify Sans, monospace", fontSize: 10, fill: renown ? 0xfff2d0 : 0x2a1712, fontWeight: "bold" },
    });
    label.anchor.set(0.5, 0.5);
    label.x = 6;
    const width = Math.ceil(label.width) + 22;
    const height = 15;
    const body = renown ? 0x8c2a1c : 0xfff1d2;
    background.rect(-width / 2 - 1, -height / 2 - 1, width + 2, height + 2).fill({ color: 0x2a1712 });
    background.rect(-width / 2, -height / 2, width, height).fill({ color: body });
    background.rect(-width / 2, height / 2 - 2, width, 2).fill({ color: renown ? 0x5e1a10 : 0xe0c48e });
    // 띠 양 끝의 접힌 꼬리
    for (const side of [-1, 1]) {
      const edge = side * (width / 2 + 1);
      background.poly([edge, -height / 2 + 2, edge + side * 6, -height / 2 + 2, edge + side * 3, 0, edge + side * 6, height / 2 + 1, edge, height / 2 + 1])
        .fill({ color: renown ? 0x5e1a10 : 0xc9a46a });
    }
    // 금별
    const sx = -width / 2 + 8;
    background.poly(starPoints(sx, 0, 5, 2.2)).fill({ color: 0x2a1712 });
    background.poly(starPoints(sx, 0, 4, 1.7)).fill({ color: 0xffd25e });
    container.addChild(background, label);
    container.x = Math.round(point.x * TILE_SIZE);
    container.y = Math.round(point.y * TILE_SIZE - 10);
    container.visible = false;
    this._containers.overlay.addChild(container);
    this._revealLabels.push({ container, born, y0: container.y });
  }

  _updateRevealLabels() {
    if (this._revealLabels.length === 0) return;
    const alive = [];
    for (const entry of this._revealLabels) {
      const age = this._renderTick - entry.born;
      if (age >= REVEAL_LABEL_TICKS || entry.container.destroyed) {
        if (!entry.container.destroyed) entry.container.destroy({ children: true });
        continue;
      }
      entry.container.visible = age >= 0;
      const t = Math.max(0, age);
      const rise = Math.min(1, t / 18);
      entry.container.y = Math.round(entry.y0 - 10 * (1 - Math.pow(1 - rise, 3)) - (t > 120 ? (t - 120) * 0.15 : 0));
      entry.container.alpha = t < 8 ? t / 8 : t > 130 ? Math.max(0, 1 - (t - 130) / 40) : 1;
      const pop = t < 14 ? 0.7 + 0.3 * easeOutBack(t / 14) : 1;
      entry.container.scale.set(pop);
      // 겹치지 않게 맨 위로.
      if (entry.container.parent && entry.container.parent.children.at(-1) !== entry.container) entry.container.parent.addChild(entry.container);
      alive.push(entry);
    }
    this._revealLabels = alive;
  }

  /** 한 자리에서 금빛 고리와 작은 별이 퍼진다. */
  _burstSparkles(point, born, count) {
    const glowTexture = this._textures.get(ART_PATH.glow);
    const cx = point.x * TILE_SIZE;
    const cy = point.y * TILE_SIZE;
    if (glowTexture) {
      const ring = new PIXI.Sprite(glowTexture);
      ring.anchor.set(0.5);
      ring.x = cx;
      ring.y = cy;
      ring.tint = 0xffd27a;
      ring.blendMode = "add";
      ring.visible = false;
      this._containers.vfx.addChild(ring);
      this._sparkles.push({ sprite: ring, born, ring: true });
    }
    for (let index = 0; index < count; index += 1) {
      // 작은 네 갈래 별(픽셀 십자). 금색 몸통에 흰 심.
      const big = index % 3 === 0;
      const arm = big ? 4 : 3;
      const star = new PIXI.Graphics()
        .rect(-1, -arm, 2, arm * 2).fill(0xffd76a)
        .rect(-arm, -1, arm * 2, 2).fill(0xffd76a)
        .rect(-1, -1, 2, 2).fill(0xffffff);
      const angle = (index / count) * Math.PI * 2 + (index % 2) * 0.26;
      const speed = 1.5 + (index % 3) * 0.55;
      star.visible = false;
      this._containers.vfx.addChild(star);
      this._sparkles.push({ sprite: star, born: born + (index % 4) * 3, x0: cx, y0: cy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed * 0.7 - 0.6 });
    }
  }

  _updateGrowthReveals() {
    if (this._growthReveals.length > 0) {
      const alive = [];
      for (const reveal of this._growthReveals) {
        const age = this._renderTick - reveal.born;
        // r13-craft: 튀어 오르기 시작할 때 소리 한 번(명성 단계는 명성 오름 소리). hub가 준 콜백으로만 낸다.
        if (age >= 0 && !reveal.sounded) {
          reveal.sounded = true;
          this._soundCue?.(String(reveal.id ?? "").startsWith("renown.") ? "growth.renown" : "growth.reveal");
        }
        const t = Math.min(1, Math.max(0, age / REVEAL_POP_TICKS));
        const pop = easeOutBack(t);
        for (const entry of reveal.entries) {
          if (entry.sprite.destroyed) continue;
          entry.sprite.alpha = Math.min(1, t * 2);
          // 바닥에 세운 것(아래 가운데 anchor)만 튀어 오른다. 러그·벽 소품은 나타나기만 한다.
          if (entry.sprite.anchor?.y === 1) {
            const scale = 0.4 + 0.6 * pop;
            entry.sprite.scale.set(entry.baseX * scale, entry.baseY * scale);
          }
        }
        if (t < 1) alive.push(reveal);
        else for (const entry of reveal.entries) if (!entry.sprite.destroyed) entry.sprite.scale.set(entry.baseX, entry.baseY);
      }
      this._growthReveals = alive;
    }
    if (this._sparkles.length === 0) return;
    const alive = [];
    for (const sparkle of this._sparkles) {
      const age = this._renderTick - sparkle.born;
      if (age >= REVEAL_SPARKLE_TICKS || sparkle.sprite.destroyed) {
        if (!sparkle.sprite.destroyed) sparkle.sprite.destroy();
        continue;
      }
      const tick = Math.max(0, age);
      const fade = tick < REVEAL_SPARKLE_TICKS * 0.5 ? 1 : 1 - (tick - REVEAL_SPARKLE_TICKS * 0.5) / (REVEAL_SPARKLE_TICKS * 0.5);
      sparkle.sprite.visible = age >= 0;
      if (sparkle.puff) {
        // r12: 먼지는 옆으로 퍼지며 부풀고 조금 떠오르다 옅어진다.
        const life = Math.min(1, tick / REVEAL_PUFF_TICKS);
        if (life >= 1) {
          sparkle.sprite.destroy();
          continue;
        }
        const spread = 14 * (1 - Math.exp(-tick / 10));
        sparkle.sprite.x = Math.round(sparkle.x0 + sparkle.vx * spread);
        sparkle.sprite.y = Math.round(sparkle.y0 + sparkle.vy * tick);
        sparkle.sprite.scale.set(0.8 + life * 1.1);
        sparkle.sprite.alpha = 0.75 * (1 - life);
      } else if (sparkle.ring) {
        const size = TILE_SIZE * (1.2 + tick * 0.06);
        sparkle.sprite.width = size;
        sparkle.sprite.height = size;
        sparkle.sprite.alpha = 0.5 * fade * Math.min(1, tick / 6);
      } else {
        // 처음엔 빠르게 퍼지고 곧 느려진다(끌림). 끝에 살짝 가라앉는다.
        const spread = 22 * (1 - Math.exp(-tick / 22));
        sparkle.sprite.x = Math.round(sparkle.x0 + sparkle.vx * spread);
        sparkle.sprite.y = Math.round(sparkle.y0 + sparkle.vy * spread + 0.006 * tick * tick);
        sparkle.sprite.alpha = fade;
        const twinkle = 0.75 + 0.25 * Math.abs(Math.sin(tick * 0.4 + sparkle.x0));
        sparkle.sprite.scale.set(twinkle);
      }
      alive.push(sparkle);
    }
    this._sparkles = alive;
  }

  /**
   * r12-growth: 방 전체를 한 장의 그림(PNG data URL)으로 뜬다. 판 결과 화면의 "이번 판의 식당"에 쓴다.
   * 카메라를 잠시 (0,0)에 두고 화면 고정 층(가장자리 어둡게·안내 화살표)은 빼고 그린 뒤 그대로 돌려놓는다.
   */
  captureRoomImage() {
    if (!this._ready || !this._app?.renderer?.extract || !this._worldSize) return null;
    const names = ["tileGround", "tileBelow", "shadow", "entity", "above", "overlay", "vfx"];
    const saved = names.map((name) => [name, this._containers[name].x, this._containers[name].y]);
    const hud = this._containers.worldHud;
    const hudVisible = hud?.visible ?? true;
    try {
      for (const name of names) this._containers[name].position.set(0, 0);
      if (hud) hud.visible = false;
      const canvas = this._app.renderer.extract.canvas({
        target: this._app.stage,
        frame: new PIXI.Rectangle(0, 0, this._worldSize.width, this._worldSize.height),
        resolution: 1,
      });
      return typeof canvas?.toDataURL === "function" ? canvas.toDataURL("image/png") : null;
    } catch {
      return null;
    } finally {
      for (const [name, x, y] of saved) this._containers[name].position.set(x, y);
      if (hud) hud.visible = hudVisible;
    }
  }

  /** design 11.1 §3.7 — map 교체·campaign restart·bootstrap failure·페이지 종료에서 호출한다. */
  destroy() {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._vignette = null;
    for (const key of [...this._entitySprites.keys()]) this._removeEntitySprite(key);
    for (const [, sprite] of this._vfxSprites) this._destroyVfxSprite(sprite);
    this._vfxSprites.clear();
    for (const coin of this._coins) coin.sprite.destroy();
    this._coins = [];
    this._clearGrowth();
    for (const sparkle of this._sparkles) if (!sparkle.sprite.destroyed) sparkle.sprite.destroy();
    this._sparkles = [];
    for (const entry of this._revealLabels) if (!entry.container.destroyed) entry.container.destroy({ children: true });
    this._revealLabels = [];
    this._revealLooks = [];
    this._growthKnown = null;
    this._carriedDishSprite?.destroy();
    this._carriedDishSprite = null;
    this._motionFx?.destroy();
    this._motionFx = null;
    this._playerMotion = null;
    this._stationFx?.destroy();
    this._stationFx = null;
    this._hintPointer?.destroy({ children: true });
    this._hintPointer = null;
    for (const sprite of this._floorTiles) sprite.destroy();
    for (const sprite of this._propSprites) sprite.destroy();
    for (const sprite of this._zoneMarkerSprites) sprite.destroy();
    this._floorTiles = [];
    this._propSprites = [];
    this._zoneMarkerSprites = [];
    for (const marker of this._orderMarkers.values()) marker.destroy({ children: true });
    this._orderMarkers.clear();
    for (const life of this._guestLife.values()) this._destroyGuestLife(life);
    this._guestLife.clear();
    this._guestProps?.destroy();
    this._guestProps = null;
    this._animatedProps = [];
    this._ambience?.destroy();
    this._ambience = null;
    this._destroyLightmap();
    this._lights = [];
    this._lightLayer = null;
    this._resourceOwner.destroy(this._app);
    this._app = null;
    this._ready = false;
    this._textures.clear();
    this._containers = {};
  }
}
