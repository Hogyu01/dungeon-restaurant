#!/usr/bin/env node
// 합성한 배경음악·효과음(OGG Vorbis)을 자동으로 검사한다. 사람이 들어 보는 검토를 대신하지는 않는다.
// 소리는 tools/audio-gen/build.py(numpy·scipy·ffmpeg)가 만들고, 그때 인코딩된 파일을 다시 디코딩해
// 잰 값(라우드니스, 트루피크, 반복 이음매, 2–5 kHz 비율, 앞뒤 끝)을 index.json에 적는다. 여기서는
// - index.json의 해시·크기와 실제 파일이 맞는지, OGG Vorbis인지
// - 적힌 측정값이 기준 안인지 (음악 -16 LUFS 근처, 피크 -1 dBFS 아래, 이음매, 귀 피로 대역)
// - js/infrastructure/audio-cues.js가 가리키는 경로·반복 길이가 index와 맞는지
// - ffmpeg가 있으면 파일을 직접 디코딩해 피크·길이·이음매를 다시 잰다
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const audioDir = resolve(root, "assets/generated/audio");
const failures = [];
const summary = [];
const index = JSON.parse(await readFile(resolve(audioDir, "index.json"), "utf8"));
const cues = await import(pathToFileURL(resolve(root, "js/infrastructure/audio-cues.js")).href);

if (index.schemaVersion !== 2) failures.push(`INDEX_SCHEMA_VERSION:${index.schemaVersion}`);
const assets = index.assets ?? [];
const byId = new Map(assets.map((asset) => [asset.assetId, asset]));
const TOTAL_BYTES_BUDGET = 8 * 1024 * 1024;

function limitFail(id, code, value, ok) {
  if (!ok) failures.push(`${id}:${code}:${value}`);
}

let totalBytes = 0;
for (const asset of assets) {
  const id = asset.assetId;
  const bytes = await readFile(resolve(root, asset.publicPath)).catch(() => null);
  if (!bytes) {
    failures.push(`${id}:FILE_MISSING`);
    continue;
  }
  totalBytes += bytes.length;
  if (createHash("sha256").update(bytes).digest("hex") !== asset.outputHash) failures.push(`${id}:INDEX_HASH_MISMATCH`);
  if (bytes.length !== asset.bytes) failures.push(`${id}:INDEX_SIZE_MISMATCH`);
  if (bytes.subarray(0, 4).toString("latin1") !== "OggS" || !bytes.subarray(0, 64).toString("latin1").includes("vorbis")) {
    failures.push(`${id}:NOT_OGG_VORBIS`);
  }
  if (asset.license !== "PROJECT_OWNED") failures.push(`${id}:LICENSE_NOT_RECORDED`);
  if (typeof asset.description !== "string" || asset.description.length === 0) failures.push(`${id}:DESCRIPTION_MISSING`);
  const m = asset.measured ?? {};
  limitFail(id, "TRUE_PEAK_TOO_HOT", m.truePeakDbfs, m.truePeakDbfs <= -1.0);
  limitFail(id, "DC_OFFSET", m.dcOffset, m.dcOffset < 0.01);
  if (asset.role === "BGM_LOOP" || asset.role === "STINGER") {
    limitFail(id, "LOUDNESS_OUT_OF_RANGE", m.integratedLufs, m.integratedLufs >= -17.5 && m.integratedLufs <= -14.5);
    limitFail(id, "HARSH_2_5KHZ", m.share2to5kHz, m.share2to5kHz <= 0.12);
    if (asset.channels !== 2) failures.push(`${id}:MUSIC_NOT_STEREO`);
  }
  if (asset.role === "BGM_LOOP") {
    limitFail(id, "LOOP_TOO_SHORT", asset.durationMs, asset.durationMs >= 30_000);
    limitFail(id, "LOOP_SEAM_CLICK", m.seamStepRatio, m.seamStepRatio <= 0.6);
    limitFail(id, "LOOP_DECODED_LENGTH", m.decodedFrames, m.decodedFrames === asset.frames);
    const expectedEnd = asset.frames / asset.sampleRate;
    limitFail(id, "LOOP_END_MISMATCH", asset.loopEndSec, Math.abs(asset.loopEndSec - expectedEnd) < 1e-5);
    const runtimeEnd = cues.MUSIC_LOOP_END_SEC[id];
    limitFail(id, "RUNTIME_LOOP_END_MISMATCH", runtimeEnd, Math.abs(runtimeEnd - asset.loopEndSec) < 1e-5);
  } else if (asset.role === "STINGER") {
    limitFail(id, "STINGER_LENGTH", asset.durationMs, asset.durationMs >= 3000 && asset.durationMs <= 15_000);
    limitFail(id, "EDGE_CLICK", `${m.edgeStart}/${m.edgeEnd}`, m.edgeStart < 0.02 && m.edgeEnd < 0.02);
  } else if (asset.role === "SFX") {
    limitFail(id, "SFX_LENGTH_OUT_OF_RANGE", asset.durationMs, asset.durationMs >= 40 && asset.durationMs <= 2500);
    limitFail(id, "EDGE_CLICK", `${m.edgeStart}/${m.edgeEnd}`, m.edgeStart < 0.02 && m.edgeEnd < 0.02);
    limitFail(id, "HARSH_2_5KHZ", m.share2to5kHz, m.share2to5kHz <= 0.7);
  } else {
    failures.push(`${id}:UNKNOWN_ROLE:${asset.role}`);
  }
  summary.push(`${id.padEnd(22)} ${String(asset.durationMs).padStart(6)}ms ${String(Math.round(bytes.length / 1024)).padStart(5)}KB ` +
    `${m.integratedLufs} LUFS, peak ${m.truePeakDbfs} dBTP, 2-5k ${m.share2to5kHz}`);
}
limitFail("audio", "TOTAL_SIZE_OVER_BUDGET", totalBytes, totalBytes <= TOTAL_BYTES_BUDGET);

// 런타임 경로 ↔ index
const runtimePaths = cues.AUDIO_ASSET_PATHS;
for (const [id, path] of Object.entries(runtimePaths)) {
  const asset = byId.get(id);
  if (!asset) failures.push(`RUNTIME_REFERENCES_MISSING_AUDIO:${id}`);
  else if (asset.publicPath !== path) failures.push(`RUNTIME_PATH_MISMATCH:${id}`);
}
for (const asset of assets) if (!runtimePaths[asset.assetId]) failures.push(`INDEXED_AUDIO_UNUSED:${asset.assetId}`);
for (const cueId of Object.values(cues.AUDIO_CUE)) if (!runtimePaths[cueId]) failures.push(`CUE_WITHOUT_FILE:${cueId}`);
for (const trackId of [...Object.values(cues.MUSIC_TRACK), ...Object.values(cues.STINGER)]) {
  if (!runtimePaths[trackId]) failures.push(`TRACK_WITHOUT_FILE:${trackId}`);
}
const bootstrap = await readFile(resolve(root, "js/app/bootstrap.js"), "utf8");
if (!bootstrap.includes("AUDIO_ASSET_PATHS")) failures.push("BOOTSTRAP_DOES_NOT_LOAD_AUDIO_ASSET_PATHS");
if (/assets\/generated\/audio\/[^"']+\.wav/.test(bootstrap)) failures.push("BOOTSTRAP_REFERENCES_STALE_WAV");
const onDisk = (await readdir(audioDir)).filter((name) => name !== "index.json");
const indexedNames = new Set(assets.map((asset) => asset.publicPath.split("/").pop()));
for (const name of onDisk) if (!indexedNames.has(name)) failures.push(`STRAY_AUDIO_FILE:${name}`);

// ffmpeg가 있으면 실제 디코딩으로 다시 잰다.
let remeasured = "skipped (ffmpeg not found)";
if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0) {
  let checked = 0;
  for (const asset of assets) {
    const out = spawnSync("ffmpeg", ["-v", "error", "-i", resolve(root, asset.publicPath), "-f", "f32le",
      "-ac", String(asset.channels), "-"], { maxBuffer: 256 * 1024 * 1024 });
    if (out.status !== 0) {
      failures.push(`${asset.assetId}:DECODE_FAILED`);
      continue;
    }
    const buf = out.stdout;
    const samples = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const ch = asset.channels;
    const frames = samples.length / ch;
    let peak = 0;
    let largestStep = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    if (peak > 10 ** (-1 / 20)) failures.push(`${asset.assetId}:DECODED_PEAK_TOO_HOT:${peak.toFixed(3)}`);
    if (asset.role === "BGM_LOOP") {
      if (frames !== asset.frames) failures.push(`${asset.assetId}:DECODED_FRAMES:${frames}`);
      const steps = [];
      for (let c = 0; c < ch; c += 1) {
        for (let i = 1; i < frames; i += 7) {
          steps.push(Math.abs(samples[i * ch + c] - samples[(i - 1) * ch + c]));
        }
        largestStep = Math.max(largestStep, Math.abs(samples[c] - samples[(frames - 1) * ch + c]));
      }
      steps.sort((a, b) => a - b);
      const p999 = steps[Math.floor(steps.length * 0.999)];
      if (largestStep > p999 * 0.6) failures.push(`${asset.assetId}:DECODED_LOOP_SEAM_CLICK:${(largestStep / p999).toFixed(3)}`);
    } else if (Math.abs(frames - asset.frames) > 2048) {
      failures.push(`${asset.assetId}:DECODED_LENGTH:${frames}`);
    }
    checked += 1;
  }
  remeasured = `${checked} files decoded with ffmpeg`;
}

console.log(`Audio assets: ${failures.length === 0 ? "PASS" : "FAIL"} (${assets.length} files, ` +
  `${(totalBytes / 1024 / 1024).toFixed(2)} MB, ${remeasured})`);
if (process.argv.includes("--verbose")) console.log(summary.join("\n"));
if (failures.length > 0) console.log(failures.join("\n"));
process.exit(failures.length === 0 ? 0 : 1);
