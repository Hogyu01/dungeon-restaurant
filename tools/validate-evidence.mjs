#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), "utf8"));
const manifest = await readJson("assets/asset-manifest.json");
const visual = await readJson("reports/evidence/visual-review.json");
const audio = await readJson("reports/evidence/audio-review.json");
const failures = [];
if (visual.buildId !== manifest.buildId) failures.push("VISUAL_EVIDENCE_BUILD_STALE");
if (!Array.isArray(visual.criteria) || visual.criteria.length < 10) failures.push("VISUAL_EVIDENCE_CRITERIA_MISSING");
const evidenceById = new Map(visual.assets.map((entry) => [entry.assetId, entry]));
for (const asset of manifest.assets) {
  const evidence = evidenceById.get(asset.assetId);
  if (!evidence || evidence.outputHash !== asset.outputHash) failures.push(`${asset.assetId}:EVIDENCE_HASH_STALE`);
  if (visual.status === "NOT_RUN" && evidence?.outcome !== "NOT_RUN") failures.push(`${asset.assetId}:FABRICATED_REVIEW_OUTCOME`);
}
// 소리는 코드로 합성했지만 아직 사람이 들어 보지 않았다. 그 상태에서 PASS나 검토자를
// 적어 넣으면 거짓 증빙이므로 막는다.
if (audio.status === "DEFERRED") {
  if (audio.assets.length !== 0 || audio.reviewer !== null) failures.push("AUDIO_DEFERRED_TRUTH_INVALID");
} else if (audio.status === "PENDING_HUMAN_LISTENING") {
  const audioIndex = await readJson("assets/generated/audio/index.json");
  const audioEvidenceById = new Map(audio.assets.map((entry) => [entry.assetId, entry]));
  if (audio.reviewer !== null) failures.push("AUDIO_REVIEWER_WITHOUT_LISTENING");
  if (audio.assets.length !== audioIndex.assets.length) failures.push("AUDIO_EVIDENCE_COUNT_MISMATCH");
  for (const asset of audioIndex.assets) {
    const evidence = audioEvidenceById.get(asset.assetId);
    if (!evidence || evidence.outputHash !== asset.outputHash) failures.push(`${asset.assetId}:AUDIO_EVIDENCE_HASH_STALE`);
    if (evidence && evidence.outcome !== "NOT_RUN") failures.push(`${asset.assetId}:FABRICATED_LISTENING_OUTCOME`);
  }
} else if (audio.status === "PASS") {
  if (typeof audio.reviewer !== "string" || audio.reviewer.trim() === "") failures.push("AUDIO_PASS_WITHOUT_REVIEWER");
} else {
  failures.push(`AUDIO_STATUS_INVALID:${audio.status}`);
}
console.log(`Evidence truth: ${failures.length === 0 ? "PASS" : "FAIL"} (visual ${visual.status}, audio ${audio.status})`);
if (failures.length > 0) console.log(failures.join("\n"));
process.exit(failures.length === 0 ? 0 : 1);

