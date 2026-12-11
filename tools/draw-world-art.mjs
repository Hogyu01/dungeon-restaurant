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
const RUG = { edge: "#2b1214", band: "#b98234", bandDark: "#8a5a22", field: "#7d2f2c", fieldDark: "#6a2625", motif: "#c99a48", motifDark: "#9a3b32" };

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
function drawRug() {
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
function drawChair() {
  const image = canvas(32, 32);
  rect(image, 8, 6, 3, 20, "#5f4029"); vline(image, 8, 6, 20, "#86603b"); // 등받이 기둥
  rect(image, 8, 8, 3, 2, "#73502f"); rect(image, 8, 13, 3, 2, "#73502f");
  rect(image, 9, 17, 15, 4, "#73502f"); hline(image, 9, 17, 15, "#94653d"); hline(image, 9, 20, 15, "#3a2518"); // 좌판
  rect(image, 11, 21, 2, 8, "#553824"); rect(image, 21, 21, 2, 8, "#553824"); // 다리
  hline(image, 12, 25, 10, "#3a2518");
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

function downscaleHalf(source) {
  const out = canvas(source.width / 2, source.height / 2);
  for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) {
    // 왼쪽 위 픽셀 선택(최근접) — 픽셀 아트 경계를 흐리지 않는다
    const from = ((y * 2) * source.width + x * 2) * 4;
    out.pixels.set(source.pixels.subarray(from, from + 4), (y * out.width + x) * 4);
  }
  return out;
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

/** 타이틀 화면 배경 320×180: 같은 타일·소품으로 꾸민 식당 안 풍경 + 팀 캐릭터. */
async function drawTitleScene(art) {
  const image = canvas(320, 180);
  for (let ty = 0; ty < 6; ty += 1) for (let tx = 0; tx < 10; tx += 1) {
    if (ty === 0) blit(image, art.wallFace[tx % art.wallFace.length], tx * 32, 0);
    else blit(image, art.wood[Math.floor(hash(tx, ty, 88) * art.wood.length)], tx * 32, ty * 32);
  }
  blit(image, art.wallFace[0], 0, 0);
  // 벽 그림자
  for (let y = 32; y < 40; y += 1) hline(image, 0, y, 320, "#000000", 0.45 * (1 - (y - 32) / 8));
  // 러그 (9칸 분할로 크게)
  const rug = art.rug;
  const rx = 88; const ry = 92; const rw = 144; const rh = 64;
  for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) {
    const sx = x < 16 ? x : x >= rw - 16 ? 48 - (rw - x) : 16 + ((x - 16) % 16);
    const sy = y < 16 ? y : y >= rh - 16 ? 48 - (rh - y) : 16 + ((y - 16) % 16);
    const i = (sy * 48 + sx) * 4;
    const hex = `#${[rug.pixels[i], rug.pixels[i + 1], rug.pixels[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    plot(image, rx + x, ry + y, hex);
  }
  blit(image, art.window, 96, 0);
  blit(image, art.window, 192, 0);
  blit(image, art.banner, 144, 0);
  blit(image, art.torch, 64, 0);
  blit(image, art.torch, 224, 0);
  blit(image, art.shelf, 16, 0);
  blit(image, art.hangingPots, 272, 0);
  blit(image, art.barrel, 4, 128);
  blit(image, art.barrel, 22, 140);
  blit(image, art.crate, 284, 136);
  blit(image, art.sack, 266, 146);
  blit(image, art.plant, 292, 40);
  blit(image, art.plant, 2, 40);
  // 테이블과 의자, 손님
  const table = await loadGenerated("assets/generated/world/table.png");
  const guestA = cropFrame(await loadGenerated("assets/generated/characters/dwarf-courier.png"), 0, 2);
  const guestB = cropFrame(await loadGenerated("assets/generated/characters/slime-gourmand.png"), 0, 1);
  const player = cropFrame(await loadGenerated("assets/generated/characters/player.png"), 0, 0);
  blit(image, art.chair, 108, 98);
  blit(image, art.chair, 180, 98, { flipX: true });
  blit(image, downscaleHalf(guestA), 112, 88);
  blit(image, downscaleHalf(guestB), 176, 88);
  blit(image, downscaleHalf(table), 144, 100);
  blit(image, art.candle, 152, 94);
  blit(image, downscaleHalf(player), 228, 104);
  // 따뜻한 불빛
  glowSpot(image, 80, 8, 70, "#ff9a3c", 0.35);
  glowSpot(image, 240, 8, 70, "#ff9a3c", 0.35);
  glowSpot(image, 160, 98, 46, "#ffb050", 0.22);
  // 가장자리 어둡게
  for (let y = 0; y < 180; y += 1) for (let x = 0; x < 320; x += 1) {
    const d = Math.hypot((x - 160) / 160, (y - 90) / 90) / 1.3;
    const a = Math.max(0, (d - 0.4) / 0.6) ** 1.5 * 0.85;
    if (a > 0) plot(image, x, y, "#0b0810", a);
  }
  return image;
}

// ---------------------------------------------------------------- 출력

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
  "title-scene.png": await drawTitleScene(art),
};

await mkdir(outputDir, { recursive: true });
for (const [name, image] of Object.entries(outputs)) {
  await writeFile(resolve(outputDir, name), encodeCanonicalPng(image));
}
console.log(`Drew ${Object.keys(outputs).length} world art images into assets/art/world/.`);
