/**
 * base-restaurant 맵의 꾸밈 배치. 충돌·내비게이션과 무관한 순수 표시용이라 맵 JSON(검증 대상)
 * 대신 여기에 둔다. 좌표 단위는 타일(32px)이고 소수 타일도 허용한다.
 *
 * - wall: 위쪽 벽(0행) 정면에 거는 소품. 타일 왼쪽 위 기준.
 * - floor: 바닥 소품. 타일 아래 가운데 기준으로 세운다.
 * - lights: 조명. 월드 픽셀 좌표가 아니라 타일 좌표 + 색·반경.
 */
export const ART_PATH = Object.freeze({
  floorWood: Object.freeze([
    "assets/generated/art/floor-wood-a.png",
    "assets/generated/art/floor-wood-b.png",
    "assets/generated/art/floor-wood-c.png",
    "assets/generated/art/floor-wood-d.png",
  ]),
  floorStone: Object.freeze([
    "assets/generated/art/floor-stone-a.png",
    "assets/generated/art/floor-stone-b.png",
  ]),
  wallFace: Object.freeze([
    "assets/generated/art/wall-face-a.png",
    "assets/generated/art/wall-face-b.png",
  ]),
  wallCap: "assets/generated/art/wall-cap.png",
  rug: "assets/generated/art/rug.png",
  chair: "assets/generated/art/chair.png",
  candle: "assets/generated/art/candle.png",
  glow: "assets/generated/art/glow.png",
  orderBubble: "assets/generated/art/order-bubble.png",
  vignette: "assets/generated/art/vignette.png",
  window: "assets/generated/art/window.png",
  torch: "assets/generated/art/torch.png",
  banner: "assets/generated/art/banner.png",
  shelf: "assets/generated/art/shelf.png",
  hangingPots: "assets/generated/art/hanging-pots.png",
  barrel: "assets/generated/art/barrel.png",
  crate: "assets/generated/art/crate.png",
  sack: "assets/generated/art/sack.png",
  plant: "assets/generated/art/plant.png",
  door: "assets/generated/art/door.png",
  doormat: "assets/generated/art/doormat.png",
  sign: "assets/generated/art/sign-construction.png",
  rugGreen: "assets/generated/art/rug-green.png",
  rugBlue: "assets/generated/art/rug-blue.png",
  rugRound: "assets/generated/art/rug-round.png",
  fireplace: "assets/generated/art/fireplace.png",
  fire: "assets/generated/art/fire.png",
  barCounter: "assets/generated/art/bar-counter.png",
  kegRack: "assets/generated/art/keg-rack.png",
  stool: "assets/generated/art/stool.png",
  bookshelf: "assets/generated/art/bookshelf.png",
  noticeBoard: "assets/generated/art/notice-board.png",
  shieldSwords: "assets/generated/art/shield-swords.png",
  antlers: "assets/generated/art/antlers.png",
  firewood: "assets/generated/art/firewood.png",
  chalkboard: "assets/generated/art/chalkboard.png",
  fern: "assets/generated/art/fern.png",
  tableItems: "assets/generated/art/table-items.png",
  emotes: "assets/generated/art/emotes.png",
  cat: "assets/generated/art/cat.png",
  barrelTable: "assets/generated/art/barrel-table.png",
  stoveGauge: "assets/generated/art/stove-gauge.png",
  chairCushion: "assets/generated/art/chair-cushion.png",
  stoolCushion: "assets/generated/art/stool-cushion.png",
  benchCushion: "assets/generated/art/bench-cushion.png",
  copperShelf: "assets/generated/art/copper-shelf.png",
  flowerBox: "assets/generated/art/flower-box.png",
  standingLantern: "assets/generated/art/standing-lantern.png",
  armchair: "assets/generated/art/armchair.png",
  rugGold: "assets/generated/art/rug-gold.png",
});

export const WORLD_ART_ASSET_IDS = Object.freeze([
  "tile.floor.wood_a", "tile.floor.wood_b", "tile.floor.wood_c", "tile.floor.wood_d",
  "tile.floor.stone_a", "tile.floor.stone_b", "tile.wall.face_a", "tile.wall.face_b", "tile.wall.cap",
  "decor.rug", "decor.window", "decor.torch", "decor.banner", "decor.shelf", "decor.barrel", "decor.crate",
  "decor.sack", "decor.plant", "decor.chair", "decor.door", "decor.doormat", "decor.sign_construction",
  "decor.hanging_pots", "decor.candle", "light.glow", "light.vignette", "ui.order_bubble",
  "decor.rug_green", "decor.rug_blue", "decor.rug_round", "decor.fireplace", "decor.fire", "decor.bar_counter",
  "decor.keg_rack", "decor.stool", "decor.bookshelf", "decor.notice_board", "decor.shield_swords", "decor.antlers",
  "decor.firewood", "decor.chalkboard", "decor.fern", "decor.table_items", "ui.emotes", "decor.cat",
  "decor.barrel_table", "decor.stove_gauge", "decor.chair_cushion", "decor.stool_cushion", "decor.bench_cushion",
  "decor.copper_shelf", "decor.flower_box", "decor.standing_lantern", "decor.armchair", "decor.rug_gold",
]);

/** table-items.png 16×16 칸 번호. */
export const TABLE_ITEM = Object.freeze({ MUG: 0, BREAD: 1, WINE: 2, SOUP: 3, DICE: 4, VASE: 5 });
/** emotes.png 16×16 칸 번호. */
export const EMOTE = Object.freeze({ HEART: 0, ANGRY: 1, NOTE: 2, SWEAT: 3, SPARKLE: 4 });
/** cat.png 24×16 칸: 0~1 자는 숨, 2~3 앉아 꼬리. */
export const CAT_FRAME = Object.freeze({ width: 24, height: 16, sleep: Object.freeze([0, 1]), sit: Object.freeze([2, 3]) });
export const FIRE_FRAME = Object.freeze({ width: 24, height: 22, count: 3 });

/** 주방 돌바닥 구역(타일, 끝 포함). 설비가 놓인 위쪽 왼편이다. */
export const KITCHEN_TILES = Object.freeze({ x0: 1, y0: 1, x1: 12, y1: 4 });

/**
 * 식당 홀 러그(타일 단위 사각형). 테이블마다 색과 모양을 달리해 같은 줄이 복사한 듯 보이지 않게
 * 한다. art가 rugRound면 원본 크기(3×2칸) 그대로, 나머지는 9칸 분할로 늘려 깐다.
 */
export const RUGS = Object.freeze([
  // 테이블 러그는 색만이 아니라 모양·크기도 달리한다: 빨강 네모, 초록 넓은 네모, 둥근 러그 /
  // 파랑 좁은 네모, 맨바닥(성장 "금빛 러그" 자리), 빨강 긴 네모. 한 줄이 같은 무늬로 반복되지 않게 한다.
  Object.freeze({ art: "rug", x: 13.5, y: 5.25, width: 4, height: 2.5 }),
  Object.freeze({ art: "rugGreen", x: 18.5, y: 5, width: 4, height: 3 }),
  Object.freeze({ art: "rugRound", x: 24, y: 5.6, width: 3, height: 2 }),
  Object.freeze({ art: "rugBlue", x: 13.5, y: 10.25, width: 4, height: 2.5 }),
  Object.freeze({ art: "rug", x: 23.5, y: 10.5, width: 4, height: 2 }),
  // 벽난로 앞 둥근 러그(고양이 자리)와 아래쪽 놀이 탁자 밑 러그
  Object.freeze({ art: "rugRound", x: 19.5, y: 2, width: 3, height: 2 }),
  Object.freeze({ art: "rugGreen", x: 16.5, y: 14.5, width: 4, height: 2.5 }),
  // 입구 문(3, 19)에서 홀로 이어지는 긴 깔개. 손님이 들어오는 길을 눈으로 보여 준다.
  Object.freeze({ art: "rug", x: 2.5, y: 11, width: 2, height: 7 }),
  // 서빙 길 깔개: 술 카운터 끝에서 두 테이블 줄 사이 통로를 따라 오른쪽 벽까지. 위아래 테이블 줄 사이
  // 빈 바닥을 채우고, 주인장이 음식을 나르는 길을 눈으로 보여 준다(밟고 지나가는 바닥 그림).
  // 오래 밟혀 바랜 색(tint)이라 테이블 러그보다 한 톤 가라앉는다.
  // 높이 1.5칸(16px 세 줄)이라 가운데 줄에 마름모 무늬가 이어진다(1.1칸이면 테두리 두 줄만 남아 빈 띠로 보였다).
  // id: 평판 2단계(renown.2)가 바랜 깔개를 걷고 새 깔개를 깐다(GROWTH_DECOR hides).
  Object.freeze({ art: "rug", x: 11.5, y: 8, width: 15.5, height: 1.5, tint: 0x9a8474, id: "serving-runner" }),
]);

/**
 * 바닥·벽 타일 색 맞춤(sprite tint, 곱하기). 나무 바닥은 한 톤 가라앉혀 가구·캐릭터가 바닥 위에서
 * 또렷하게 떠 보이게 하고, 차가운 회청색 주방 돌바닥과 보랏빛 벽돌은 홀과 같은 따뜻한 갈색 쪽으로 당긴다.
 * 그림 파일은 그대로다(표시 전용).
 */
export const SURFACE_TINT = Object.freeze({ wood: 0xddcbbb, stone: 0xffcfa2, wallFace: 0xffd6b8, wallCap: 0xf0cfb4 });

/**
 * 손님·주인장이 거의 밟지 않는 바닥의 생활 흔적(타일 좌표, 표시 전용, PIXI Graphics). 길을 막지 않는다.
 * kind: crumbs 빵부스러기, straw 지푸라기, stain 엎지른 술 자국, shells 견과 껍질, coin 떨어진 동전,
 * peel 채소 껍질(주방), r13: flour 밀가루, drain 거름망, hatch 지하 저장고 뚜껑(주방). 넓은 빈 바닥에만 드문드문 둔다.
 */
export const FLOOR_CLUTTER = Object.freeze([
  { kind: "straw", x: 14.2, y: 2.6 }, { kind: "shells", x: 17.6, y: 4.3 }, { kind: "stain", x: 23.4, y: 4.1 },
  { kind: "straw", x: 26.1, y: 4.5 }, { kind: "crumbs", x: 12.8, y: 7.4 }, { kind: "coin", x: 18.3, y: 9.85 },
  { kind: "stain", x: 6.2, y: 10.6 }, { kind: "crumbs", x: 21.6, y: 13.4 }, { kind: "shells", x: 17.1, y: 13.7 },
  { kind: "straw", x: 26.4, y: 15.6 }, { kind: "stain", x: 11.2, y: 15.2 }, { kind: "crumbs", x: 8.3, y: 13.2 },
  { kind: "shells", x: 20.4, y: 17.3 }, { kind: "peel", x: 3.4, y: 4.3 }, { kind: "peel", x: 9.6, y: 3.5 },
  { kind: "straw", x: 6.1, y: 15.8 }, { kind: "coin", x: 25.2, y: 17.2 }, { kind: "crumbs", x: 28.2, y: 10.6 },
  // r13-light: 비어 보이던 주방 아래쪽 돌바닥(3·4행) — 거름망, 밀가루, 채소 껍질, 물 자국, 지하 저장고 뚜껑.
  { kind: "drain", x: 2.6, y: 3.7 }, { kind: "flour", x: 9.9, y: 4.45 }, { kind: "peel", x: 6.4, y: 4.55 },
  { kind: "stain", x: 11.3, y: 4.6 }, { kind: "crumbs", x: 4.2, y: 4.5 }, { kind: "hatch", x: 7.5, y: 4.35 },
]);

/**
 * 손님 테이블마다 다른 차림: 위에 올린 소품(table-items 칸 번호), 촛불 여부, 의자 종류.
 * 테이블 objectId로 찾는다. 없는 테이블은 기본 차림(촛불·의자)을 쓴다.
 */
export const TABLE_DRESSING = Object.freeze({
  // seat: 두 자리 모두 같은 의자, seats: [왼쪽, 오른쪽] 자리마다 다른 의자.
  "table.01": Object.freeze({ items: [TABLE_ITEM.MUG, TABLE_ITEM.BREAD], candle: true, seat: "chair" }),
  "table.02": Object.freeze({ items: [TABLE_ITEM.SOUP, TABLE_ITEM.VASE, TABLE_ITEM.BREAD], candle: false, seat: "stool" }),
  "table.03": Object.freeze({ items: [TABLE_ITEM.WINE], candle: true, seats: ["chair", "stool"] }),
  "table.04": Object.freeze({ items: [TABLE_ITEM.DICE, TABLE_ITEM.MUG, TABLE_ITEM.MUG], candle: true, seats: ["stool", "chair"] }),
  "table.05": Object.freeze({ items: [TABLE_ITEM.BREAD, TABLE_ITEM.WINE], candle: false, seat: "chair" }),
  "table.06": Object.freeze({ items: [TABLE_ITEM.VASE], candle: true, seat: "stool" }),
});

/** 자리(seatPoint)에 놓을 의자 그림. seats가 있으면 왼쪽(.a)·오른쪽(.b)을 따로 고른다. */
export function seatArtFor(dressing, seatId) {
  if (Array.isArray(dressing?.seats)) return String(seatId ?? "").endsWith(".b") ? dressing.seats[1] : dressing.seats[0];
  return dressing?.seat ?? "chair";
}

/**
 * 홀 나무 바닥의 닳은 길(타일 사각형, 끝 포함). 손님과 주인장이 늘 밟는 곳은 왁스가 벗겨져 조금
 * 밝고 긁힌 자국이 많다. 렌더러가 PIXI Graphics로 옅게 그린다(그림 파일 없음, 표시 전용).
 */
export const FLOOR_WEAR = Object.freeze([
  Object.freeze({ x0: 2, y0: 7, x1: 4, y1: 18 }), // 입구에서 올라오는 두 줄
  Object.freeze({ x0: 5, y0: 7, x1: 27, y1: 7 }), // 위 테이블 줄 앞 통로
  Object.freeze({ x0: 5, y0: 12, x1: 27, y1: 12 }), // 아래 테이블 줄 앞 통로
  Object.freeze({ x0: 9, y0: 3, x1: 13, y1: 4 }), // 주방에서 홀로 나오는 길
  Object.freeze({ x0: 5, y0: 9, x1: 9, y1: 10 }), // 술 카운터 앞
]);

const WARM = 0xff9a3c;
const FIRE = 0xff6a20;
const MOON = 0x5d7cff;
const CANDLE = 0xffc060;

export const DECOR = Object.freeze({
  wall: Object.freeze([
    // 주방 벽
    { art: "shelf", x: 1 },
    { art: "hangingPots", x: 5 },
    { art: "torch", x: 7 },
    { art: "shelf", x: 10 },
    { art: "torch", x: 12.25 },
    // 홀 벽: 창·사냥 기념품·횃불·(벽난로)·깃발·방패. 벽난로와 책장은 solid에 있다.
    { art: "window", x: 14 },
    { art: "antlers", x: 15.75 },
    { art: "torch", x: 17.5 },
    { art: "banner", x: 23 },
    { art: "torch", x: 24.5 },
    { art: "window", x: 25.75 },
    { art: "shieldSwords", x: 27 },
  ]),
  floor: Object.freeze([
    { art: "crate", x: 1, y: 3 },
    { art: "sack", x: 12, y: 2 },
    // 주방: 설비 사이 빈 벽 쪽 칸과 아래쪽 가장자리
    { art: "firewood", x: 3.5, y: 1 },
    { art: "barrel", x: 6.5, y: 1 },
    { art: "sack", x: 9.25, y: 1 },
    { art: "crate", x: 10, y: 1 },
    { art: "barrel", x: 12, y: 4 },
    { art: "sack", x: 1, y: 4 },
    { art: "plant", x: 13, y: 1 },
    { art: "fern", x: 19, y: 1 },
    { art: "barrel", x: 1, y: 7 },
    { art: "barrel", x: 1, y: 8 },
    { art: "sack", x: 1, y: 9 },
    { art: "plant", x: 1, y: 18 },
    // 홀 가장자리(벽에 붙은 칸)만 채워 빈 바닥이 덜 휑하게 한다. 테이블·동선 칸은 비워 둔다.
    { art: "plant", x: 28, y: 9 },
    { art: "crate", x: 1, y: 13 },
    { art: "barrel", x: 1, y: 14 },
    { art: "plant", x: 12, y: 18 },
    { art: "fern", x: 14, y: 18 },
    { art: "barrel", x: 20, y: 18 },
    { art: "sack", x: 21, y: 18 },
    { art: "firewood", x: 23, y: 18 },
    { art: "doormat", x: 3, y: 18, flat: true },
    // r13-light: 화로·배식대 앞 나무 발판(주인장이 서서 일하는 자리, 밟고 서는 바닥 그림).
    { art: "doormat", x: 5, y: 2.55, flat: true },
    { art: "doormat", x: 8, y: 2.55, flat: true },
    // 오른쪽 벽: 책장 옆 읽을거리 상자, 술통 무리. 벽에 붙은 칸(28열)만 쓰고 성장 등불 자리(5·12행)는 비운다.
    { art: "crate", x: 28, y: 3 },
    { art: "sack", x: 27.45, y: 3.2 },
    { art: "barrel", x: 28, y: 7.55 },
    { art: "firewood", x: 27.5, y: 8.2 },
    // 닫힌 확장 구역(타일 26~28, 14~18): 공사 중인 창고처럼 보이게 쌓아 둔다.
    { art: "crate", x: 26, y: 15 },
    { art: "crate", x: 27, y: 15 },
    { art: "barrel", x: 28, y: 15 },
    { art: "sign", x: 27, y: 17 },
    { art: "crate", x: 26, y: 18 },
    { art: "sack", x: 28, y: 18 },
  ]),
  /**
   * 캐릭터와 앞뒤가 바뀌는 큰 가구. 발 밑(foot) 좌표로 세우고 entity 층에서 y로 정렬한다.
   * 벽난로·책장·카운터·술통 선반·술통 탁자는 맵 데이터(decor.*)에서 길도 막는다.
   * x·y는 타일 좌표이고, footY는 그림 바닥이 닿는 타일 행의 아래 끝이다.
   */
  solid: Object.freeze([
    { art: "fireplace", x: 21, footY: 2 },
    { art: "firewood", x: 22.5, footY: 2 },
    { art: "bookshelf", x: 28.5, footY: 2 },
    { art: "kegRack", x: 7, footY: 7 },
    { art: "barCounter", x: 7.5, footY: 9 },
    { art: "stool", x: 6.5, footY: 10.1 },
    { art: "stool", x: 7.5, footY: 10.1 },
    { art: "stool", x: 8.5, footY: 10.1 },
    { art: "chalkboard", x: 10, footY: 9.6 },
    { art: "stool", x: 19.9, footY: 4, id: "hearth-stool-left" },
    { art: "stool", x: 22.1, footY: 4, id: "hearth-stool-right" },
    // 아래쪽 술통 탁자(손님 자리 아님): 주사위 놀이를 하다 만 자리와 스툴 둘
    { art: "barrelTable", x: 18.5, footY: 16.1 },
    { art: "stool", x: 17.2, footY: 16.5 },
    { art: "stool", x: 19.8, footY: 16.5 },
    { art: "chalkboard", x: 5.6, footY: 17.6 },
    // 문 옆: 모험가들이 맡겨 둔 방패와 짐 자루
    { art: "shieldSwords", x: 7.2, footY: 18.35 },
    { art: "sack", x: 6.35, footY: 18.3 },
    { art: "noticeBoard", x: 9.5, footY: 18.2 },
    // 아래 소품 무리는 맵 데이터(decor.supply-stack 등)에서 길을 막는다.
    // 주방 앞에 내려 둔 식재료 배달: 상자 위에 자루, 옆에 술통.
    { art: "crate", x: 9.5, footY: 6 },
    { art: "barrel", x: 10.55, footY: 6.05 },
    { art: "sack", x: 9.35, footY: 5.35 },
    // 술 카운터 끝에 세운 술통. 위에 마시다 만 잔.
    { art: "barrel", x: 9.5, footY: 9.05, items: [{ item: TABLE_ITEM.MUG, dx: -3, dy: -25 }] },
    // 화분: 아래 테이블 줄 왼쪽 아래 모서리, 아래 줄 테이블 사이 칸.
    { art: "fern", x: 12.55, footY: 14.05 },
    { art: "plant", x: 18, footY: 14 },
    // 카운터 앞, 자리를 기다리며 한잔하는 곳: 걸상 둘과 술병·빵을 올린 술통(decor.waiting-barrel)
    { art: "stool", x: 10.35, footY: 10.95 },
    { art: "stool", x: 11.4, footY: 11.05 },
    { art: "barrel", x: 12.5, footY: 11.05, items: [{ item: TABLE_ITEM.WINE, dx: 5, dy: -25 }, { item: TABLE_ITEM.BREAD, dx: -5, dy: -23 }] },
    // 아래쪽 놀이 구석의 두 번째 판: 상자를 탁자 삼아 주사위와 잔, 걸상 둘(decor.crate-table)
    { art: "crate", x: 22.5, footY: 16.05, items: [{ item: TABLE_ITEM.DICE, dx: -5, dy: -21 }, { item: TABLE_ITEM.MUG, dx: 6, dy: -22 }] },
    { art: "stool", x: 21.35, footY: 16.3 },
    { art: "stool", x: 23.65, footY: 16.35 },
    // 오른쪽 아래 구석 창고 무리(공사 중인 확장 구역 바로 위)
    { art: "barrel", x: 27.45, footY: 14.05 },
    { art: "crate", x: 28.5, footY: 14.05 },
    { art: "sack", x: 26.75, footY: 14.2 },
    // 아래 테이블 줄 밑 빈 띠(13·14행): 선 채로 한잔하는 술통 탁자(decor.lower-drinks)와
    // 의자 둘을 마주 놓은 조용한 상자 탁자(decor.quiet-table). 손님 길(11·12행)보다 아래다.
    { art: "barrelTable", x: 14.5, footY: 14.1, flipX: true },
    { art: "stool", x: 13.3, footY: 14.45 },
    { art: "stool", x: 15.7, footY: 14.35 },
    { art: "chair", x: 23.35, footY: 14.35 },
    { art: "crate", x: 24.5, footY: 14.05, items: [{ item: TABLE_ITEM.BREAD, dx: 6, dy: -20 }], candle: { dx: -5, dy: -21 } },
    { art: "chair", x: 25.65, footY: 14.35, flipX: true },
    // 책장 옆 읽는 자리(decor.reading-nook): 벽에 붙은 1행, 주인장이 다니는 3행보다 위.
    { art: "crate", x: 26.95, footY: 2.05, items: [{ item: TABLE_ITEM.MUG, dx: 5, dy: -21 }], candle: { dx: -5, dy: -21 } },
    { art: "chair", x: 27.75, footY: 2.3, flipX: true },
  ]),
  /** 식당 고양이: 벽난로 앞 러그에서 잔다. */
  cat: Object.freeze({ x: 21, y: 3.35, pose: "sleep" }),
  /** 아래쪽 벽(캡 타일) 위에 그리는 문. 손님 입구(타일 2~4, 18행)와 맞춘다. */
  doors: Object.freeze([{ art: "door", x: 3, y: 19 }]),
  lights: Object.freeze([
    ...[7, 12.25, 17.5, 24.5].map((x) => ({ x: x + 0.5, y: 0.3, color: WARM, radius: 4.2, strength: 0.55 })),
    { x: 5.5, y: 2.5, color: FIRE, radius: 3.4, strength: 0.5, pulse: true },
    // 벽난로: 가장 크고 따뜻한 빛 웅덩이. 천천히 숨 쉬듯 밝아졌다 어두워진다.
    { x: 21, y: 1.9, color: FIRE, radius: 6.5, strength: 0.7, pulse: true },
    { x: 21, y: 3.2, color: WARM, radius: 3.2, strength: 0.35, pulse: true },
    // 창빛: 색과 세기는 하루의 시간(daylight.js)을 따른다. MOON은 밤의 기본색이다.
    ...[14, 25.75].map((x) => ({ x: x + 0.5, y: 0.6, color: MOON, radius: 2.4, strength: 0.18, window: true })),
    // 술 카운터 위 등불
    { x: 7.5, y: 7.6, color: CANDLE, radius: 3.4, strength: 0.42 },
    // 아래쪽 술통 탁자·상자 탁자 위 등불
    { x: 18.6, y: 15.2, color: CANDLE, radius: 2.6, strength: 0.38 },
    { x: 22.5, y: 15.3, color: CANDLE, radius: 2.2, strength: 0.3 },
    // 새 소품 무리 위 촛불·등불(아래 술통 탁자, 조용한 상자 탁자, 책장 옆 읽는 자리)
    { x: 14.5, y: 13.4, color: CANDLE, radius: 2.4, strength: 0.34 },
    { x: 24.35, y: 13.5, color: CANDLE, radius: 2.4, strength: 0.4 },
    { x: 26.8, y: 1.55, color: CANDLE, radius: 2.7, strength: 0.48 },
    // 주방: 화로 말고도 돌바닥 전체에 따뜻한 반사광을 깔아 홀과 같은 색 온도로 읽히게 한다.
    { x: 6.5, y: 3, color: WARM, radius: 6, strength: 0.12, fill: true },
    // 홀 아래쪽이 너무 어둡지 않게 깔아 주는 은은한 반사광. fill: 낮에는 세고 밤에는 옅어진다(daylight.js).
    { x: 9, y: 15.5, color: WARM, radius: 7, strength: 0.12, fill: true },
    { x: 22, y: 16.5, color: WARM, radius: 6, strength: 0.1, fill: true },
    // 오른쪽 벽 쪽(책장·화분)도 빛이 닿지 않아 검은 띠처럼 보이지 않게 은은하게 밝힌다.
    { x: 27.2, y: 5.5, color: WARM, radius: 5.5, strength: 0.12, fill: true },
    { x: 27.2, y: 12, color: WARM, radius: 5.5, strength: 0.1, fill: true },
  ]),
  candleLight: Object.freeze({ color: CANDLE, radius: 2.2, strength: 0.4 }),
  /**
   * 곱하기(multiply) 조명판의 바탕 밝기. 빛이 닿지 않는 곳은 이 색으로 어두워지고, 등불·촛불·
   * 벽난로 주변만 원래 밝기로 돌아온다. 캐릭터가 묻히지 않게 너무 어둡게 하지 않는다.
   */
  ambient: 0xa898a8,
});

/**
 * 식당 성장: 길드 게시판에서 산 시설(facilityId)과 장식(decorId)이 방에 나타나는 모습.
 * 렌더러는 산 것만 골라 그리고, 새로 생긴 것은 focus 자리에서 반짝이며 튀어나온다.
 * 모두 표시 전용이라 길·자리·충돌(맵 JSON)은 바뀌지 않는다. 바닥에 세우는 것은 벽에 붙은 칸이나
 * 이미 막힌 설비 위에만 둔다(tools/validate-tavern-decor.mjs가 자리·접근·서빙 칸을 피하는지 본다).
 *
 * - wall: 위쪽 벽 소품(x 타일, dy 픽셀 아래로). floor/solid: DECOR와 같은 규칙.
 * - overlays: 설비에 덧붙이는 작은 그림(월드 픽셀 기준, 아래 가운데 anchor, above 층).
 * - rugs: RUGS와 같은 모양. seatArt: 손님 의자 그림 바꾸기. hides: 감출 기본 가구 id.
 * - lights: DECOR.lights와 같은 모양. focus: 반짝임이 터지는 타일 좌표(여러 곳이면 배열).
 */
export const GROWTH_DECOR = Object.freeze({
  // 화로 온도계: 화로(5,2) 오른쪽 위에 놋쇠 눈금판, 화로 불빛이 한층 커지고(r12) 화로 뒤 벽에
  // 냄비 걸이가 하나 더 걸린다. 장작도 한 짐 더 쌓인다. 화로가 "큰 부엌"으로 바뀐 것이 멀리서도 보인다.
  "facility.kitchen_stage_1": Object.freeze({
    overlays: [{ art: "stoveGauge", x: 5 * 32 + 27, y: 2 * 32 + 14 }],
    wall: [{ art: "hangingPots", x: 3.1, dy: 0 }],
    floor: [{ art: "firewood", x: 4.45, y: 1 }],
    lights: [
      { x: 5.5, y: 2.3, color: FIRE, radius: 3.6, strength: 0.55, pulse: true },
      { x: 5.5, y: 1.2, color: WARM, radius: 2.2, strength: 0.3, pulse: true },
    ],
    focus: { x: 5.85, y: 1.7 },
  }),
  // 푹신한 긴의자: 손님 의자·걸상에 쿠션, 홀 위쪽 벽에 쿠션 긴의자.
  "facility.hall_stage_1": Object.freeze({
    seatArt: { chair: "chairCushion", stool: "stoolCushion" },
    solid: [{ art: "benchCushion", x: 16.5, footY: 2.05 }],
    focus: { x: 16.5, y: 1.4 },
  }),
  // 구리 선반: 배식대(8,2) 위 벽에 구리 냄비 선반. 창고(11,2) 뒤 벽에 선반이 하나 더 걸리고 식재료 상자가 쌓인다(r12).
  "facility.storage_stage_1": Object.freeze({
    wall: [{ art: "copperShelf", x: 8.5, dy: 0 }, { art: "shelf", x: 11.1, dy: 0 }],
    floor: [{ art: "crate", x: 11.85, y: 1 }, { art: "sack", x: 12.45, y: 1.2 }],
    focus: [{ x: 9, y: 0.6 }, { x: 11.9, y: 1.2 }],
  }),
  "decor.window_flowers": Object.freeze({
    wall: [{ art: "flowerBox", x: 14.06, dy: 23 }, { art: "flowerBox", x: 25.81, dy: 23 }],
    focus: [{ x: 14.5, y: 0.9 }, { x: 26.25, y: 0.9 }],
  }),
  "decor.gold_rug": Object.freeze({
    rugs: [{ art: "rugGold", x: 18.5, y: 10.25, width: 4, height: 2.5 }],
    focus: { x: 20.5, y: 11.5 },
  }),
  "decor.standing_lanterns": Object.freeze({
    solid: [{ art: "standingLantern", x: 28.5, footY: 5.9 }, { art: "standingLantern", x: 28.5, footY: 12.9 }],
    lights: [
      { x: 28.5, y: 4.9, color: CANDLE, radius: 3, strength: 0.8, pulse: true },
      { x: 28.5, y: 11.9, color: CANDLE, radius: 3, strength: 0.8, pulse: true },
    ],
    focus: [{ x: 28.5, y: 5 }, { x: 28.5, y: 12 }],
  }),
  "decor.hearth_armchairs": Object.freeze({
    hides: ["hearth-stool-left", "hearth-stool-right"],
    solid: [{ art: "armchair", x: 19.55, footY: 4.1 }, { art: "armchair", x: 22.45, footY: 4.1, flipX: true }],
    focus: [{ x: 19.55, y: 3.5 }, { x: 22.45, y: 3.5 }],
  }),
  // ---- r12-growth: 평판 단계(renown.N). 판 안에서 가장 높았던 평판이 단계를 넘으면 식당이 스스로 바뀐다.
  // 산 것이 아니라 손님이 늘며 생기는 변화다(js/domain/tavern-decor.js RENOWN_TIERS). 모두 표시 전용.
  // 1단계 "단골이 생긴 집": 구석 거미줄·먼지가 걷히고(hides: shabby), 탁자마다 꽃병, 벽난로 왼쪽에 깃발.
  "renown.1": Object.freeze({
    hides: ["shabby"],
    items: [
      { table: "table.01", item: TABLE_ITEM.VASE, dx: 17, dy: -7 },
      { table: "table.03", item: TABLE_ITEM.VASE, dx: 9, dy: -4 },
      { table: "table.05", item: TABLE_ITEM.VASE, dx: 17, dy: -7 },
    ],
    wall: [{ art: "banner", x: 18.62, dy: 0 }],
    focus: [{ x: 19.1, y: 0.7 }, { x: 15.5, y: 5.8 }, { x: 25.75, y: 6.1 }, { x: 20.5, y: 10.8 }],
  }),
  // 2단계 "이름난 주점": 홀 윗벽을 가로지르는 삼각 깃발 줄, 바랜 서빙 길 깔개를 걷고 새 붉은 깔개를 깐다,
  // 술 카운터 위 촛불.
  "renown.2": Object.freeze({
    hides: ["serving-runner"],
    rugs: [{ art: "rug", x: 11.5, y: 8, width: 15.5, height: 1.5 }],
    garlands: [
      { x0: 13.1, x1: 17.55, y: 0.2, sag: 0.32, colors: [0xb8432f, 0xe2b448, 0x4f8a4a, 0xeedcb0] },
      { x0: 22.05, x1: 24.6, y: 0.2, sag: 0.26, colors: [0xe2b448, 0xb8432f, 0x3f6a9a, 0xeedcb0] },
      { x0: 25.4, x1: 28.0, y: 0.2, sag: 0.26, colors: [0x4f8a4a, 0xe2b448, 0xb8432f, 0xeedcb0] },
    ],
    overlays: [
      { art: "candle", x: 6.55 * 32, y: 7.55 * 32 },
      { art: "candle", x: 8.45 * 32, y: 7.55 * 32 },
    ],
    lights: [
      { x: 6.55, y: 7.2, color: CANDLE, radius: 2, strength: 0.42, pulse: true },
      { x: 8.45, y: 7.2, color: CANDLE, radius: 2, strength: 0.42, pulse: true },
    ],
    focus: [{ x: 15.3, y: 0.6 }, { x: 19.25, y: 8.7 }, { x: 26.7, y: 0.6 }],
  }),
  // 3단계 "명성 높은 주점": 깃발 줄 아래 따뜻한 전구 줄(빛이 하나씩 켜진다), 주방 벽에도 깃발 줄,
  // 벽난로 굴뚝에 금별 현판. 밤이 되면 홀 윗벽이 전구 빛으로 반짝인다.
  "renown.3": Object.freeze({
    garlands: [
      { x0: 13.1, x1: 17.55, y: 0.62, sag: 0.22, bulbs: true },
      { x0: 22.05, x1: 28.0, y: 0.62, sag: 0.3, bulbs: true },
      { x0: 1.1, x1: 4.95, y: 0.2, sag: 0.28, colors: [0xe2b448, 0xb8432f, 0xeedcb0, 0x4f8a4a] },
      { x0: 6.15, x1: 8.4, y: 0.2, sag: 0.22, colors: [0xb8432f, 0xe2b448, 0x4f8a4a, 0xeedcb0] },
    ],
    plaques: [{ x: 21, y: 0.1 }],
    lights: [
      ...[13.9, 15.4, 16.9, 22.8, 24.4, 26.0, 27.4].map((x) => ({ x, y: 0.95, color: CANDLE, radius: 1.5, strength: 0.5, pulse: true })),
    ],
    focus: [{ x: 21, y: 0.4 }, { x: 15.3, y: 1 }, { x: 25, y: 1 }],
  }),
});

/**
 * r12-growth: 평판 0단계(처음 며칠)의 허름함. 구석 거미줄과 벽 밑 먼지 뭉치를 PIXI Graphics로 그린다.
 * renown.1이 hides: ["shabby"]로 걷어 낸다. 좌표는 월드 픽셀(cobwebs: 모서리 점, flip: 오른쪽 모서리),
 * dust: 타일 좌표. 길 위가 아닌 벽 밑에만 둔다.
 */
export const SHABBY = Object.freeze({
  cobwebs: Object.freeze([
    { x: 32, y: 0, flip: false },
    { x: 13 * 32, y: 0, flip: true },
    { x: 13 * 32, y: 0, flip: false },
    { x: 29 * 32, y: 0, flip: true },
    { x: 19.45 * 32, y: 0, flip: true },
    { x: 22 * 32, y: 0, flip: false },
  ]),
  dust: Object.freeze([
    { x: 13.7, y: 1.55 }, { x: 18.2, y: 1.6 }, { x: 23.7, y: 1.65 }, { x: 28.6, y: 10.7 },
    { x: 2.2, y: 6.5 }, { x: 12.7, y: 18.55 }, { x: 24.9, y: 18.5 }, { x: 1.4, y: 16.4 },
    { x: 15.2, y: 1.45 }, { x: 26.3, y: 1.5 }, { x: 28.55, y: 6.6 }, { x: 16.4, y: 18.6 },
  ]),
});

/** 게시판 행 아이콘: 방에 나타나는 그림을 그대로 작게 보여 준다(ART_PATH 키). */
export const GROWTH_ICON_ART = Object.freeze({
  "facility.kitchen_stage_1": "stoveGauge",
  "facility.hall_stage_1": "chairCushion",
  "facility.storage_stage_1": "copperShelf",
  "decor.window_flowers": "flowerBox",
  "decor.gold_rug": "rugGold",
  "decor.standing_lanterns": "standingLantern",
  "decor.hearth_armchairs": "armchair",
});

/** r12-growth: 결과 화면 등에서 평판 단계를 보여 줄 그림(ART_PATH 키). */
export const RENOWN_ICON_ART = Object.freeze({ "renown.1": "plant", "renown.2": "banner", "renown.3": "standingLantern" });
