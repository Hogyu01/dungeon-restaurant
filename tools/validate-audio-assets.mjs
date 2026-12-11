#!/usr/bin/env node
// 합성한 효과음·배경음악을 자동으로 검사한다. 사람이 들어 보는 검토를 대신하지는 않는다.
// - 다시 합성했을 때 바이트가 같은지 (결정적 생성)
// - index.json의 해시·길이와 실제 파일이 맞는지
// - 16비트 모노 PCM, 소리가 찢어지지 않는 음량(peak < 0.95), 너무 작지 않은지
// - 효과음 앞뒤가 0 근처에서 시작·끝나 딸깍 소리가 나지 않는지
// - 배경음악은 끝과 처음이 이어질 때 튀지 않는지 (반복 이음매)
// - bootstrap.js가 불러오는 경로가 모두 존재하는지
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, renderAudioAssets } from "./asset-gen/synth-audio.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const index = JSON.parse(await readFile(resolve(root, "assets/generated/audio/index.json"), "utf8"));
const indexById = new Map(index.assets.map((asset) => [asset.assetId, asset]));
const rendered = renderAudioAssets();
const summary = [];

for (const asset of rendered) {
  const entry = indexById.get(asset.assetId);
  if (!entry) {
    failures.push(`${asset.assetId}:MISSING_FROM_INDEX`);
    continue;
  }
  const bytes = await readFile(resolve(root, entry.publicPath)).catch(() => null);
  if (!bytes) {
    failures.push(`${asset.assetId}:FILE_MISSING`);
    continue;
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== entry.outputHash) failures.push(`${asset.assetId}:INDEX_HASH_MISMATCH`);
  if (!Buffer.from(asset.bytes).equals(bytes)) failures.push(`${asset.assetId}:NOT_DETERMINISTIC_OR_STALE`);
  const decoded = decodeWav(new Uint8Array(bytes));
  if (!decoded.ok) {
    failures.push(`${asset.assetId}:${decoded.code}`);
    continue;
  }
  const { samples, sampleRate } = decoded;
  let peak = 0;
  let sumSquares = 0;
  let sum = 0;
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value));
    sumSquares += value * value;
    sum += value;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  const dcOffset = Math.abs(sum / samples.length);
  const durationMs = Math.round(samples.length / sampleRate * 1000);
  if (durationMs !== entry.durationMs) failures.push(`${asset.assetId}:DURATION_MISMATCH`);
  if (peak >= 0.95) failures.push(`${asset.assetId}:CLIPPING_RISK:${peak.toFixed(3)}`);
  if (rms < 0.02) failures.push(`${asset.assetId}:TOO_QUIET:${rms.toFixed(3)}`);
  if (dcOffset > 0.01) failures.push(`${asset.assetId}:DC_OFFSET:${dcOffset.toFixed(4)}`);
  if (entry.role === "SFX") {
    if (durationMs < 150 || durationMs > 2500) failures.push(`${asset.assetId}:SFX_LENGTH_OUT_OF_RANGE:${durationMs}`);
    if (Math.abs(samples[0]) > 0.01 || Math.abs(samples[samples.length - 1]) > 0.01) failures.push(`${asset.assetId}:EDGE_CLICK`);
  } else if (entry.role === "BGM_LOOP") {
    if (durationMs < 8000) failures.push(`${asset.assetId}:LOOP_TOO_SHORT`);
    // 반복될 때 마지막 샘플에서 첫 샘플로 넘어가는 폭이, 곡 안에서 이웃 샘플끼리 움직이는
    // 일반적인 폭보다 크면 딸깍 소리가 난다.
    let largestStep = 0;
    for (let i = 1; i < samples.length; i += 1) largestStep = Math.max(largestStep, Math.abs(samples[i] - samples[i - 1]));
    const seamStep = Math.abs(samples[0] - samples[samples.length - 1]);
    if (seamStep > largestStep * 0.5) failures.push(`${asset.assetId}:LOOP_SEAM_CLICK:${seamStep.toFixed(4)}`);
  }
  summary.push(`${asset.assetId} ${durationMs}ms peak ${peak.toFixed(2)} rms ${rms.toFixed(3)}`);
}

const bootstrap = await readFile(resolve(root, "js/app/bootstrap.js"), "utf8");
const referenced = [...bootstrap.matchAll(/"(assets\/generated\/audio\/[^"]+\.wav)"/g)].map((match) => match[1]);
if (referenced.length === 0) failures.push("BOOTSTRAP_AUDIO_PATHS_NOT_FOUND");
const indexedPaths = new Set(index.assets.map((asset) => asset.publicPath));
for (const path of referenced) if (!indexedPaths.has(path)) failures.push(`BOOTSTRAP_REFERENCES_MISSING_AUDIO:${path}`);

console.log(`Audio assets: ${failures.length === 0 ? "PASS" : "FAIL"} (${rendered.length} synthesized, ${referenced.length} referenced by bootstrap)`);
if (process.argv.includes("--verbose")) console.log(summary.join("\n"));
if (failures.length > 0) console.log(failures.join("\n"));
process.exit(failures.length === 0 ? 0 : 1);
