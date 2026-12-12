#!/usr/bin/env node
/**
 * 던전식당 월드 아트를 코드로 직접 그린다 (외부 이미지·생성형 AI 없이 이 저장소에서 만든 픽셀 아트).
 *
 * 결과물은 assets/art/world/*.png 원본으로 저장되고, generate-assets.mjs가 이를 그대로
 * (리사이즈 없이) assets/generated/world/ 아래 canonical PNG로 복사한다.
 * 같은 코드를 다시 돌리면 바이트까지 같은 결과가 나오도록 Math.random·시계를 쓰지 않고
 * 좌표 해시로만 변화를 준다.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, encodeCanonicalPng } from "./asset-gen/png-codec.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = resolve(root, "assets/art/world");

// ---------------------------------------------------------------- 캔버스 도구

function canvas(width, height) {
  return { width, height, pixels: new Uint8Array(width * height * 4) };
}

function rgb(hex) {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** alpha 합성으로 한 픽셀을 칠한다. 범위 밖은 무시한다. */
function plot(image, x, y, hex, alpha = 1) {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
  const [r, g, b] = rgb(hex);
  const i = (y * image.width + x) * 4;
  const srcA = Math.round(alpha * 255);
  if (srcA >= 255 || image.pixels[i + 3] === 0) {
    image.pixels[i] = r; image.pixels[i + 1] = g; image.pixels[i + 2] = b;
    image.pixels[i + 3] = Math.max(image.pixels[i + 3], srcA);
    return;
  }
  const a = srcA / 255;
  image.pixels[i] = Math.round(r * a + image.pixels[i] * (1 - a));
  image.pixels[i + 1] = Math.round(g * a + image.pixels[i + 1] * (1 - a));
  image.pixels[i + 2] = Math.round(b * a + image.pixels[i + 2] * (1 - a));
  image.pixels[i + 3] = Math.min(255, image.pixels[i + 3] + Math.round(srcA * (1 - image.pixels[i + 3] / 255)));
}

function rect(image, x, y, w, h, hex, alpha = 1) {
  for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) plot(image, xx, yy, hex, alpha);
}

function hline(image, x, y, w, hex, alpha = 1) { rect(image, x, y, w, 1, hex, alpha); }
function vline(image, x, y, h, hex, alpha = 1) { rect(image, x, y, 1, h, hex, alpha); }

/** 좌표 기반 결정적 해시 → [0,1). 같은 입력이면 항상 같은 값. */
function hash(...values) {
  let h = 2166136261;
  for (const value of values) {
    h ^= value & 0xffff; h = Math.imul(h, 16777619);
    h ^= (value >>> 16) & 0xffff; h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function ellipse(image, cx, cy, rx, ry, hex, alpha = 1) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) plot(image, x, y, hex, alpha);
    }
  }
}

/** 투명하지 않은 픽셀 바깥쪽에 1px 외곽선을 두른다 (픽셀 아트 소품 가독성). */
function outline(image, hex = "#140e10") {
  const copy = new Uint8Array(image.pixels);
  const solid = (x, y) => x >= 0 && y >= 0 && x < image.width && y < image.height && copy[(y * image.width + x) * 4 + 3] > 0;
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
    if (solid(x, y)) continue;
    if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) plot(image, x, y, hex);
  }
}

function blit(target, source, dx, dy, { flipX = false } = {}) {
  for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width; x += 1) {
    const sx = flipX ? source.width - 1 - x : x;
    const i = (y * source.width + sx) * 4;
    const a = source.pixels[i + 3];
    if (a === 0) continue;
    const hex = `#${[source.pixels[i], source.pixels[i + 1], source.pixels[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    plot(target, dx + x, dy + y, hex, a / 255);
  }
}

// ---------------------------------------------------------------- 팔레트

const WOOD_PLANKS = ["#694930", "#61432b", "#6e4d2f", "#65462a"];
const WOOD = { seam: "#2c1c12", dark: "#4a3020", grain: "#553824", light: "#86603b", knot: "#3a2518" };
const STONE = { mortar: "#25222a", base: ["#4b4750", "#534f57", "#45414a", "#4f4a4d"], light: "#625d66", dark: "#3a363e" };
const BRICK = { mortar: "#1f1a20", base: ["#4d3f46", "#57474e", "#493b42", "#524349"], light: "#68575e", dark: "#3a2e34" };
const CAP = { base: "#231c22", speck: "#2c242b", dark: "#1a1419" };
const RUG_RED = { edge: "#2b1214", band: "#b98234", bandDark: "#8a5a22", field: "#7d2f2c", fieldDark: "#6a2625", motif: "#c99a48", motifDark: "#9a3b32" };

// ---------------------------------------------------------------- 타일

/**
 * 나무 바닥 32×32. 판자 4줄(8px)이며 각 줄의 기본색은 줄 번호로만 정해서 좌우 타일이
 * 이음매 없이 이어진다. 변형(variant)마다 판자 끝 이음매 위치와 결이 달라 반복감이 줄어든다.
 */
function drawWoodFloor(variant) {
  const image = canvas(32, 32);
  for (let plank = 0; plank < 4; plank += 1) {
    const y0 = plank * 8;
    const base = WOOD_PLANKS[plank];
    rect(image, 0, y0, 32, 8, base);
    hline(image, 0, y0, 32, WOOD.light, 0.35);
    hline(image, 0, y0 + 7, 32, WOOD.seam);
    // 나뭇결: 짧은 가로 줄무늬
    for (let x = 0; x < 32; x += 1) {
      for (let y = y0 + 1; y < y0 + 7; y += 1) {
        const n = hash(variant, x >> 2, y, plank);
        if (n < 0.09) plot(image, x, y, WOOD.grain, 0.65);
        else if (n > 0.975) plot(image, x, y, WOOD.light, 0.25);
      }
    }
    // 판자 끝 이음매 (변형마다 위치가 다르다)
    const jointX = 3 + Math.floor(hash(variant, plank, 77) * 26);
    if (hash(variant, plank, 11) < 0.35) {
      vline(image, jointX, y0, 7, WOOD.seam);
      vline(image, jointX + 1, y0, 7, WOOD.light, 0.3);
      // 못 자국
      plot(image, jointX - 2, y0 + 2, WOOD.knot); plot(image, jointX - 2, y0 + 5, WOOD.knot);
      plot(image, jointX + 3, y0 + 2, WOOD.knot); plot(image, jointX + 3, y0 + 5, WOOD.knot);
    }
    if (hash(variant, plank, 5) < 0.15) {
      const kx = 4 + Math.floor(hash(variant, plank, 6) * 24);
      ellipse(image, kx + 0.5, y0 + 4, 2, 1.4, WOOD.knot, 0.85);
      plot(image, kx, y0 + 4, WOOD.dark);
    }
  }
  return image;
}

/** 주방 돌바닥 32×32. 위·왼쪽 테두리에만 줄눈을 그려 이어 붙이면 한 줄짜리 줄눈이 된다. */
function drawStoneFloor(variant) {
  const image = canvas(32, 32);
  const split = variant % 2 === 0 ? 16 : 12;
  const stones = [
    [0, 0, split, 16], [split, 0, 32 - split, 16],
    [0, 16, 32 - split, 16], [32 - split, 16, split, 16],
  ];
  stones.forEach(([x, y, w, h], index) => {
    const base = STONE.base[Math.floor(hash(variant, index) * STONE.base.length)];
    rect(image, x, y, w, h, base);
    hline(image, x + 1, y + 1, w - 2, STONE.light, 0.55);
    vline(image, x + 1, y + 1, h - 2, STONE.light, 0.35);
    hline(image, x + 1, y + h - 1, w - 1, STONE.dark);
    vline(image, x + w - 1, y + 1, h - 1, STONE.dark, 0.8);
    for (let yy = y + 2; yy < y + h - 1; yy += 1) for (let xx = x + 2; xx < x + w - 1; xx += 1) {
      const n = hash(variant, xx, yy, 3);
      if (n < 0.06) plot(image, xx, yy, STONE.dark, 0.8);
      else if (n > 0.97) plot(image, xx, yy, STONE.light, 0.6);
    }
    hline(image, x, y, w, STONE.mortar);
    vline(image, x, y, h, STONE.mortar);
  });
  return image;
}

/** 위쪽 벽 정면 32×32: 벽돌 22px + 나무 징두리판 10px. 좌우로 이어진다. */
function drawWallFace(variant) {
  const image = canvas(32, 32);
  rect(image, 0, 0, 32, 22, BRICK.mortar);
  for (let row = 0; row < 4; row += 1) {
    const y = row * 5 + 1;
    const offset = row % 2 === 0 ? 0 : 8;
    for (let start = -16 + offset; start < 32; start += 16) {
      const base = BRICK.base[Math.floor(hash(variant, row, start + 40) * BRICK.base.length)];
      const x0 = Math.max(0, start + 1);
      const x1 = Math.min(32, start + 16);
      if (x1 <= x0) continue;
      rect(image, x0, y, x1 - x0, 4, base);
      hline(image, x0, y, x1 - x0, BRICK.light, 0.6);
      hline(image, x0, y + 3, x1 - x0, BRICK.dark, 0.8);
      for (let xx = x0; xx < x1; xx += 1) if (hash(variant, xx, row, 9) < 0.12) plot(image, xx, y + 1 + Math.floor(hash(xx, row) * 2), BRICK.dark, 0.7);
    }
  }
  // 징두리판
  rect(image, 0, 22, 32, 10, "#4a3020");
  hline(image, 0, 21, 32, "#86603b");
  hline(image, 0, 22, 32, "#2c1c12");
  for (let x = 0; x < 32; x += 8) {
    vline(image, x, 23, 8, "#2c1c12", 0.9);
    vline(image, x + 1, 23, 8, "#6b4a30", 0.6);
  }
  hline(image, 0, 31, 32, "#1b120c");
  hline(image, 0, 30, 32, "#3a2518");
  return image;
}

/** 옆·아래 벽의 윗면(캡) 32×32. 테두리 하이라이트는 렌더러가 이웃 바닥 방향에만 그린다. */
function drawWallCap(variant) {
  const image = canvas(32, 32);
  rect(image, 0, 0, 32, 32, CAP.base);
  for (let y = 0; y < 32; y += 1) for (let x = 0; x < 32; x += 1) {
    const n = hash(variant, x >> 1, y >> 1, 21);
    if (n < 0.18) plot(image, x, y, CAP.speck);
    else if (n > 0.93) plot(image, x, y, CAP.dark);
  }
  return image;
}

/** 러그 48×48 (16px 9칸 분할용). 모서리·가장자리·가운데 무늬가 각각 16px 단위로 반복된다. */
function drawRug(RUG = RUG_RED) {
  const image = canvas(48, 48);
  rect(image, 0, 0, 48, 48, RUG.field);
  for (let y = 0; y < 48; y += 1) for (let x = 0; x < 48; x += 1) {
    if (hash(x, y, 31) < 0.08) plot(image, x, y, RUG.fieldDark);
  }
  // 가운데 16×16 다이아몬드 무늬 (가운데 칸이 반복되어 패턴이 된다)
  for (let y = 16; y < 32; y += 1) for (let x = 16; x < 32; x += 1) {
    const d = Math.abs(x - 23.5) + Math.abs(y - 23.5);
    if (d >= 5.5 && d < 6.5) plot(image, x, y, RUG.motif);
    else if (d < 2) plot(image, x, y, RUG.motifDark);
    else if (d >= 2 && d < 3) plot(image, x, y, RUG.motif, 0.7);
  }
  // 가장자리 띠: 바깥 어두운 테 2px → 금색 띠 3px → 빨간 줄 → 금색 1px
  const band = (inset, w, hex) => {
    rect(image, inset, inset, 48 - inset * 2, w, hex);
    rect(image, inset, 48 - inset - w, 48 - inset * 2, w, hex);
    rect(image, inset, inset, w, 48 - inset * 2, hex);
    rect(image, 48 - inset - w, inset, w, 48 - inset * 2, hex);
  };
  band(0, 2, RUG.edge);
  band(2, 4, RUG.band);
  band(6, 1, RUG.bandDark);
  band(9, 1, RUG.band);
  // 띠 위의 점무늬 (4px 간격이라 가장자리 칸을 반복해도 이어진다)
  for (let i = 0; i < 48; i += 4) {
    for (const [x, y] of [[i + 1, 3], [i + 1, 44], [3, i + 1], [44, i + 1]]) {
      plot(image, x, y, RUG.edge); plot(image, x + 1, y, RUG.edge, 0.5);
    }
  }
  // 술 장식 (위아래)
  for (let x = 1; x < 47; x += 2) { plot(image, x, 0, RUG.band, 0.7); plot(image, x, 47, RUG.band, 0.7); }
  return image;
}

// ---------------------------------------------------------------- 소품

function drawWindow() {
  const image = canvas(32, 32);
  rect(image, 5, 3, 22, 18, "#3a2518"); // 바깥 틀
  rect(image, 7, 5, 18, 14, "#1d2c4a"); // 밤하늘
  for (let y = 5; y < 19; y += 1) for (let x = 7; x < 25; x += 1) {
    if (y < 10) plot(image, x, y, "#2a3d63", 0.6);
    if (hash(x, y, 4) < 0.03) plot(image, x, y, "#cfe0ff");
  }
  ellipse(image, 20.5, 8.5, 2.2, 2.2, "#f2e6b8"); // 달
  plot(image, 21, 8, "#1d2c4a", 0.5);
  vline(image, 15, 5, 14, "#5f4029"); vline(image, 16, 5, 14, "#3a2518");
  hline(image, 7, 11, 18, "#5f4029"); hline(image, 7, 12, 18, "#3a2518");
  hline(image, 7, 5, 18, "#9fb6d8", 0.35);
  rect(image, 4, 20, 24, 3, "#73502f"); // 창턱
  hline(image, 4, 20, 24, "#94653d");
  hline(image, 4, 22, 24, "#2c1c12");
  // 창턱 화분
  rect(image, 8, 17, 4, 3, "#9a4b2c"); hline(image, 8, 17, 4, "#c06a3a");
  plot(image, 9, 15, "#4f8a3c"); plot(image, 10, 14, "#5fa04a"); plot(image, 10, 16, "#4f8a3c"); plot(image, 11, 15, "#5fa04a");
  outline(image);
  return image;
}

function drawTorch() {
  const image = canvas(32, 32);
  rect(image, 14, 14, 4, 3, "#6a6470"); // 벽 고정쇠
  hline(image, 14, 14, 4, "#8f8896");
  rect(image, 15, 12, 2, 12, "#5f4029"); // 손잡이
  vline(image, 15, 12, 12, "#86603b");
  rect(image, 13, 10, 6, 3, "#4a4450"); // 받침 그릇
  hline(image, 13, 10, 6, "#7a7380");
  // 불꽃
  ellipse(image, 16, 6.5, 3.2, 4.6, "#d9541e");
  ellipse(image, 16, 7.5, 2.2, 3.2, "#f0952a");
  ellipse(image, 16, 8.5, 1.2, 1.8, "#ffe08a");
  plot(image, 16, 1, "#f0952a");
  outline(image, "#1a1012");
  return image;
}

function drawBanner() {
  const image = canvas(32, 32);
  hline(image, 6, 2, 20, "#3a2518"); hline(image, 6, 3, 20, "#86603b"); // 봉
  plot(image, 5, 2, "#c99a48"); plot(image, 26, 2, "#c99a48");
  rect(image, 8, 4, 16, 20, "#6e2a3c");
  for (let y = 4; y < 24; y += 1) { plot(image, 8, y, "#4f1d2b"); plot(image, 23, y, "#4f1d2b"); }
  // 아래쪽 제비꼬리
  for (let i = 0; i < 4; i += 1) { rect(image, 8 + i, 24 + i, 8 - i * 2, 1, "#6e2a3c"); rect(image, 16 + i, 24 + i, 8 - i * 2, 1, "#6e2a3c"); }
  // 문장: 금색 화로 + 국자
  rect(image, 12, 13, 8, 4, "#d9a441"); hline(image, 12, 13, 8, "#f3d27a"); hline(image, 12, 16, 8, "#9a6a22");
  rect(image, 13, 17, 1, 2, "#9a6a22"); rect(image, 18, 17, 1, 2, "#9a6a22");
  ellipse(image, 16, 10.5, 2, 2.6, "#f0952a"); plot(image, 16, 10, "#ffe08a"); plot(image, 16, 11, "#ffe08a");
  hline(image, 9, 6, 14, "#d9a441", 0.8); hline(image, 9, 21, 14, "#d9a441", 0.8);
  outline(image);
  return image;
}

function drawShelf() {
  const image = canvas(32, 32);
  // 선반 판 2단
  for (const y of [12, 24]) {
    rect(image, 2, y, 28, 3, "#73502f"); hline(image, 2, y, 28, "#94653d"); hline(image, 2, y + 2, 28, "#3a2518");
    rect(image, 4, y + 3, 2, 2, "#3a2518"); rect(image, 26, y + 3, 2, 2, "#3a2518");
  }
  // 위 칸: 단지들
  rect(image, 4, 6, 5, 6, "#8a5a3a"); hline(image, 4, 6, 5, "#b07a4a"); rect(image, 5, 5, 3, 1, "#c8b89a");
  rect(image, 11, 8, 4, 4, "#3f6a8a"); hline(image, 11, 8, 4, "#5f8fb0");
  rect(image, 17, 4, 4, 8, "#5a7a3a"); hline(image, 17, 4, 4, "#7a9a4a"); rect(image, 18, 3, 2, 1, "#8a6a4a");
  rect(image, 23, 7, 5, 5, "#a04a3a"); hline(image, 23, 7, 5, "#c06a4a"); rect(image, 24, 6, 3, 1, "#c8b89a");
  // 아래 칸: 냄비·접시
  ellipse(image, 9, 20.5, 4.5, 3.5, "#5a5560"); hline(image, 5, 18, 9, "#7a7380"); hline(image, 3, 19, 2, "#5a5560"); hline(image, 14, 19, 2, "#5a5560");
  for (let i = 0; i < 3; i += 1) { ellipse(image, 22, 22.5 - i * 1.5, 5, 1.4, i % 2 ? "#d8cfc0" : "#bfb5a5"); }
  outline(image);
  return image;
}

function drawBarrel() {
  const image = canvas(32, 32);
  ellipse(image, 16, 18, 10, 12, "#6b4a30");
  for (let x = 7; x <= 25; x += 3) vline(image, x, 8, 21, "#553824", 0.8);
  ellipse(image, 13, 15, 3, 9, "#86603b", 0.45);
  rect(image, 6, 11, 20, 2, "#4a4450"); hline(image, 6, 11, 20, "#7a7380");
  rect(image, 6, 23, 20, 2, "#4a4450"); hline(image, 6, 23, 20, "#7a7380");
  ellipse(image, 16, 7.5, 9, 3, "#5f4029");
  ellipse(image, 16, 7.5, 7, 2, "#73502f");
  hline(image, 12, 7, 8, "#553824");
  outline(image);
  return image;
}

function drawCrate() {
  const image = canvas(32, 32);
  rect(image, 5, 9, 22, 20, "#86603b");
  rect(image, 5, 9, 22, 3, "#94653d");
  for (const y of [12, 20, 27]) hline(image, 5, y, 22, "#5f4029");
  rect(image, 5, 9, 3, 20, "#5f4029"); rect(image, 24, 9, 3, 20, "#5f4029");
  for (let i = 0; i < 15; i += 1) { plot(image, 8 + i, 26 - i, "#5f4029"); plot(image, 9 + i, 26 - i, "#73502f"); }
  plot(image, 6, 10, "#c8b89a"); plot(image, 25, 10, "#c8b89a"); plot(image, 6, 27, "#c8b89a"); plot(image, 25, 27, "#c8b89a");
  outline(image);
  return image;
}

function drawSack() {
  const image = canvas(32, 32);
  ellipse(image, 16, 21, 9, 8, "#b49a6a");
  ellipse(image, 16, 13, 5, 4, "#b49a6a");
  rect(image, 13, 9, 6, 3, "#a08858");
  hline(image, 12, 15, 8, "#7a6440");
  ellipse(image, 13, 20, 3, 4, "#c8b080", 0.6);
  for (let i = 0; i < 4; i += 1) plot(image, 18 + i, 22 + (i % 2), "#8a7450");
  // 곡물이 살짝 쏟아짐
  for (const [x, y] of [[23, 28], [25, 27], [26, 29], [22, 29]]) plot(image, x, y, "#e0c27a");
  outline(image);
  return image;
}

function drawPlant() {
  const image = canvas(32, 32);
  rect(image, 10, 20, 12, 9, "#9a4b2c");
  hline(image, 9, 20, 14, "#c06a3a"); hline(image, 9, 21, 14, "#7a3820");
  vline(image, 12, 22, 6, "#b55c34", 0.6);
  const leaves = [[16, 8, 3, 6], [11, 12, 4, 3], [21, 12, 4, 3], [13, 6, 2, 5], [19, 7, 2, 5], [9, 16, 4, 2], [23, 16, 4, 2], [16, 14, 3, 4]];
  for (const [x, y, rx, ry] of leaves) ellipse(image, x, y, rx, ry, "#3f7a36");
  for (const [x, y, rx, ry] of leaves) ellipse(image, x - 0.6, y - 0.8, rx * 0.5, ry * 0.5, "#5fa04a");
  vline(image, 16, 12, 8, "#2f5a28");
  outline(image);
  return image;
}

/** 손님 의자 32×32 (오른쪽을 보는 옆모습). 반대편 자리는 렌더러가 좌우 반전한다. */
function drawChair(decorate = null) {
  const image = canvas(32, 32);
  rect(image, 8, 6, 3, 20, "#5f4029"); vline(image, 8, 6, 20, "#86603b"); // 등받이 기둥
  rect(image, 8, 8, 3, 2, "#73502f"); rect(image, 8, 13, 3, 2, "#73502f");
  rect(image, 9, 17, 15, 4, "#73502f"); hline(image, 9, 17, 15, "#94653d"); hline(image, 9, 20, 15, "#3a2518"); // 좌판
  rect(image, 11, 21, 2, 8, "#553824"); rect(image, 21, 21, 2, 8, "#553824"); // 다리
  hline(image, 12, 25, 10, "#3a2518");
  decorate?.(image);
  outline(image);
  return image;
}

function drawDoor() {
  const image = canvas(32, 32);
  rect(image, 3, 2, 26, 30, "#2c1c12");
  rect(image, 5, 4, 22, 28, "#6b4a30");
  for (let x = 5; x < 27; x += 5) vline(image, x, 4, 28, "#553824");
  ellipse(image, 16, 4, 11, 3, "#2c1c12");
  rect(image, 5, 10, 22, 2, "#4a4450"); hline(image, 5, 10, 22, "#7a7380");
  rect(image, 5, 24, 22, 2, "#4a4450"); hline(image, 5, 24, 22, "#7a7380");
  ellipse(image, 22, 18, 1.5, 1.5, "#d9a441");
  return image;
}

function drawDoormat() {
  const image = canvas(32, 32);
  rect(image, 3, 10, 26, 14, "#7a5a3a");
  rect(image, 4, 11, 24, 12, "#8a6a40");
  for (let y = 12; y < 22; y += 2) hline(image, 5, y, 22, "#6a4a2a", 0.7);
  for (let x = 4; x < 28; x += 2) { plot(image, x, 9, "#7a5a3a", 0.8); plot(image, x, 24, "#7a5a3a", 0.8); }
  return image;
}

function drawSign() {
  const image = canvas(32, 32);
  rect(image, 8, 14, 2, 16, "#553824"); rect(image, 22, 14, 2, 16, "#553824");
  rect(image, 3, 6, 26, 12, "#d9a441");
  for (let x = 3; x < 29; x += 1) for (let y = 6; y < 18; y += 1) if (((x + y) >> 2) % 2 === 0) plot(image, x, y, "#2a2025");
  rect(image, 5, 8, 22, 8, "#e8d8b8"); hline(image, 5, 8, 22, "#fff4dc");
  // 망치 그림
  rect(image, 11, 10, 6, 3, "#5a5560"); rect(image, 15, 12, 2, 3, "#86603b"); rect(image, 18, 11, 5, 1, "#86603b");
  outline(image);
  return image;
}

function drawHangingPots() {
  const image = canvas(32, 32);
  hline(image, 2, 4, 28, "#3a2518"); hline(image, 2, 5, 28, "#73502f");
  const pots = [[8, 13, 4, "#5a5560"], [17, 15, 5, "#8a5a3a"], [25, 12, 3, "#6a6470"]];
  for (const [x, y, r, hex] of pots) {
    vline(image, x, 6, y - r - 6, "#7a7380");
    ellipse(image, x, y, r, r * 0.8, hex);
    hline(image, x - r, y - Math.floor(r * 0.8), r * 2 + 1, "#9a94a0");
  }
  // 말린 허브 다발
  for (const x of [12, 21]) {
    vline(image, x, 6, 4, "#7a6440");
    for (let i = 0; i < 6; i += 1) plot(image, x - 1 + (i % 3), 10 + Math.floor(i / 2), i % 2 ? "#5f8a3c" : "#7aa24a");
  }
  outline(image);
  return image;
}

function drawCandleTable() {
  const image = canvas(16, 16);
  ellipse(image, 8, 13, 4, 1.5, "#bfb5a5");
  rect(image, 7, 7, 3, 6, "#f0e6cc"); vline(image, 7, 7, 6, "#fff8e6");
  plot(image, 8, 6, "#3a2518");
  ellipse(image, 8.5, 4, 1.4, 2.2, "#f0952a");
  plot(image, 8, 4, "#ffe08a");
  return image;
}

/** 손님 주문 말풍선 28×28. 가운데 20×18 칸에 렌더러가 요리 아이콘을 얹는다. 꼬리는 아래 가운데. */
function drawOrderBubble() {
  const image = canvas(28, 28);
  const body = "#f6ead0";
  const shade = "#e2cfa8";
  // 둥근 모서리 몸통 (2px 깎기)
  rect(image, 3, 1, 22, 20, body);
  rect(image, 1, 3, 26, 16, body);
  rect(image, 2, 2, 24, 18, body);
  // 아래쪽 그늘과 위쪽 하이라이트
  hline(image, 3, 20, 22, shade); hline(image, 2, 19, 24, shade);
  hline(image, 4, 2, 18, "#fffaf0");
  // 꼬리
  rect(image, 11, 21, 6, 1, body); rect(image, 12, 22, 4, 1, body); rect(image, 13, 23, 2, 1, shade); plot(image, 13, 24, shade);
  outline(image, "#2a1712");
  return image;
}

/** 조명용 둥근 빛 64×64 (흰색, 가운데서 바깥으로 부드럽게 사라짐). 렌더러가 색을 입히고 더하기 혼합한다. */
function drawGlow() {
  const image = canvas(64, 64);
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
    const d = Math.hypot(x + 0.5 - 32, y + 0.5 - 32) / 32;
    if (d >= 1) continue;
    const a = (1 - d) ** 2;
    const i = (y * 64 + x) * 4;
    image.pixels[i] = 255; image.pixels[i + 1] = 255; image.pixels[i + 2] = 255;
    image.pixels[i + 3] = Math.round(a * 255);
  }
  return image;
}

/** 화면 가장자리를 어둡게 하는 비네트 128×128 (렌더러가 화면 크기로 늘린다). */
function drawVignette() {
  const image = canvas(128, 128);
  for (let y = 0; y < 128; y += 1) for (let x = 0; x < 128; x += 1) {
    const dx = (x + 0.5 - 64) / 64;
    const dy = (y + 0.5 - 64) / 64;
    const d = Math.min(1, Math.hypot(dx, dy) / 1.25);
    const a = Math.max(0, (d - 0.45) / 0.55) ** 1.6 * 0.78;
    const i = (y * 128 + x) * 4;
    image.pixels[i] = 10; image.pixels[i + 1] = 7; image.pixels[i + 2] = 14;
    image.pixels[i + 3] = Math.round(a * 255);
  }
  return image;
}

// ---------------------------------------------------------------- 타이틀 그림

async function loadGenerated(relativePath) {
  return decodePng(await readFile(resolve(root, relativePath)));
}

function cropFrame(sheet, column, row, size = 64) {
  const frame = canvas(size, size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const from = ((row * size + y) * sheet.width + column * size + x) * 4;
    frame.pixels.set(sheet.pixels.subarray(from, from + 4), (y * size + x) * 4);
  }
  return frame;
}

function glowSpot(image, cx, cy, radius, hex, strength) {
  const [r, g, b] = rgb(hex);
  for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
    const d = Math.hypot(x - cx, y - cy) / radius;
    if (d >= 1) continue;
    const a = (1 - d) ** 2 * strength;
    const i = (y * image.width + x) * 4;
    image.pixels[i] = Math.min(255, Math.round(image.pixels[i] + r * a));
    image.pixels[i + 1] = Math.min(255, Math.round(image.pixels[i + 1] + g * a));
    image.pixels[i + 2] = Math.min(255, Math.round(image.pixels[i + 2] + b * a));
  }
}

function cropSheet(sheet, x, y, width, height) {
  const out = canvas(width, height);
  for (let yy = 0; yy < height; yy += 1) for (let xx = 0; xx < width; xx += 1) {
    const from = ((y + yy) * sheet.width + x + xx) * 4;
    out.pixels.set(sheet.pixels.subarray(from, from + 4), (yy * width + xx) * 4);
  }
  return out;
}

function tileRug(image, rug, rx, ry, rw, rh) {
  for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) {
    const sx = x < 16 ? x : x >= rw - 16 ? 48 - (rw - x) : 16 + ((x - 16) % 16);
    const sy = y < 16 ? y : y >= rh - 16 ? 48 - (rh - y) : 16 + ((y - 16) % 16);
    const i = (sy * 48 + sx) * 4;
    const hex = `#${[rug.pixels[i], rug.pixels[i + 1], rug.pixels[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    plot(image, rx + x, ry + y, hex);
  }
}

/**
 * 타이틀 화면 배경 480×270(1080p에서 정확히 4배). 캐릭터는 팀원 스프라이트 프레임을 줄이지 않고
 * 원본 픽셀 그대로 얹는다. 예전 320×180판은 64px 프레임을 2:1로 솎아 줄여서 왼쪽 의자의 짐꾼
 * 드워프(옆모습, 큰 상자를 멘 프레임)가 뭉개진 얼룩처럼 보였다.
 * 로고·버튼이 화면 가운데 위를 덮으므로 사람과 탁자는 아래쪽 1/3과 양옆에 둔다.
 */
async function drawTitleScene(art) {
  const image = canvas(480, 270);
  for (let ty = 0; ty < 9; ty += 1) for (let tx = 0; tx < 15; tx += 1) {
    if (ty === 0) blit(image, art.wallFace[Math.floor(hash(tx, 5) * art.wallFace.length)], tx * 32, 0);
    else blit(image, art.wood[Math.floor(hash(tx, ty, 88) * art.wood.length)], tx * 32, ty * 32);
  }
  for (let y = 32; y < 40; y += 1) hline(image, 0, y, 480, "#000000", 0.45 * (1 - (y - 32) / 8));
  // 벽: 벽난로(왼쪽), 횃불, 창, 깃발(로고 뒤), 창, 횃불, 매단 냄비
  blit(image, art.torch, 100, 0);
  blit(image, art.window, 144, 0);
  blit(image, art.banner, 224, 0);
  blit(image, art.window, 304, 0);
  blit(image, art.torch, 348, 0);
  blit(image, art.hangingPots, 440, 0);
  blit(image, art.antlers, 186, 0);
  blit(image, art.shieldSwords, 262, 0);
  // 러그
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 96; x += 1) {
    const i = (y * 96 + x) * 4;
    if (art.rugRound.pixels[i + 3] === 0) continue;
    const hex = `#${[art.rugRound.pixels[i], art.rugRound.pixels[i + 1], art.rugRound.pixels[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    plot(image, 20 + x, 74 + y, hex);
  }
  tileRug(image, art.rug, 150, 172, 180, 80);
  // 벽난로와 장작, 책장, 술 카운터
  blit(image, art.fireplace, 24, 0);
  blit(image, cropSheet(art.fire, 24, 0, 24, 22), 44, 34);
  blit(image, art.firewood, 88, 34);
  blit(image, art.bookshelf, 404, 16);
  blit(image, art.kegRack, 374, 98);
  blit(image, art.barCounter, 360, 124);
  blit(image, art.stool, 362, 152);
  blit(image, art.stool, 394, 152);
  blit(image, art.plant, 448, 58);
  blit(image, art.fern, 0, 150);
  blit(image, cropSheet(art.cat, 0, 0, 24, 16), 58, 98);
  blit(image, art.stool, 98, 92);
  // 탁자와 의자, 앉은 손님 둘 (프레임 원본 크기)
  const table = await loadGenerated("assets/generated/world/table.png");
  const goblin = cropFrame(await loadGenerated("assets/generated/characters/goblin-scholar.png"), 0, 2);
  const slime = cropFrame(await loadGenerated("assets/generated/characters/slime-gourmand.png"), 0, 1);
  const dwarf = cropFrame(await loadGenerated("assets/generated/characters/dwarf-courier.png"), 1, 0);
  const player = cropFrame(await loadGenerated("assets/generated/characters/player.png"), 1, 2);
  blit(image, art.chair, 178, 196);
  blit(image, art.chair, 270, 196, { flipX: true });
  blit(image, goblin, 160, 168);
  blit(image, slime, 256, 168);
  blit(image, table, 208, 176);
  blit(image, cropSheet(art.tableItems, 0, 0, 16, 16), 246, 188);
  blit(image, cropSheet(art.tableItems, 48, 0, 16, 16), 220, 192);
  blit(image, cropSheet(art.emotes, 0, 0, 16, 16), 292, 160);
  blit(image, cropSheet(art.emotes, 32, 0, 16, 16), 196, 160);
  // 들어오는 드워프(앞모습)와 쟁반을 든 주인장
  blit(image, dwarf, 66, 196);
  blit(image, player, 340, 192);
  // 아래쪽 소품
  blit(image, art.barrel, 2, 228);
  blit(image, art.barrel, 24, 238);
  blit(image, art.crate, 446, 232);
  blit(image, art.sack, 426, 240);
  blit(image, art.plant, 448, 196);
  // 따뜻한 불빛
  glowSpot(image, 56, 50, 90, "#ff7a30", 0.34);
  glowSpot(image, 116, 8, 60, "#ff9a3c", 0.28);
  glowSpot(image, 364, 8, 60, "#ff9a3c", 0.28);
  glowSpot(image, 236, 196, 60, "#ffb050", 0.24);
  glowSpot(image, 408, 130, 50, "#ffc060", 0.18);
  // 가장자리 어둡게
  for (let y = 0; y < 270; y += 1) for (let x = 0; x < 480; x += 1) {
    const d = Math.hypot((x - 240) / 240, (y - 135) / 135) / 1.3;
    const a = Math.max(0, (d - 0.45) / 0.55) ** 1.5 * 0.8;
    if (a > 0) plot(image, x, y, "#0b0810", a);
  }
  return image;
}

// ---------------------------------------------------------------- 품질 1라운드 소품 (홀을 채우는 가구·장식·손님 반응)

const STONE_WARM = { base: ["#5a524f", "#625955", "#544c49", "#5e5550"], light: "#7a706a", dark: "#3c3533", mortar: "#2a2324" };

/** 위쪽 벽에 붙이는 돌 벽난로 64×64. 위 32px는 벽, 아래 32px는 바닥 칸에 걸친다. 불은 따로 그린다. */
function drawFireplace() {
  const image = canvas(64, 64);
  // 굴뚝 몸통(벽 쪽): 돌을 엇갈려 쌓는다.
  for (let row = 0; row < 7; row += 1) {
    const y0 = row * 6;
    const offset = row % 2 ? 0 : 5;
    for (let x0 = 8 - offset; x0 < 56; x0 += 10) {
      const x = Math.max(8, x0); const w = Math.min(56, x0 + 10) - x;
      if (w <= 1) continue;
      const base = STONE_WARM.base[Math.floor(hash(row, x0, 3) * 4)];
      rect(image, x, y0, w - 1, 5, base);
      hline(image, x, y0, w - 1, STONE_WARM.light, 0.6);
      hline(image, x, y0 + 4, w - 1, STONE_WARM.dark, 0.7);
    }
  }
  rect(image, 7, 0, 1, 42, STONE_WARM.mortar); rect(image, 56, 0, 1, 42, STONE_WARM.mortar);
  // 벽난로 앞면(바닥 쪽으로 튀어나온 부분)
  rect(image, 4, 30, 56, 30, STONE_WARM.base[1]);
  for (let row = 0; row < 5; row += 1) {
    const y0 = 30 + row * 6;
    const offset = row % 2 ? 0 : 6;
    for (let x0 = 4 - offset; x0 < 60; x0 += 12) {
      const x = Math.max(4, x0); const w = Math.min(60, x0 + 12) - x;
      if (w <= 1) continue;
      rect(image, x, y0, w - 1, 5, STONE_WARM.base[Math.floor(hash(row, x0, 9) * 4)]);
      hline(image, x, y0, w - 1, STONE_WARM.light, 0.55);
      vline(image, x + w - 1, y0, 5, STONE_WARM.mortar);
    }
    hline(image, 4, y0 + 5, 56, STONE_WARM.mortar);
  }
  // 아치형 화구
  for (let y = 36; y < 60; y += 1) for (let x = 15; x < 49; x += 1) {
    const top = y < 44 ? Math.hypot((x + 0.5 - 32) / 17, (y - 44) / 8) <= 1 : true;
    if (top) plot(image, x, y, "#1a0f0e");
  }
  for (let y = 46; y < 60; y += 1) for (let x = 17; x < 47; x += 1) plot(image, x, y, "#3a1a10", (y - 46) / 20);
  // 화구 테두리 돌
  for (let a = 0; a <= 16; a += 1) {
    const t = Math.PI * (a / 16);
    const x = Math.round(32 - Math.cos(t) * 18);
    const y = Math.round(44 - Math.sin(t) * 9);
    rect(image, x - 1, y - 1, 3, 3, a % 2 ? "#7a706a" : "#6a615c");
  }
  // 나무 선반(맨틀)
  rect(image, 2, 26, 60, 4, "#73502f"); hline(image, 2, 26, 60, "#a0703f"); hline(image, 2, 29, 60, "#3a2518");
  rect(image, 6, 30, 2, 2, "#3a2518"); rect(image, 56, 30, 2, 2, "#3a2518");
  // 맨틀 위 소품: 촛대, 항아리, 작은 액자
  rect(image, 10, 20, 2, 6, "#f0e6cc"); plot(image, 10, 19, "#f0952a"); plot(image, 11, 18, "#ffe08a");
  rect(image, 15, 21, 5, 5, "#8a5a3a"); hline(image, 15, 21, 5, "#b07a4a"); rect(image, 16, 20, 3, 1, "#c8b89a");
  rect(image, 26, 17, 12, 9, "#5f4029"); rect(image, 27, 18, 10, 7, "#d9a441"); rect(image, 28, 19, 8, 5, "#3f6a8a");
  plot(image, 30, 21, "#e8d8b8"); plot(image, 33, 22, "#e8d8b8"); hline(image, 28, 23, 8, "#4f8a3c");
  ellipse(image, 48, 23, 3, 3, "#6a6470"); hline(image, 45, 20, 7, "#9a94a0");
  rect(image, 53, 20, 2, 6, "#f0e6cc"); plot(image, 53, 19, "#f0952a"); plot(image, 54, 18, "#ffe08a");
  // 아래 받침돌(밝은 돌판)
  rect(image, 2, 59, 60, 5, "#6e6560"); hline(image, 2, 59, 60, "#8a807a"); hline(image, 2, 63, 60, STONE_WARM.mortar);
  outline(image, "#140e10");
  return image;
}

/** 벽난로 불 3프레임 시트 72×22 (프레임 24×22). 장작 위에서 불꽃 모양만 바뀐다. */
function drawFireFrames() {
  const image = canvas(72, 22);
  for (let frame = 0; frame < 3; frame += 1) {
    const ox = frame * 24;
    // 장작
    rect(image, ox + 3, 18, 18, 3, "#4a3020"); hline(image, ox + 3, 18, 18, "#6b4a30");
    rect(image, ox + 6, 16, 12, 2, "#3a2518");
    plot(image, ox + 3, 19, "#c8a070"); plot(image, ox + 20, 19, "#c8a070");
    const sway = [0, 1, -1][frame];
    const tall = [0, 2, 1][frame];
    ellipse(image, ox + 12 + sway * 0.5, 11 - tall * 0.5, 7, 7 + tall * 0.5, "#c9441a");
    ellipse(image, ox + 8 - sway, 13, 3, 4 + (frame % 2), "#d9541e");
    ellipse(image, ox + 16 + sway, 12, 3, 5 - (frame % 2), "#d9541e");
    ellipse(image, ox + 12 + sway, 12 - tall * 0.5, 4.5, 5.5, "#f0952a");
    ellipse(image, ox + 12, 14, 2.5, 3, "#ffe08a");
    plot(image, ox + 12 + sway, 2 + (frame === 1 ? 0 : 2), "#f0952a");
    plot(image, ox + 7 + frame * 4, 4 + frame, "#ffb050");
    // 불씨
    plot(image, ox + 5 + frame * 6, 17, "#ff7a2a"); plot(image, ox + 15 - frame * 3, 17, "#ffd070");
  }
  return image;
}

/** 술집 카운터 96×48 (3칸). 윗판·앞판·놋쇠 발판에 맥주 꼭지와 잔을 얹었다. */
function drawBarCounter() {
  const image = canvas(96, 48);
  // 앞판: 세로 판자
  rect(image, 2, 18, 92, 26, "#5f4029");
  for (let x = 2; x < 94; x += 6) { vline(image, x, 18, 26, "#3a2518"); vline(image, x + 1, 18, 26, "#73502f", 0.6); }
  for (let x = 4; x < 92; x += 1) if (hash(x, 9) < 0.1) vline(image, x, 22 + Math.floor(hash(x, 3) * 10), 3, "#4a3020", 0.7);
  hline(image, 2, 24, 92, "#4a3020"); hline(image, 2, 25, 92, "#86603b", 0.35);
  // 놋쇠 발판
  rect(image, 4, 39, 88, 2, "#b08a3a"); hline(image, 4, 39, 88, "#e0c070");
  for (const x of [8, 48, 88]) rect(image, x, 41, 2, 3, "#8a6a2a");
  rect(image, 2, 44, 92, 3, "#2c1c12");
  // 윗판
  rect(image, 0, 9, 96, 10, "#86603b");
  hline(image, 0, 9, 96, "#b4844e"); hline(image, 0, 10, 96, "#a0703f");
  hline(image, 0, 17, 96, "#5f4029"); hline(image, 0, 18, 96, "#2c1c12");
  for (let x = 0; x < 96; x += 1) if (hash(x, 13) < 0.12) plot(image, x, 12 + Math.floor(hash(x, 14) * 4), "#73502f");
  // 맥주 꼭지 3개(놋쇠 기둥 + 손잡이)
  for (const [x, hex] of [[12, "#c9574f"], [19, "#d9a441"], [26, "#3f6a8a"]]) {
    rect(image, x, 3, 2, 8, "#b08a3a"); vline(image, x, 3, 8, "#e0c070");
    rect(image, x - 1, 0, 4, 4, hex); hline(image, x - 1, 0, 4, "#f3e7d0", 0.5);
    plot(image, x + 2, 9, "#e0c070");
  }
  rect(image, 9, 11, 22, 2, "#4a4450"); hline(image, 9, 11, 22, "#7a7380"); // 물받이
  // 거품 맥주잔 둘
  for (const x of [44, 54]) {
    rect(image, x, 6, 6, 7, "#d9a441"); vline(image, x, 6, 7, "#f0c060"); vline(image, x + 5, 6, 7, "#a87a2a");
    rect(image, x - 1, 4, 8, 3, "#f6ead0"); plot(image, x + 1, 3, "#f6ead0"); plot(image, x + 4, 3, "#fffaf0");
    rect(image, x + 6, 8, 2, 3, "#a87a2a");
  }
  // 병과 접시
  rect(image, 68, 2, 4, 10, "#3f6a3a"); rect(image, 69, 0, 2, 2, "#2f4a2a"); vline(image, 68, 4, 7, "#5f8a4a");
  rect(image, 68, 6, 4, 3, "#e8d8b8");
  ellipse(image, 82, 12, 6, 2, "#d8cfc0"); ellipse(image, 82, 11, 3, 1.5, "#c8a070"); plot(image, 81, 10, "#e0c27a");
  // 행주
  rect(image, 88, 13, 5, 7, "#e8d8b8"); for (let y = 14; y < 20; y += 2) hline(image, 88, y, 5, "#c9574f", 0.8);
  outline(image);
  return image;
}

/** 벽 쪽 술통 선반 64×48: 눕힌 술통 두 개와 나무 받침, 꼭지. */
function drawKegRack() {
  const image = canvas(64, 48);
  rect(image, 2, 36, 60, 4, "#5f4029"); hline(image, 2, 36, 60, "#86603b");
  for (const x of [4, 30, 56]) rect(image, x, 40, 4, 7, "#4a3020");
  for (const cx of [17, 47]) {
    ellipse(image, cx, 23, 13, 13, "#6b4a30");
    ellipse(image, cx, 23, 11, 11, "#86603b");
    for (let r = 3; r < 11; r += 3) for (let a = 0; a < 40; a += 1) {
      const t = (a / 40) * Math.PI * 2;
      plot(image, Math.round(cx + Math.cos(t) * r), Math.round(23 + Math.sin(t) * r), "#73502f", 0.6);
    }
    for (let a = 0; a < 60; a += 1) {
      const t = (a / 60) * Math.PI * 2;
      plot(image, Math.round(cx + Math.cos(t) * 12), Math.round(23 + Math.sin(t) * 12), "#4a4450");
    }
    ellipse(image, cx - 3, 19, 4, 3, "#a0703f", 0.5);
    rect(image, cx - 1, 27, 3, 5, "#b08a3a"); hline(image, cx - 1, 27, 3, "#e0c070"); plot(image, cx, 32, "#8a6a2a");
  }
  // 분필로 쓴 표시
  hline(image, 12, 21, 8, "#f3e7d0", 0.7); hline(image, 42, 21, 8, "#f3e7d0", 0.7);
  outline(image);
  return image;
}

/** 둥근 나무 스툴 32×32 (위에서 비스듬히 본 모습). */
function drawStool(decorate = null) {
  const image = canvas(32, 32);
  for (const [x, y] of [[10, 18], [21, 18], [15, 20]]) rect(image, x, y, 2, 10, "#4a3020");
  hline(image, 11, 24, 11, "#3a2518");
  ellipse(image, 16, 16, 8, 4, "#5f4029");
  ellipse(image, 16, 15, 8, 3.5, "#86603b");
  ellipse(image, 15, 14.5, 4, 1.5, "#a0703f", 0.7);
  decorate?.(image);
  outline(image);
  return image;
}

/** 책장 32×48. 위쪽 벽에 붙여 세운다. 책등 색은 좌표 해시로만 정한다. */
function drawBookshelf() {
  const image = canvas(32, 48);
  rect(image, 2, 2, 28, 44, "#4a3020");
  rect(image, 2, 2, 28, 3, "#86603b"); hline(image, 2, 2, 28, "#a0703f");
  rect(image, 2, 2, 3, 44, "#73502f"); rect(image, 27, 2, 3, 44, "#5f4029");
  const spines = ["#7d2f2c", "#3f6a8a", "#5a7a3a", "#d9a441", "#6e2a3c", "#8a5a3a", "#4a4a6a", "#c8b89a"];
  for (const [shelfY, h] of [[6, 11], [19, 11], [32, 11]]) {
    rect(image, 5, shelfY + h, 22, 2, "#86603b"); hline(image, 5, shelfY + h, 22, "#a0703f");
    let x = 5;
    let i = 0;
    while (x < 26) {
      const w = 2 + Math.floor(hash(shelfY, i, 41) * 2);
      const bh = h - Math.floor(hash(shelfY, i, 43) * 3);
      const lean = hash(shelfY, i, 47) < 0.12;
      if (hash(shelfY, i, 49) < 0.1) { x += 2; i += 1; continue; }
      const hex = spines[Math.floor(hash(shelfY, i, 45) * spines.length)];
      rect(image, x, shelfY + h - bh, Math.min(w, 27 - x), bh, hex);
      hline(image, x, shelfY + h - bh + 2, Math.min(w, 27 - x), "#e0c070", 0.5);
      if (lean) plot(image, x + w, shelfY + h - bh, hex);
      x += w;
      i += 1;
    }
  }
  // 맨 아래 칸에 둥근 병
  ellipse(image, 22, 41, 3, 3, "#3f6a8a"); plot(image, 21, 40, "#9fd0e8");
  outline(image);
  return image;
}

/** 벽에 거는 의뢰 게시판 32×32: 코르크판에 압정으로 붙인 쪽지와 현상수배지. */
function drawNoticeBoard() {
  const image = canvas(32, 32);
  rect(image, 3, 3, 26, 22, "#5f4029"); rect(image, 5, 5, 22, 18, "#a07848");
  for (let y = 5; y < 23; y += 1) for (let x = 5; x < 27; x += 1) if (hash(x, y, 61) < 0.15) plot(image, x, y, "#8a6438");
  rect(image, 6, 6, 8, 9, "#e8d8b8"); hline(image, 7, 8, 6, "#8a7a6a"); hline(image, 7, 10, 5, "#8a7a6a"); hline(image, 7, 12, 6, "#8a7a6a");
  plot(image, 9, 6, "#c9574f");
  rect(image, 16, 6, 9, 11, "#f0e0b8"); rect(image, 18, 9, 5, 4, "#5fa04a"); plot(image, 19, 10, "#140e10"); plot(image, 21, 10, "#140e10");
  hline(image, 17, 7, 7, "#7d2f2c"); hline(image, 17, 14, 7, "#d9a441");
  plot(image, 20, 6, "#3f6a8a");
  rect(image, 8, 16, 7, 6, "#d8e0c0"); hline(image, 9, 18, 5, "#6a7a5a"); hline(image, 9, 20, 4, "#6a7a5a"); plot(image, 11, 16, "#d9a441");
  rect(image, 20, 18, 5, 4, "#e8d8b8"); plot(image, 22, 18, "#c9574f");
  rect(image, 3, 25, 2, 3, "#3a2518"); rect(image, 27, 25, 2, 3, "#3a2518");
  outline(image);
  return image;
}

/** 벽 장식: 둥근 방패와 엇갈린 검 32×32. */
function drawShieldSwords() {
  const image = canvas(32, 32);
  for (let i = 0; i < 22; i += 1) {
    plot(image, 5 + i, 5 + i, "#c8c4cc"); plot(image, 6 + i, 5 + i, "#8f8896");
    plot(image, 26 - i, 5 + i, "#c8c4cc"); plot(image, 25 - i, 5 + i, "#8f8896");
  }
  for (const [x, y] of [[4, 26], [26, 26]]) { rect(image, x - 1, y - 1, 4, 4, "#5f4029"); plot(image, x, y, "#d9a441"); }
  hline(image, 2, 23, 6, "#b08a3a"); hline(image, 24, 23, 6, "#b08a3a");
  ellipse(image, 16, 16, 9, 9, "#6e2a3c");
  ellipse(image, 16, 16, 7, 7, "#7d2f2c");
  for (let a = 0; a < 48; a += 1) {
    const t = (a / 48) * Math.PI * 2;
    plot(image, Math.round(16 + Math.cos(t) * 8.5), Math.round(16 + Math.sin(t) * 8.5), "#b08a3a");
  }
  rect(image, 15, 8, 2, 16, "#d9a441"); rect(image, 8, 15, 16, 2, "#d9a441");
  ellipse(image, 16, 16, 2.5, 2.5, "#e0c070");
  outline(image);
  return image;
}

/** 벽 장식: 나무 판에 단 사슴뿔(던전 사냥 기념품) 32×32. */
function drawAntlers() {
  const image = canvas(32, 32);
  ellipse(image, 16, 20, 6, 7, "#5f4029"); ellipse(image, 16, 19, 4.5, 5.5, "#86603b");
  ellipse(image, 16, 18, 3, 3.5, "#c8b89a"); plot(image, 15, 18, "#3a2518"); plot(image, 17, 18, "#3a2518");
  const tine = (points) => { for (const [x, y] of points) { plot(image, x, y, "#e8d8b8"); plot(image, x + 1, y, "#c8b89a"); } };
  tine([[13, 15], [12, 14], [11, 13], [10, 12], [9, 11], [8, 10], [7, 9], [7, 8], [6, 7], [6, 6], [10, 9], [10, 8], [11, 7], [8, 12], [7, 12], [6, 12]]);
  tine([[18, 15], [19, 14], [20, 13], [21, 12], [22, 11], [23, 10], [24, 9], [24, 8], [25, 7], [25, 6], [21, 9], [21, 8], [20, 7], [23, 12], [24, 12], [25, 12]]);
  outline(image);
  return image;
}

/** 장작 더미 32×32. 벽난로 옆 바닥에 둔다. */
function drawFirewood() {
  const image = canvas(32, 32);
  const logs = [[9, 24], [16, 24], [23, 24], [12.5, 19], [19.5, 19], [16, 14]];
  for (const [x, y] of logs) {
    ellipse(image, x, y, 4, 3.4, "#5f4029");
    ellipse(image, x, y, 2.8, 2.3, "#c8a070");
    ellipse(image, x, y, 1.4, 1.1, "#a07848");
    plot(image, Math.round(x), Math.round(y), "#73502f");
  }
  outline(image);
  return image;
}

/** 서서 보는 칠판 메뉴판 32×32. 분필 글씨 줄과 김 나는 그릇 그림. */
function drawChalkboard() {
  const image = canvas(32, 32);
  for (let i = 0; i < 8; i += 1) { plot(image, 7 - Math.floor(i / 3), 22 + i, "#5f4029"); plot(image, 24 + Math.floor(i / 3), 22 + i, "#5f4029"); }
  rect(image, 6, 4, 20, 20, "#73502f"); rect(image, 8, 6, 16, 16, "#2a3a32");
  for (let y = 6; y < 22; y += 1) for (let x = 8; x < 24; x += 1) if (hash(x, y, 71) < 0.08) plot(image, x, y, "#34463c");
  ellipse(image, 16, 11, 4, 2, "#f3e7d0", 0.85); hline(image, 12, 11, 9, "#2a3a32");
  plot(image, 14, 8, "#f3e7d0", 0.7); plot(image, 16, 7, "#f3e7d0", 0.7); plot(image, 18, 8, "#f3e7d0", 0.7);
  hline(image, 10, 15, 9, "#f3e7d0", 0.75); plot(image, 21, 15, "#d9a441");
  hline(image, 10, 18, 7, "#f3e7d0", 0.75); plot(image, 21, 18, "#d9a441");
  hline(image, 6, 4, 20, "#94653d");
  outline(image);
  return image;
}

/** 큰 화분(나무통에 심은 고사리) 32×32. 기존 화분과 실루엣을 다르게 한다. */
function drawFern() {
  const image = canvas(32, 32);
  rect(image, 9, 20, 14, 10, "#6b4a30");
  for (let x = 9; x < 23; x += 3) vline(image, x, 20, 10, "#553824");
  rect(image, 9, 22, 14, 1, "#4a4450"); rect(image, 9, 27, 14, 1, "#4a4450");
  hline(image, 8, 20, 16, "#86603b");
  const fronds = [[-1, -0.6], [1, -0.6], [-1, -1.2], [1, -1.2], [-0.4, -1.6], [0.4, -1.6], [-1.3, -0.1], [1.3, -0.1]];
  for (const [dx, dy] of fronds) {
    for (let t = 0; t < 10; t += 1) {
      const x = Math.round(16 + dx * t);
      const y = Math.round(19 + dy * t + (t * t) / 18);
      plot(image, x, y, "#3f7a36");
      if (t % 2 === 0) { plot(image, x, y - 1, "#5fa04a"); plot(image, x + Math.sign(dx || 1), y, "#4f8a3c"); }
    }
  }
  outline(image);
  return image;
}

/** 테이블 위 소품 시트 96×16 (16×16 6칸): 거품 잔, 빵 접시, 포도주병, 김 나는 그릇, 주사위, 꽃병. */
function drawTableItems() {
  const image = canvas(96, 16);
  // 0 거품 잔
  rect(image, 5, 6, 6, 8, "#d9a441"); vline(image, 5, 6, 8, "#f0c060"); vline(image, 10, 6, 8, "#a87a2a");
  rect(image, 4, 4, 8, 3, "#f6ead0"); plot(image, 6, 3, "#fffaf0"); rect(image, 11, 8, 2, 4, "#a87a2a");
  // 1 빵 접시
  ellipse(image, 24, 11, 7, 3, "#d8cfc0"); ellipse(image, 24, 10.5, 5, 2, "#bfb5a5");
  ellipse(image, 22, 9, 3, 2, "#c8873a"); ellipse(image, 26, 9.5, 2.5, 1.8, "#d9a050"); plot(image, 21, 8, "#e8c070");
  // 2 포도주병과 잔
  rect(image, 36, 4, 4, 10, "#5a1f2a"); rect(image, 37, 1, 2, 3, "#3a1218"); vline(image, 36, 5, 8, "#8a3a4a");
  rect(image, 36, 8, 4, 3, "#e8d8b8");
  rect(image, 42, 8, 3, 3, "#c9574f"); plot(image, 43, 11, "#bfb5a5"); hline(image, 42, 12, 3, "#bfb5a5");
  // 3 김 나는 수프 그릇
  ellipse(image, 56, 11, 6, 3, "#8a5a3a"); ellipse(image, 56, 10, 5, 1.6, "#d9893a"); plot(image, 55, 10, "#f0c060");
  plot(image, 54, 6, "#f3e7d0", 0.6); plot(image, 55, 5, "#f3e7d0", 0.5); plot(image, 57, 7, "#f3e7d0", 0.6); plot(image, 58, 5, "#f3e7d0", 0.45);
  // 4 주사위 두 개
  rect(image, 66, 8, 5, 5, "#f3e7d0"); plot(image, 67, 9, "#140e10"); plot(image, 69, 11, "#140e10");
  rect(image, 73, 9, 5, 5, "#e8d8b8"); plot(image, 74, 10, "#c9574f"); plot(image, 76, 12, "#c9574f"); plot(image, 75, 11, "#c9574f");
  // 5 꽃병
  rect(image, 86, 9, 4, 5, "#3f6a8a"); hline(image, 86, 9, 4, "#5f8fb0");
  plot(image, 87, 6, "#c9574f"); plot(image, 89, 5, "#d9a441"); plot(image, 86, 4, "#e8a0b0"); plot(image, 88, 7, "#4f8a3c"); plot(image, 87, 8, "#4f8a3c");
  outline(image, "#1a1012");
  return image;
}

/** 손님 반응 말풍선 시트 80×16 (16×16 5칸): 하트, 화남, 음표, 땀방울, 반짝(맛있다). */
function drawEmotes() {
  const image = canvas(80, 16);
  const icons = [
    (ox) => { ellipse(image, ox + 6, 6.5, 2.4, 2.4, "#e0505a"); ellipse(image, ox + 10, 6.5, 2.4, 2.4, "#e0505a");
      for (let y = 7; y < 12; y += 1) hline(image, ox + 4 + (y - 7), y, 9 - (y - 7) * 2, "#e0505a");
      plot(image, ox + 5, 5, "#ffb0b8"); plot(image, ox + 6, 5, "#ffb0b8"); },
    (ox) => { for (const [x, y] of [[5, 4], [6, 5], [10, 4], [9, 5], [5, 10], [6, 9], [10, 10], [9, 9]]) plot(image, ox + x, y, "#d8443a");
      for (const [x, y] of [[4, 4], [11, 4], [4, 10], [11, 10]]) plot(image, ox + x, y, "#d8443a");
      rect(image, ox + 7, 6, 2, 3, "#d8443a"); },
    (ox) => { rect(image, ox + 9, 3, 1, 8, "#3a2a5a"); rect(image, ox + 9, 3, 3, 1, "#3a2a5a"); rect(image, ox + 11, 3, 1, 3, "#3a2a5a");
      ellipse(image, ox + 7.5, 10.5, 2, 1.6, "#3a2a5a"); },
    (ox) => { for (let y = 3; y < 12; y += 1) { const w = y < 7 ? Math.floor((y - 3) / 1.5) : 3 - Math.floor(Math.max(0, y - 9)); hline(image, ox + 8 - w, y, w * 2 + 1, "#5fa8e0"); }
      plot(image, ox + 7, 7, "#d8f0ff"); },
    (ox) => { for (let i = -4; i <= 4; i += 1) { plot(image, ox + 8 + i, 7, "#e8b83a"); plot(image, ox + 8, 7 + i, "#e8b83a"); }
      for (let i = -2; i <= 2; i += 1) { plot(image, ox + 8 + i, 7 + i, "#f6d870"); plot(image, ox + 8 + i, 7 - i, "#f6d870"); }
      plot(image, ox + 8, 7, "#fffaf0"); },
  ];
  icons.forEach((draw, index) => {
    const ox = index * 16;
    ellipse(image, ox + 8, 7.5, 7, 6.5, "#f6ead0");
    hline(image, ox + 3, 12, 10, "#e2cfa8");
    plot(image, ox + 5, 14, "#f6ead0"); plot(image, ox + 6, 13, "#f6ead0"); plot(image, ox + 5, 13, "#f6ead0");
    draw(ox);
  });
  outline(image, "#2a1712");
  return image;
}

/** 식당 고양이 시트 96×16 (24×16 4칸): 0~1 웅크려 자며 숨쉬기, 2~3 앉아서 꼬리 흔들기. */
function drawCat() {
  const image = canvas(96, 16);
  const fur = "#d9893a"; const dark = "#a85a22"; const light = "#f0b870";
  for (let frame = 0; frame < 2; frame += 1) {
    const ox = frame * 24;
    const breathe = frame;
    // 몸통(숨 쉴 때 1px 부푼다)과 등 줄무늬
    ellipse(image, ox + 14, 11 - breathe * 0.5, 7.5, 3.6 + breathe * 0.5, fur);
    ellipse(image, ox + 14, 10, 5, 1.6, light, 0.55);
    for (const x of [12, 15, 18]) vline(image, ox + x, 8 - breathe, 2, dark);
    // 앞으로 감아 둔 꼬리
    for (let i = 0; i < 12; i += 1) plot(image, ox + 20 - i, 14 - (i > 9 ? 1 : 0), dark);
    for (let i = 0; i < 10; i += 1) plot(image, ox + 19 - i, 13, fur);
    // 머리: 몸통 왼쪽에 기대고, 귀 두 개와 감은 눈
    ellipse(image, ox + 6, 10.5, 3.6, 3.2, "#c47a30");
    ellipse(image, ox + 6, 10, 3.2, 2.8, fur);
    plot(image, ox + 3, 7, fur); plot(image, ox + 4, 7, fur); plot(image, ox + 3, 6, dark);
    plot(image, ox + 7, 7, fur); plot(image, ox + 8, 7, fur); plot(image, ox + 8, 6, dark);
    hline(image, ox + 4, 10, 2, "#3a2518"); plot(image, ox + 7, 10, "#3a2518");
    plot(image, ox + 5, 12, light);
    vline(image, ox + 10, 9, 4, "#a85a22", 0.7);
  }
  for (let frame = 0; frame < 2; frame += 1) {
    const ox = 48 + frame * 24;
    ellipse(image, ox + 11, 11, 4.5, 4.5, fur);
    ellipse(image, ox + 11, 5, 3.6, 3.2, fur);
    plot(image, ox + 8, 2, fur); plot(image, ox + 8, 1, fur); plot(image, ox + 14, 2, fur); plot(image, ox + 14, 1, fur);
    plot(image, ox + 10, 5, "#2a3a1a"); plot(image, ox + 12, 5, "#2a3a1a"); plot(image, ox + 11, 6, "#e88a8a");
    ellipse(image, ox + 11, 12, 2.5, 2.5, light);
    for (const x of [9, 13]) vline(image, ox + x, 8, 2, dark);
    hline(image, ox + 8, 15, 6, dark);
    const tail = frame === 0 ? [[16, 13], [17, 12], [18, 11], [18, 10], [19, 9]] : [[16, 14], [17, 14], [18, 13], [19, 12], [20, 12]];
    for (const [x, y] of tail) { plot(image, ox + x, y, fur); plot(image, ox + x, y + 1, dark); }
  }
  outline(image, "#1a1012");
  return image;
}

/** 둥근 러그 96×64 (타원, 3×2칸). 가운데 무늬 없이 동심원 띠만 둬서 길쭉한 러그와 다르게 보인다. */
function drawRoundRug(palette) {
  const image = canvas(96, 64);
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 96; x += 1) {
    const d = Math.hypot((x + 0.5 - 48) / 47.5, (y + 0.5 - 32) / 31.5);
    if (d > 1) continue;
    let hex = palette.field;
    if (d > 0.93) hex = palette.edge;
    else if (d > 0.82) hex = palette.band;
    else if (d > 0.78) hex = palette.bandDark;
    else if (d > 0.5 && d < 0.56) hex = palette.motif;
    else if (d < 0.2) hex = palette.motifDark;
    else if (hash(x, y, 83) < 0.07) hex = palette.fieldDark;
    plot(image, x, y, hex);
    if (d > 0.82 && d <= 0.93 && (x + y) % 4 === 0) plot(image, x, y, palette.edge, 0.6);
  }
  return image;
}

const RUG_GREEN = { edge: "#14201a", band: "#b98234", bandDark: "#8a5a22", field: "#2f5a3e", fieldDark: "#264c34", motif: "#c99a48", motifDark: "#3f7a4e" };
const RUG_BLUE = { edge: "#141a2b", band: "#c8b89a", bandDark: "#8a7a62", field: "#2f416a", fieldDark: "#273759", motif: "#d9a441", motifDark: "#5a3a6a" };
const RUG_PLUM = { edge: "#1f121c", band: "#d9a441", bandDark: "#9a6a22", field: "#5a2a4a", fieldDark: "#4a223e", motif: "#e0c070", motifDark: "#7d2f2c" };

/** 술통 위에 둥근 판을 얹은 서서 마시는 탁자 32×40: 주사위와 잔이 놓여 있다. 손님 테이블과 다르게 보인다. */
function drawBarrelTable() {
  const image = canvas(32, 40);
  ellipse(image, 16, 27, 9, 11, "#6b4a30");
  for (let x = 8; x <= 24; x += 3) vline(image, x, 18, 19, "#553824", 0.8);
  ellipse(image, 13, 25, 2.5, 7, "#86603b", 0.45);
  rect(image, 7, 21, 18, 2, "#4a4450"); hline(image, 7, 21, 18, "#7a7380");
  rect(image, 7, 32, 18, 2, "#4a4450"); hline(image, 7, 32, 18, "#7a7380");
  ellipse(image, 16, 14, 14, 5, "#4a3020");
  ellipse(image, 16, 13, 14, 4.5, "#86603b");
  ellipse(image, 15, 12, 9, 2.5, "#a0703f", 0.6);
  hline(image, 4, 13, 24, "#73502f", 0.5);
  // 주사위 둘과 거품 잔
  rect(image, 8, 9, 4, 4, "#f3e7d0"); plot(image, 9, 10, "#140e10"); plot(image, 10, 11, "#140e10");
  rect(image, 13, 11, 4, 4, "#e8d8b8"); plot(image, 14, 12, "#c9574f"); plot(image, 15, 13, "#c9574f");
  rect(image, 20, 6, 5, 6, "#d9a441"); vline(image, 20, 6, 6, "#f0c060"); rect(image, 19, 4, 7, 3, "#f6ead0"); rect(image, 25, 8, 2, 3, "#a87a2a");
  outline(image);
  return image;
}

// ---------------------------------------------------------------- 출력

// ---------------------------------------------------------------- 식당 성장(시설·장식)
// 길드 게시판에서 산 시설과 장식이 식당에 나타날 때 쓰는 그림. 2026-12-12 품질 2차.

const BRASS = { dark: "#6a4a1c", base: "#b98234", light: "#e0b45a", shine: "#fff1c0" };
const COPPER = { dark: "#5a2a18", base: "#a8522e", light: "#d9814a", shine: "#ffc690" };
const CUSHION = { dark: "#4a1f2c", base: "#8a3346", light: "#b85466", stitch: "#d9a441" };

/** 화로 온도계 16×24: 화로 옆에 꽂는 놋쇠 눈금판과 빨간 수은 막대. */
function drawStoveGauge() {
  const image = canvas(16, 24);
  // 받침대(화로에 꽂는 쇠막대)
  rect(image, 7, 13, 2, 10, "#4a4450"); vline(image, 7, 13, 10, "#7a7380");
  // 눈금판: 놋쇠 테 + 크림색 얼굴
  ellipse(image, 8, 7, 6.5, 6.5, BRASS.dark);
  ellipse(image, 8, 7, 5.6, 5.6, BRASS.base);
  ellipse(image, 7.6, 6.4, 4.4, 4.4, BRASS.light, 0.35);
  ellipse(image, 8, 7, 4.2, 4.2, "#f3e7d0");
  // 눈금: 왼쪽 파랑(차가움) → 오른쪽 빨강(뜨거움)
  for (const [x, y, hex] of [[5, 9, "#4a90d9"], [4, 7, "#4a90d9"], [5, 4, "#6fa66f"], [8, 3, "#d9a441"], [11, 4, "#d97732"], [12, 7, "#c9574f"], [11, 9, "#c9574f"]]) plot(image, x, y, hex);
  // 바늘: 딱 좋은 구간(금색~주황)을 가리킨다
  plot(image, 8, 7, "#2a1a14"); plot(image, 9, 6, "#2a1a14"); plot(image, 10, 5, "#c9574f");
  plot(image, 7, 6, "#fff", 0.5);
  // 수은 막대(눈금판 아래)
  rect(image, 12, 12, 3, 9, "#e8e0d0"); vline(image, 12, 12, 9, "#ffffff", 0.6);
  rect(image, 13, 15, 1, 6, "#c9574f");
  ellipse(image, 13.5, 21.5, 1.8, 1.8, "#c9574f");
  plot(image, 13, 21, "#ff8a7a");
  outline(image);
  return image;
}

/** 쿠션 의자 32×32: 기본 의자에 자주색 쿠션과 등받이 방석을 얹었다(같은 방향, 같은 발 위치). */
function drawCushionChair() {
  return drawChair((image) => {
  // 등받이 방석
  rect(image, 9, 7, 4, 9, CUSHION.base); vline(image, 9, 7, 9, CUSHION.light); vline(image, 12, 7, 9, CUSHION.dark);
  plot(image, 10, 11, CUSHION.stitch); plot(image, 11, 11, CUSHION.stitch, 0.6);
  // 좌판 쿠션: 볼록하게 두 줄
  rect(image, 10, 14, 14, 4, CUSHION.base);
  hline(image, 11, 13, 12, CUSHION.light); hline(image, 10, 14, 14, CUSHION.light);
  hline(image, 10, 17, 14, CUSHION.dark);
  for (const x of [13, 17, 21]) plot(image, x, 15, CUSHION.stitch);
  // 술 장식
  plot(image, 24, 16, CUSHION.stitch); plot(image, 24, 17, CUSHION.stitch, 0.6);
  });
}

/** 쿠션 걸상 32×32: 둥근 방석을 얹은 걸상. */
function drawCushionStool() {
  return drawStool((image) => {
  ellipse(image, 16, 12.5, 7, 3.2, CUSHION.dark);
  ellipse(image, 16, 11.8, 6.6, 2.8, CUSHION.base);
  ellipse(image, 14.8, 11, 3.2, 1.2, CUSHION.light);
  plot(image, 16, 12, CUSHION.stitch);
  });
}

/** 푹신한 긴의자 64×32: 등받이가 있는 나무 긴의자 위에 쿠션 세 개. 벽에 붙여 놓는다. */
function drawCushionBench() {
  const image = canvas(64, 32);
  // 등받이 판자(벽 쪽)
  rect(image, 4, 4, 56, 12, WOOD.dark);
  for (const x of [4, 18, 32, 46]) { rect(image, x, 4, 13, 12, x % 28 === 4 ? "#73502f" : "#6b4a2c"); hline(image, x, 4, 13, "#94653d"); vline(image, x + 12, 4, 12, WOOD.seam); }
  rect(image, 2, 3, 3, 26, "#5f4029"); rect(image, 59, 3, 3, 26, "#5f4029"); // 팔걸이 기둥
  vline(image, 2, 3, 26, "#86603b"); vline(image, 59, 3, 26, "#86603b");
  // 등 방석
  for (const x of [7, 25, 43]) {
    rect(image, x, 6, 14, 9, CUSHION.base);
    hline(image, x, 6, 14, CUSHION.light); hline(image, x, 14, 14, CUSHION.dark);
    vline(image, x, 7, 7, CUSHION.light, 0.6);
    plot(image, x + 7, 10, CUSHION.stitch);
  }
  // 좌판과 앉는 방석
  rect(image, 4, 17, 56, 5, "#73502f"); hline(image, 4, 17, 56, "#94653d"); hline(image, 4, 21, 56, WOOD.seam);
  rect(image, 5, 15, 54, 4, CUSHION.base); hline(image, 5, 15, 54, CUSHION.light); hline(image, 5, 18, 54, CUSHION.dark);
  for (let x = 8; x < 58; x += 6) plot(image, x, 16, CUSHION.stitch, 0.8);
  // 다리
  for (const x of [6, 30, 55]) { rect(image, x, 22, 3, 8, "#553824"); vline(image, x, 22, 8, "#6b4a2c"); }
  hline(image, 6, 27, 52, WOOD.seam, 0.7);
  outline(image);
  return image;
}

/** 구리 선반 32×32: 벽에 거는 선반 두 칸, 구리 냄비·국자·병. 시장 구매 한도가 늘어난 걸 보여 준다. */
function drawCopperShelf() {
  const image = canvas(32, 32);
  // 선반 판 두 장과 받침쇠
  for (const y of [13, 26]) {
    rect(image, 2, y, 28, 3, "#73502f"); hline(image, 2, y, 28, "#94653d"); hline(image, 2, y + 2, 28, WOOD.seam);
    for (const x of [4, 26]) { plot(image, x, y + 3, "#4a4450"); plot(image, x + 1, y + 4, "#4a4450"); }
  }
  // 위 칸: 구리 냄비 둘과 국자
  const pot = (cx, top, w, h) => {
    rect(image, cx - (w >> 1), top, w, h, COPPER.base);
    hline(image, cx - (w >> 1), top, w, COPPER.light);
    vline(image, cx - (w >> 1) + 1, top + 1, h - 2, COPPER.shine, 0.5);
    hline(image, cx - (w >> 1), top + h - 1, w, COPPER.dark);
    rect(image, cx - (w >> 1) - 1, top + 1, 1, 2, COPPER.dark); rect(image, cx + (w >> 1) + (w % 2), top + 1, 1, 2, COPPER.dark);
  };
  pot(8, 7, 9, 6);
  pot(19, 9, 7, 4);
  vline(image, 26, 3, 9, COPPER.dark); ellipse(image, 26, 11, 1.6, 1.2, COPPER.base); plot(image, 26, 2, COPPER.light);
  // 아래 칸: 큰 냄비, 양념 병 둘
  pot(10, 19, 12, 7);
  rect(image, 19, 20, 3, 6, "#4f7a6a"); hline(image, 19, 19, 3, "#c8b89a"); plot(image, 19, 22, "#8ab8a0");
  rect(image, 24, 21, 3, 5, "#7a4a6a"); hline(image, 24, 20, 3, "#c8b89a"); plot(image, 24, 23, "#b88aa8");
  outline(image);
  return image;
}

/** 창가 꽃화분 28×12: 창턱 아래에 거는 나무 화분 상자와 꽃. */
function drawFlowerBox() {
  const image = canvas(28, 12);
  // 꽃과 잎(상자 위로 솟는다)
  const leaves = [[4, 4], [8, 3], [13, 4], [18, 3], [23, 4]];
  for (const [x, y] of leaves) { ellipse(image, x, y + 2, 2.4, 1.6, "#3f7a36"); plot(image, x - 1, y + 1, "#5fa04a"); }
  const flowers = [[3, 2, "#d9a441"], [7, 1, "#c9574f"], [11, 2, "#e0c070"], [15, 1, "#b85466"], [19, 2, "#d9a441"], [24, 1, "#c9574f"]];
  for (const [x, y, hex] of flowers) {
    plot(image, x, y, hex); plot(image, x + 1, y, hex); plot(image, x, y + 1, hex); plot(image, x + 1, y + 1, hex);
    plot(image, x, y, "#fff1c0", 0.5);
  }
  // 상자
  rect(image, 1, 6, 26, 5, "#73502f"); hline(image, 1, 6, 26, "#94653d"); hline(image, 1, 10, 26, WOOD.seam);
  for (const x of [9, 18]) vline(image, x, 7, 3, WOOD.seam, 0.6);
  outline(image);
  return image;
}

/** 등불 기둥 16×40: 바닥에 세우는 쇠기둥 등. 불빛은 렌더러의 빛 웅덩이가 맡는다. */
function drawStandingLantern() {
  const image = canvas(16, 40);
  // 받침
  ellipse(image, 8, 37, 5.5, 2, "#3a363e"); ellipse(image, 8, 36.5, 4.5, 1.4, "#5a5560");
  // 기둥
  rect(image, 7, 13, 2, 23, "#3a363e"); vline(image, 7, 13, 23, "#6a6470");
  // 등 갓과 유리
  rect(image, 3, 4, 10, 2, "#2a262e"); hline(image, 4, 3, 8, "#4a4450"); plot(image, 8, 1, "#6a6470"); plot(image, 8, 2, "#4a4450");
  rect(image, 4, 6, 8, 7, "#f0b050");
  rect(image, 5, 7, 6, 5, "#ffe08a");
  ellipse(image, 8, 9.5, 1.4, 2, "#fff1c0");
  vline(image, 4, 6, 7, "#2a262e"); vline(image, 11, 6, 7, "#2a262e"); vline(image, 8, 6, 7, "#2a262e", 0.5);
  rect(image, 3, 13, 10, 2, "#2a262e"); hline(image, 3, 13, 10, "#4a4450");
  outline(image, "#140e10");
  return image;
}

/** 벽난로 안락의자 32×32 (오른쪽을 보는 옆모습): 높은 등받이, 팔걸이, 두툼한 방석. */
function drawArmchair() {
  const image = canvas(32, 32);
  // 등받이(왼쪽, 높다)
  rect(image, 5, 4, 7, 22, CUSHION.dark);
  rect(image, 6, 5, 5, 20, CUSHION.base);
  vline(image, 6, 5, 20, CUSHION.light);
  for (const y of [9, 14, 19]) plot(image, 8, y, CUSHION.stitch);
  ellipse(image, 8.5, 5, 3.5, 2, CUSHION.base); hline(image, 6, 3, 5, CUSHION.light);
  // 방석
  rect(image, 11, 16, 15, 6, CUSHION.base); hline(image, 11, 16, 15, CUSHION.light); hline(image, 11, 21, 15, CUSHION.dark);
  plot(image, 18, 18, CUSHION.stitch);
  // 팔걸이(앞쪽, 나무 끝)
  rect(image, 10, 13, 17, 4, CUSHION.dark); rect(image, 10, 13, 17, 3, CUSHION.base); hline(image, 10, 13, 17, CUSHION.light);
  rect(image, 25, 12, 3, 5, "#73502f"); hline(image, 25, 12, 3, "#94653d");
  // 치마 단과 다리
  rect(image, 6, 22, 21, 3, "#5f4029"); hline(image, 6, 22, 21, "#86603b");
  for (const x of [7, 24]) { rect(image, x, 25, 2, 5, "#4a3020"); plot(image, x, 29, "#2c1c12"); }
  outline(image);
  return image;
}

const RUG_GOLD = { edge: "#2b1e0c", band: "#6a2a3c", bandDark: "#4f1d2b", field: "#a87a2c", fieldDark: "#946a24", motif: "#f0d27a", motifDark: "#6a2a3c" };

const art = {
  wood: [0, 1, 2, 3].map(drawWoodFloor),
  stone: [0, 1].map(drawStoneFloor),
  wallFace: [0, 1].map(drawWallFace),
  wallCap: drawWallCap(0),
  rug: drawRug(),
  window: drawWindow(),
  torch: drawTorch(),
  banner: drawBanner(),
  shelf: drawShelf(),
  barrel: drawBarrel(),
  crate: drawCrate(),
  sack: drawSack(),
  plant: drawPlant(),
  chair: drawChair(),
  door: drawDoor(),
  doormat: drawDoormat(),
  sign: drawSign(),
  hangingPots: drawHangingPots(),
  candle: drawCandleTable(),
  glow: drawGlow(),
  orderBubble: drawOrderBubble(),
  vignette: drawVignette(),
  rugGreen: drawRug(RUG_GREEN),
  rugBlue: drawRug(RUG_BLUE),
  rugRound: drawRoundRug(RUG_PLUM),
  fireplace: drawFireplace(),
  fire: drawFireFrames(),
  barCounter: drawBarCounter(),
  kegRack: drawKegRack(),
  stool: drawStool(),
  bookshelf: drawBookshelf(),
  noticeBoard: drawNoticeBoard(),
  shieldSwords: drawShieldSwords(),
  antlers: drawAntlers(),
  firewood: drawFirewood(),
  chalkboard: drawChalkboard(),
  fern: drawFern(),
  tableItems: drawTableItems(),
  emotes: drawEmotes(),
  cat: drawCat(),
  barrelTable: drawBarrelTable(),
  stoveGauge: drawStoveGauge(),
  chairCushion: drawCushionChair(),
  stoolCushion: drawCushionStool(),
  benchCushion: drawCushionBench(),
  copperShelf: drawCopperShelf(),
  flowerBox: drawFlowerBox(),
  standingLantern: drawStandingLantern(),
  armchair: drawArmchair(),
  rugGold: drawRug(RUG_GOLD),
};

const outputs = {
  "floor-wood-a.png": art.wood[0],
  "floor-wood-b.png": art.wood[1],
  "floor-wood-c.png": art.wood[2],
  "floor-wood-d.png": art.wood[3],
  "floor-stone-a.png": art.stone[0],
  "floor-stone-b.png": art.stone[1],
  "wall-face-a.png": art.wallFace[0],
  "wall-face-b.png": art.wallFace[1],
  "wall-cap.png": art.wallCap,
  "rug.png": art.rug,
  "window.png": art.window,
  "torch.png": art.torch,
  "banner.png": art.banner,
  "shelf.png": art.shelf,
  "barrel.png": art.barrel,
  "crate.png": art.crate,
  "sack.png": art.sack,
  "plant.png": art.plant,
  "chair.png": art.chair,
  "door.png": art.door,
  "doormat.png": art.doormat,
  "sign-construction.png": art.sign,
  "hanging-pots.png": art.hangingPots,
  "candle.png": art.candle,
  "glow.png": art.glow,
  "order-bubble.png": art.orderBubble,
  "vignette.png": art.vignette,
  "rug-green.png": art.rugGreen,
  "rug-blue.png": art.rugBlue,
  "rug-round.png": art.rugRound,
  "fireplace.png": art.fireplace,
  "fire.png": art.fire,
  "bar-counter.png": art.barCounter,
  "keg-rack.png": art.kegRack,
  "stool.png": art.stool,
  "bookshelf.png": art.bookshelf,
  "notice-board.png": art.noticeBoard,
  "shield-swords.png": art.shieldSwords,
  "antlers.png": art.antlers,
  "firewood.png": art.firewood,
  "chalkboard.png": art.chalkboard,
  "fern.png": art.fern,
  "table-items.png": art.tableItems,
  "emotes.png": art.emotes,
  "cat.png": art.cat,
  "barrel-table.png": art.barrelTable,
  "stove-gauge.png": art.stoveGauge,
  "chair-cushion.png": art.chairCushion,
  "stool-cushion.png": art.stoolCushion,
  "bench-cushion.png": art.benchCushion,
  "copper-shelf.png": art.copperShelf,
  "flower-box.png": art.flowerBox,
  "standing-lantern.png": art.standingLantern,
  "armchair.png": art.armchair,
  "rug-gold.png": art.rugGold,
  "title-scene.png": await drawTitleScene(art),
};

await mkdir(outputDir, { recursive: true });
for (const [name, image] of Object.entries(outputs)) {
  await writeFile(resolve(outputDir, name), encodeCanonicalPng(image));
}
console.log(`Drew ${Object.keys(outputs).length} world art images into assets/art/world/.`);
