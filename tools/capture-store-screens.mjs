// Captures 1920x1080 store screenshots from the desktop shell into store/screenshots/.
// Usage: node tools/capture-store-screens.mjs   (Linux needs xvfb-run)
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const outDir = path.join(root, "store", "screenshots");
fs.mkdirSync(outDir, { recursive: true });

const shots = [
  // Showcase scenes signal when they are ready; waitMs is only the upper bound.
  { name: "01-title", query: "", waitMs: 5000 },
  // The showcase skips ahead through the day to fill the room, which would leave the clock near closing time
  // (night light); the service shot holds evening light instead.
  { name: "02-service", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening", waitMs: 150000 },
  // The hearth scene can take longer than 90s on slow software renderers; it reports ready early when it can.
  { name: "03-hearth", query: "newGame=1&qa=store-showcase&scene=hearth", waitMs: 200000 },
  { name: "04-guild-board", query: "newGame=1&qa=store-showcase&scene=board", waitMs: 20000 },
  { name: "05-incident", query: "newGame=1&qa=store-showcase&scene=incident", waitMs: 20000 },
  { name: "06-treasure", query: "newGame=1&qa=store-showcase&scene=treasure", waitMs: 20000 },
  { name: "07-result", query: "newGame=1&qa=store-showcase&scene=result", waitMs: 20000 },
  { name: "08-map", query: "newGame=1&qa=store-showcase&scene=map", waitMs: 20000 },
  // Content evidence (docs/roguelite-plan.md 13): new relics in a treasure pick and a new incident.
  // Mid-run HUD: relic bar with today's active relics and a held tooltip (day 7, hall-leaning build).
  // Map with the pointer held on a day-12 stop: the planned road and its summary.
  { name: "qa-map-plan", query: "newGame=1&qa=store-showcase&scene=map&hover=12", waitMs: 20000, qaOnly: true },
  // r13-ui: a pinned road (day 12) stays while the pointer is on a stop off that road.
  { name: "qa-map-pin", query: "newGame=1&qa=store-showcase&scene=map&pin=12", waitMs: 20000, qaOnly: true },
  { name: "qa-treasure-salty", query: "newGame=1&qa=store-showcase&scene=treasure&pick=relic.brine_barrel,relic.hall_crest,relic.guild_charter", waitMs: 20000, qaOnly: true },
  { name: "qa-run-hud", query: "newGame=1&qa=store-showcase&scene=run", waitMs: 30000, qaOnly: true },
  { name: "qa-treasure-r8", query: "newGame=1&qa=store-showcase&scene=treasure&pick=relic.ember_hearth,relic.hall_crest,relic.guild_charter", waitMs: 20000, qaOnly: true },
  // Reward reveal (r10): the chest drops and shakes, opens in a flash, the cards deal; the picked moment; elite spoils.
  { name: "qa-reward-chest", query: "newGame=1&qa=store-showcase&scene=treasure&revealAt=560", waitMs: 20000, qaOnly: true },
  { name: "qa-reward-open", query: "newGame=1&qa=store-showcase&scene=treasure&revealAt=880", waitMs: 20000, qaOnly: true },
  { name: "qa-reward-deal", query: "newGame=1&qa=store-showcase&scene=treasure&revealAt=1420", waitMs: 20000, qaOnly: true },
  { name: "qa-reward-picked", query: "newGame=1&qa=store-showcase&scene=treasure&chosen=0", waitMs: 20000, qaOnly: true },
  { name: "qa-reward-elite", query: "newGame=1&qa=store-showcase&scene=treasure&source=elite&pick=relic.guild_charter,relic.trophy_wall,relic.neighbor_pot", waitMs: 20000, qaOnly: true },
  { name: "qa-reward-daily", query: "newGame=1&qa=store-showcase&scene=treasure&pick=card.signboard,card.warm_tea,card.seasoned_pan&revealAt=520", waitMs: 20000, qaOnly: true },
  { name: "qa-incident-r8", query: "newGame=1&qa=store-showcase&scene=incident&pick=incident.cursed_cauldron", waitMs: 20000, qaOnly: true },
  // r12-content: a run with a season (the first run has none), its market-day deal, and an incident with a next-day follow-up.
  { name: "qa-season-board", query: "newGame=1&qa=store-showcase&scene=board&season=season.mushroom_bloom&marketDay=1", waitMs: 20000, qaOnly: true },
  { name: "qa-season-map", query: "newGame=1&qa=store-showcase&scene=map&season=season.onion_harvest", waitMs: 20000, qaOnly: true },
  { name: "qa-incident-follow", query: "newGame=1&qa=store-showcase&scene=incident&pick=incident.monster_raid", waitMs: 20000, qaOnly: true },
  { name: "qa-incident-r8-long", query: "newGame=1&qa=store-showcase&scene=incident&pick=incident.dragon_sighting", waitMs: 20000, qaOnly: true },
  // Onboarding evidence, not store art: only captured when CAPTURE_SHOTS names them.
  { name: "qa-hint-board", query: "newGame=1&qa=store-showcase&scene=title&hints=1", waitMs: 20000, qaOnly: true },
  { name: "qa-hint-hearth", query: "newGame=1&qa=store-showcase&scene=service&hints=1", waitMs: 90000, qaOnly: true },
  // Catch-up (neighbourly goodwill) and challenge sale rules, shown on the map and the board.
  { name: "qa-map-goodwill", query: "newGame=1&qa=store-showcase&scene=map&walkouts=3", waitMs: 20000, qaOnly: true },
  { name: "qa-board-goodwill", query: "newGame=1&qa=store-showcase&scene=board&walkouts=3&ruleLevel=2", waitMs: 20000, qaOnly: true },
  { name: "qa-board-last-day", query: "newGame=1&qa=store-showcase&scene=board&lastDay=1&ruleLevel=5", waitMs: 20000, qaOnly: true },
  { name: "qa-hint-map", query: "newGame=1&qa=store-showcase&scene=map&hints=1", waitMs: 20000, qaOnly: true },
  // Sale effect evidence: the serve scene plays a sale shortly after it reports ready, so the capture
  // lands while the popups and flying coins are on screen.
  { name: "qa-serve", query: "newGame=1&qa=store-showcase&scene=serve&juiceLead=350&juiceEvery=4000", waitMs: 90000, qaOnly: true },
  { name: "qa-serve-late", query: "newGame=1&qa=store-showcase&scene=serve&juiceLead=0&juiceEvery=4000", waitMs: 90000, qaOnly: true },
  { name: "qa-serve-after", query: "newGame=1&qa=store-showcase&scene=serve&juiceAfter=1400", waitMs: 90000, qaOnly: true },
  // Gather and cook chain evidence: ingredients dropping into the pot, the cook result, storage, buying and a
  // haul arriving. freezeFx holds the effect that many ms in so the capture shows it mid-way.
  { name: "qa-hearth-drop", query: "newGame=1&qa=store-showcase&scene=hearth&freezeFx=230", waitMs: 90000, qaOnly: true },
  { name: "qa-hearth-perfect", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=perfect&freezeFx=240", waitMs: 90000, qaOnly: true },
  { name: "qa-hearth-burnt", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=burnt&freezeFx=300", waitMs: 90000, qaOnly: true },
  { name: "qa-hearth-world", query: "newGame=1&qa=store-showcase&scene=hearth&world=1", waitMs: 90000, qaOnly: true },
  { name: "qa-hearth-world-perfect", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=perfect&world=1", waitMs: 90000, qaOnly: true },
  // Guest life evidence: one moment in the room held mid-motion (favourite served, happy exit, angry exit).
  { name: "qa-life-favorite", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=perfect&life=favorite&lifeTicks=22", waitMs: 120000, qaOnly: true },
  { name: "qa-life-leave", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=perfect&life=leave&lifeTicks=24", waitMs: 120000, qaOnly: true },
  { name: "qa-life-walk", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=perfect&life=walk&lifeTicks=8", waitMs: 120000, qaOnly: true },
  // r12: every seated guest held mid-bite (spoon to mouth, chewing).
  { name: "qa-guest-eat", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&habits=eat", waitMs: 150000, qaOnly: true },
  { name: "qa-life-angry", query: "newGame=1&qa=store-showcase&scene=hearth&cookResult=perfect&life=angry&lifeTicks=20", waitMs: 120000, qaOnly: true },
  // Order-failure evidence: the timeout presentation over a waiting guest, held early (cloud and X popping in,
  // red puff, plate shards) and late (fading out, where the old sheet showed a blurred grey frame).
  { name: "qa-order-failure", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&failFx=170", waitMs: 150000, qaOnly: true },
  { name: "qa-order-failure-late", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&failFx=440", waitMs: 150000, qaOnly: true },
  // Side log ledger row (layout QA at 1366x768 with CAPTURE_SIZE).
  { name: "qa-ledger", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&panel=ledger", waitMs: 90000, qaOnly: true },
  // Service flow button: fast-forwarding through a quiet gap, and ready to close once nothing is left to do.
  { name: "qa-flow-fast", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&flow=fast", waitMs: 120000, qaOnly: true },
  { name: "qa-flow-closed", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&flow=close&flowPress=1", waitMs: 200000, qaOnly: true },
  { name: "qa-flow-close", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&flow=close&panel=ledger", waitMs: 200000, qaOnly: true },
  // r11-craft: the day-close beat (sign flips to closed, coins into the ledger) and ingredients leaving storage for the pot.
  { name: "qa-flow-closing", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&flow=close&flowPress=1&closeBeat=1250", waitMs: 200000, qaOnly: true },
  { name: "qa-flow-closing-flip", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&flow=close&flowPress=1&closeBeat=640", waitMs: 200000, qaOnly: true },
  { name: "qa-hearth-hop", query: "newGame=1&qa=store-showcase&scene=hearth&world=1&hop=420", waitMs: 200000, qaOnly: true },
  { name: "qa-hearth-carry", query: "newGame=1&qa=store-showcase&scene=hearth&world=1&carry=0.62", waitMs: 200000, qaOnly: true },
  { name: "qa-storage", query: "newGame=1&qa=store-showcase&scene=storage", waitMs: 30000, qaOnly: true },
  { name: "qa-pass", query: "newGame=1&qa=store-showcase&scene=storage&station=counter", waitMs: 30000, qaOnly: true },
  { name: "qa-menu-confirm", query: "newGame=1&qa=store-showcase&scene=menu&freezeFx=300", waitMs: 30000, qaOnly: true },
  { name: "qa-menu-confirmed", query: "newGame=1&qa=store-showcase&scene=menu&freezeFx=900", waitMs: 30000, qaOnly: true },
  // r11: 14일차 아침 빚이 남은 채 메뉴를 확정했을 때 영업 시작 앞의 마지막 상환 안내.
  { name: "qa-menu-last-day", query: "newGame=1&qa=store-showcase&scene=menu&lastDay=1&freezeFx=900", waitMs: 30000, qaOnly: true },
  { name: "qa-serve-arc", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&juiceLead=0&juiceEvery=400&arcHold=6", waitMs: 150000, qaOnly: true },
  { name: "qa-buy", query: "newGame=1&qa=store-showcase&scene=buy&freezeFx=150", waitMs: 20000, qaOnly: true },
  { name: "qa-delivery", query: "newGame=1&qa=store-showcase&scene=delivery&freezeFx=260", waitMs: 20000, qaOnly: true },
  // Guest habits (QA only): a held lively room where every seated guest shows its habit at once
  // (critic's notebook, party toast, pocket watch, mug, looking at the fire), and the cook beside a regular.
  { name: "qa-guest-habits", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening&habits=show&cookAt=regular", waitMs: 150000, qaOnly: true },
  { name: "qa-guest-habits-upgraded", query: "newGame=1&qa=store-showcase&scene=upgraded&habits=show", waitMs: 150000, qaOnly: true },
  { name: "09-upgraded", query: "newGame=1&qa=store-showcase&scene=upgraded", waitMs: 150000 },
  { name: "10-upgrade-board", query: "newGame=1&qa=store-showcase&scene=upgrade-board", waitMs: 20000 },
  { name: "11-upgrade-reveal", query: "newGame=1&qa=store-showcase&scene=upgrade-reveal", waitMs: 20000 },
  // r12-growth: the same lively room early (day 1: nothing bought, cobwebs), mid and late in a run, and the
  // moment new things arrive (staggered pop, dust, name tags) together with renown tiers 1-2.
  { name: "qa-growth-early", query: "newGame=1&qa=store-showcase&scene=upgraded&growth=early&daylight=evening", waitMs: 150000, qaOnly: true },
  { name: "qa-growth-mid", query: "newGame=1&qa=store-showcase&scene=upgraded&growth=mid&daylight=evening", waitMs: 150000, qaOnly: true },
  { name: "qa-growth-late", query: "newGame=1&qa=store-showcase&scene=upgraded&growth=late&daylight=evening", waitMs: 150000, qaOnly: true },
  { name: "qa-growth-reveal", query: "newGame=1&qa=store-showcase&scene=upgrade-reveal&renown=2&revealTicks=118", waitMs: 150000, qaOnly: true },
  // Time-of-day lighting evidence: the room held at morning (planning), evening and night light.
  { name: "qa-light-morning", query: "newGame=1&qa=store-showcase&scene=title", waitMs: 20000, qaOnly: true },
  { name: "qa-light-evening", query: "newGame=1&qa=store-showcase&scene=service&daylight=evening", waitMs: 90000, qaOnly: true },
  { name: "qa-light-dusk", query: "newGame=1&qa=store-showcase&scene=service&daylight=dusk", waitMs: 90000, qaOnly: true },
  { name: "qa-light-night", query: "newGame=1&qa=store-showcase&scene=service&daylight=night", waitMs: 90000, qaOnly: true },
  { name: "qa-light-fireplace", query: "newGame=1&qa=store-showcase&scene=service&daylight=night&stand=fireplace", waitMs: 90000, qaOnly: true },
];
// CAPTURE_LOCALES=ko limits a run to one language.
const locales = (process.env.CAPTURE_LOCALES ?? "en,ko").split(",");
// CAPTURE_SHOTS=08-map captures only the named shots (comma-separated).
const onlyShots = process.env.CAPTURE_SHOTS ? new Set(process.env.CAPTURE_SHOTS.split(",")) : null;

for (const locale of locales) {
  for (const shot of shots) {
    if (onlyShots ? !onlyShots.has(shot.name) : shot.qaOnly) continue;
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
        // CAPTURE_SIZE=1366x768 checks a smaller window (writes the same file names; keep runs apart).
        DUNGEON_RESTAURANT_SMOKE_SIZE: process.env.CAPTURE_SIZE ?? "1920x1080",
        DUNGEON_RESTAURANT_CAPTURE: file,
        DUNGEON_RESTAURANT_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), "dr-capture-")),
      },
      encoding: "utf8",
      timeout: 260_000,
    });
    const ok = fs.existsSync(file);
    console.log(`${ok ? "saved" : "FAILED"} ${path.relative(root, file)}${ok ? "" : ` ${run.stderr?.slice(-400)}`}`);
  }
}
