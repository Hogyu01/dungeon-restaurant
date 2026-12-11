// Starts the desktop shell headless (xvfb-run on Linux), waits for the title
// screen and fails if the page logged errors or drew no canvas.
// Usage: node tools/desktop-smoke.mjs [path-to-packaged-binary] [--qa]
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const cli = process.argv.slice(2);
const withProbe = cli.includes("--qa");
const target = cli.find((entry) => !entry.startsWith("--"));
const binary = target ? path.resolve(target) : require("electron");
const appArgs = target ? [] : [root];
const chromiumFlags = ["--no-sandbox", "--disable-gpu-sandbox", "--use-gl=swiftshader"];

const command = process.platform === "linux" && !process.env.DISPLAY ? "xvfb-run" : binary;
const commandArgs = command === "xvfb-run"
  ? ["-a", "-s", "-screen 0 1280x800x24", binary, ...appArgs, ...chromiumFlags]
  : [...appArgs, ...chromiumFlags];

const run = spawnSync(command, commandArgs, {
  env: {
    ...process.env,
    DUNGEON_RESTAURANT_SMOKE: "1",
    DUNGEON_RESTAURANT_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), "dr-smoke-")),
    ELECTRON_ENABLE_LOGGING: "0",
    // --qa runs the management UI probe in a fresh save and needs longer. The
    // probe finds buttons by their Korean labels, so it runs with lang=ko.
    ...(withProbe ? { DUNGEON_RESTAURANT_SMOKE_QUERY: "lang=ko&newGame=1&qa=management-ui", DUNGEON_RESTAURANT_SMOKE_WAIT_MS: "20000" } : {}),
  },
  encoding: "utf8",
  timeout: 90_000,
});
const line = (run.stdout ?? "").split("\n").find((entry) => entry.startsWith("SMOKE "));
if (!line) {
  console.error("desktop smoke: no result line", run.error ?? "", (run.stderr ?? "").slice(-2000));
  process.exit(1);
}
const result = JSON.parse(line.slice(6));
console.log(JSON.stringify(result, null, 2));
const probePassed = !withProbe || /PASS (\d+)\/\1/.test(`${result.state.probe ?? ""} ${result.state.bodyText}`);
if (!probePassed) console.error("desktop smoke: management UI probe did not pass");
process.exit(run.status === 0 && probePassed ? 0 : 1);
