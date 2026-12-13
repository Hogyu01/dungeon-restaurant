#!/usr/bin/env node
// Station panel placement (hearth, storage, pass): the panel must never cover the station and the cook.
// Checks the pure placement helpers with the room geometry seen at 1920x1080 and 1366x768.
import {
  chooseStationPanelRegion,
  placeStationPanel,
  stationPanelRegions,
} from "../js/ui/panel-manager.js";

const results = [];
function check(id, fn) {
  try {
    fn();
    results.push({ id, status: "PASS" });
  } catch (error) {
    results.push({ id, status: "FAIL", error: error instanceof Error ? error.message : String(error) });
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
function placedRect(place, naturalHeight) {
  return {
    left: place.left,
    top: place.top,
    right: place.left + place.width,
    bottom: place.top + Math.min(naturalHeight, place.maxHeight),
  };
}
function layout({ keep, stage, bounds, heightAt }) {
  const regions = stationPanelRegions({ keep, stage, bounds });
  const region = chooseStationPanelRegion(regions, heightAt);
  if (!region) return null;
  const place = placeStationPanel(region, keep);
  return { region, place, rect: placedRect(place, region.naturalHeight) };
}
function inside(rect, box) {
  return rect.left >= box.left && rect.top >= box.top && rect.right <= box.right && rect.bottom <= box.bottom;
}

// 1920x1080: room drawn at zoom 2, stations along the top wall.
const wide = { bounds: { left: 0, top: 0, right: 1920, bottom: 1080 }, stage: { left: 52, top: 168, right: 1432, bottom: 1040 } };
// 1366x768: smaller room; the operations panel sits to the right of it.
const small = { bounds: { left: 0, top: 0, right: 1366, bottom: 768 }, stage: { left: 42, top: 164, right: 1012, bottom: 734 } };

check("hearth-1080p-goes-below", () => {
  const keep = { left: 350, top: 200, right: 520, bottom: 420 };
  const result = layout({ ...wide, keep, heightAt: () => 520 });
  assert(result?.place.side === "below", `side ${result?.place.side}`);
  assert(!overlaps(result.rect, keep), "panel covers the hearth or the cook");
  assert(inside(result.rect, wide.stage), "panel leaves the room");
});

check("storage-1080p-goes-below", () => {
  const keep = { left: 700, top: 200, right: 860, bottom: 410 };
  const result = layout({ ...wide, keep, heightAt: () => 360 });
  assert(result?.place.side === "below", `side ${result?.place.side}`);
  assert(!overlaps(result.rect, keep), "panel covers the storage or the cook");
});

check("hearth-small-window-goes-beside", () => {
  const keep = { left: 220, top: 190, right: 330, bottom: 320 };
  // A tall panel: too tall for the strip under the stations, so it moves beside them.
  const result = layout({ ...small, keep, heightAt: (width) => (width > 900 ? 480 : 520) });
  assert(result?.place.side === "right", `side ${result?.place.side}`);
  assert(!overlaps(result.rect, keep), "panel covers the hearth or the cook");
  assert(inside(result.rect, small.bounds), "panel is cut off by the window");
  assert(result.region.shown >= 1, "panel needs scrolling although it fits beside the station");
});

// The operations panel (order tickets, today's ledger) sits right of the room and must stay readable
// while a station panel is open.
const operationsPanel = { left: small.stage.right + 30, top: 60, right: 1340, bottom: 760 };
for (const [id, keep, heightAt] of [
  ["hearth", { left: 220, top: 190, right: 330, bottom: 320 }, (width) => (width > 900 ? 480 : 520)],
  ["pass", { left: 40, top: 300, right: 200, bottom: 470 }, () => 230],
  ["storage", { left: 230, top: 180, right: 560, bottom: 320 }, () => 600],
]) {
  check(`${id}-small-window-keeps-order-list-clear`, () => {
    const result = layout({ ...small, keep, heightAt });
    assert(result !== null, "expected a region");
    assert(!overlaps(result.rect, operationsPanel), `panel covers the operations panel: ${JSON.stringify(result.rect)}`);
    assert(!overlaps(result.rect, keep), "panel covers the station");
    assert(inside(result.rect, small.stage), "panel leaves the room");
  });
}

check("station-on-the-right-goes-left", () => {
  const keep = { left: 1150, top: 300, right: 1440, bottom: 1000 };
  const result = layout({ ...wide, keep, heightAt: () => 500 });
  assert(result?.place.side === "left", `side ${result?.place.side}`);
  assert(!overlaps(result.rect, keep), "panel covers the station");
});

check("no-room-falls-back-to-centre", () => {
  const keep = { left: 60, top: 170, right: 1500, bottom: 1030 };
  const result = layout({ ...wide, keep, heightAt: () => 500 });
  assert(result === null, "expected the centred fallback when nothing is free");
});

check("too-tall-everywhere-scrolls-in-the-roomiest-region", () => {
  const keep = { left: 220, top: 190, right: 330, bottom: 320 };
  const result = layout({ ...small, keep, heightAt: () => 2000 });
  assert(result !== null, "expected a region");
  assert(result.place.maxHeight <= small.bounds.bottom, "max height leaves the window");
  assert(!overlaps(result.rect, keep), "panel covers the station");
});

const passed = results.filter((result) => result.status === "PASS").length;
const status = passed === results.length ? "PASS" : "FAIL";
console.log(`Station panel placement: ${status} (${passed}/${results.length})`);
for (const result of results) console.log(`${result.status}  ${result.id}${result.error ? ` — ${result.error}` : ""}`);
if (status !== "PASS") process.exitCode = 1;
