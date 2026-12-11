// Captures 1920x1080 store screenshots from the desktop shell into store/screenshots/.
// Usage: node tools/capture-store-screens.mjs   (Linux needs xvfb-run)
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const outDir = path.join(root, "store", "screenshots");
fs.mkdirSync(outDir, { recursive: true });

const shots = [
  { name: "01-title", query: "", waitMs: 5000 },
  { name: "02-service", query: "newGame=1&qa=store-showcase&scene=service", waitMs: 22000 },
  { name: "03-hearth", query: "newGame=1&qa=store-showcase&scene=hearth", waitMs: 22000 },
  { name: "04-guild-board", query: "newGame=1&qa=store-showcase&scene=board", waitMs: 7000 },
];
const locales = ["en", "ko"];

for (const locale of locales) {
  for (const shot of shots) {
    const file = path.join(outDir, `${locale}-${shot.name}.png`);
    const query = [`lang=${locale}`, shot.query].filter(Boolean).join("&");
    const run = spawnSync("xvfb-run", [
      "-a", "-s", "-screen 0 1920x1200x24",
      electron, root, "--no-sandbox", "--use-gl=swiftshader", "--force-device-scale-factor=1",
    ], {
      env: {
        ...process.env,
        DUNGEON_RESTAURANT_SMOKE: "1",
        DUNGEON_RESTAURANT_SMOKE_QUERY: query,
        DUNGEON_RESTAURANT_SMOKE_WAIT_MS: String(shot.waitMs),
        DUNGEON_RESTAURANT_SMOKE_SIZE: "1920x1080",
        DUNGEON_RESTAURANT_CAPTURE: file,
      },
      encoding: "utf8",
      timeout: 120_000,
    });
    const ok = fs.existsSync(file);
    console.log(`${ok ? "saved" : "FAILED"} ${path.relative(root, file)}${ok ? "" : ` ${run.stderr?.slice(-400)}`}`);
  }
}
