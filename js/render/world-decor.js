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
});

export const WORLD_ART_ASSET_IDS = Object.freeze([
  "tile.floor.wood_a", "tile.floor.wood_b", "tile.floor.wood_c", "tile.floor.wood_d",
  "tile.floor.stone_a", "tile.floor.stone_b", "tile.wall.face_a", "tile.wall.face_b", "tile.wall.cap",
  "decor.rug", "decor.window", "decor.torch", "decor.banner", "decor.shelf", "decor.barrel", "decor.crate",
  "decor.sack", "decor.plant", "decor.chair", "decor.door", "decor.doormat", "decor.sign_construction",
  "decor.hanging_pots", "decor.candle", "light.glow", "light.vignette", "ui.order_bubble",
]);

/** 주방 돌바닥 구역(타일, 끝 포함). 설비가 놓인 위쪽 왼편이다. */
export const KITCHEN_TILES = Object.freeze({ x0: 1, y0: 1, x1: 12, y1: 4 });

/** 식당 홀 러그(타일 단위 사각형). 테이블 두 줄 밑에 하나씩 깐다. */
export const RUGS = Object.freeze([
  Object.freeze({ x: 13.25, y: 5.25, width: 14.5, height: 3.5 }),
  Object.freeze({ x: 13.25, y: 10.25, width: 14.5, height: 3.5 }),
  // 입구 문(3, 19)에서 홀로 이어지는 긴 깔개. 손님이 들어오는 길을 눈으로 보여 준다.
  Object.freeze({ x: 2.5, y: 11, width: 2, height: 7 }),
]);

const WARM = 0xff9a3c;
const FIRE = 0xff6a20;
const MOON = 0x5d7cff;
const CANDLE = 0xffc060;

export const DECOR = Object.freeze({
  wall: Object.freeze([
    { art: "shelf", x: 1 },
    { art: "hangingPots", x: 5 },
    { art: "torch", x: 7 },
    { art: "shelf", x: 10 },
    { art: "torch", x: 12.5 },
    { art: "window", x: 15 },
    { art: "torch", x: 17.5 },
    { art: "window", x: 20 },
    { art: "banner", x: 22.5 },
    { art: "window", x: 25 },
    { art: "torch", x: 27.5 },
  ]),
  floor: Object.freeze([
    { art: "crate", x: 1, y: 3 },
    { art: "sack", x: 12, y: 2 },
    { art: "plant", x: 13, y: 1 },
    { art: "plant", x: 28, y: 1 },
    { art: "barrel", x: 1, y: 7 },
    { art: "barrel", x: 1, y: 8 },
    { art: "sack", x: 1, y: 9 },
    { art: "plant", x: 1, y: 18 },
    // 홀 가장자리(벽에 붙은 칸)만 채워 빈 바닥이 덜 휑하게 한다. 테이블·동선 칸은 비워 둔다.
    { art: "plant", x: 28, y: 9 },
    { art: "crate", x: 1, y: 13 },
    { art: "barrel", x: 1, y: 14 },
    { art: "plant", x: 12, y: 18 },
    { art: "barrel", x: 20, y: 18 },
    { art: "sack", x: 21, y: 18 },
    { art: "doormat", x: 3, y: 18, flat: true },
    // 닫힌 확장 구역(타일 26~28, 14~18): 공사 중인 창고처럼 보이게 쌓아 둔다.
    { art: "crate", x: 26, y: 15 },
    { art: "crate", x: 27, y: 15 },
    { art: "barrel", x: 28, y: 15 },
    { art: "sign", x: 27, y: 17 },
    { art: "crate", x: 26, y: 18 },
    { art: "sack", x: 28, y: 18 },
  ]),
  /** 아래쪽 벽(캡 타일) 위에 그리는 문. 손님 입구(타일 2~4, 18행)와 맞춘다. */
  doors: Object.freeze([{ art: "door", x: 3, y: 19 }]),
  lights: Object.freeze([
    ...[7, 12.5, 17.5, 27.5].map((x) => ({ x: x + 0.5, y: 0.3, color: WARM, radius: 4.6, strength: 0.55 })),
    { x: 5.5, y: 2.5, color: FIRE, radius: 3.4, strength: 0.5, pulse: true },
    ...[15, 20, 25].map((x) => ({ x: x + 0.5, y: 0.6, color: MOON, radius: 2.4, strength: 0.18 })),
    // 홀 아래쪽이 너무 어둡지 않게 깔아 주는 은은한 난롯빛(반사광).
    { x: 9, y: 15.5, color: WARM, radius: 7, strength: 0.14 },
    { x: 21, y: 16.5, color: WARM, radius: 6, strength: 0.1 },
  ]),
  candleLight: Object.freeze({ color: CANDLE, radius: 1.9, strength: 0.32 }),
});
