"use strict";

// Desktop shell for the Steam build. The game is a static ES-module page, and
// Chromium blocks module scripts and fetch() of data/*.json over file://, so the
// files are served from a private app:// origin instead. Saves live in that
// origin's localStorage, which Electron keeps in the user's profile folder.

const path = require("node:path");
const fs = require("node:fs");
const { app, BrowserWindow, Menu, protocol, net, shell } = require("electron");
const { pathToFileURL } = require("node:url");

const APP_SCHEME = "app";
const APP_HOST = "game";
const GAME_ROOT = path.resolve(__dirname, "..");
const START_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

// Only files inside the game folder are served; anything that resolves outside
// it (../ tricks, absolute paths) gets a 404 rather than a disk read.
function resolveGameFile(requestUrl) {
  const { pathname } = new URL(requestUrl);
  const relative = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
  const absolute = path.resolve(GAME_ROOT, relative);
  if (absolute !== GAME_ROOT && !absolute.startsWith(GAME_ROOT + path.sep)) return null;
  return absolute;
}

function registerGameProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveGameFile(request.url);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

function createWindow() {
  const [smokeWidth, smokeHeight] = (process.env.DUNGEON_RESTAURANT_SMOKE_SIZE ?? "").split("x").map(Number);
  const window = new BrowserWindow({
    width: smokeWidth || 1280,
    height: smokeHeight || 800,
    useContentSize: true,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: "#141018",
    show: false,
    title: "Dungeon Restaurant",
    autoHideMenuBar: true,
    // Windows takes its icon from the .exe; Linux window managers need it here.
    icon: path.join(__dirname, "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The game pauses its own clock; keep timers running when the window is
      // covered so audio and animations do not stutter on refocus.
      backgroundThrottling: false,
    },
  });

  window.once("ready-to-show", () => window.show());

  // Links that leave the game (credits, store pages) open in the real browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`${APP_SCHEME}://${APP_HOST}/`)) event.preventDefault();
  });

  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11" || (input.alt && input.key === "Enter")) {
      window.setFullScreen(!window.isFullScreen());
      event.preventDefault();
    }
  });

  if (process.env.DUNGEON_RESTAURANT_SMOKE === "1") {
    attachSmokeTest(window);
  }

  const smokeQuery = process.env.DUNGEON_RESTAURANT_SMOKE === "1"
    ? process.env.DUNGEON_RESTAURANT_SMOKE_QUERY ?? ""
    : "";
  window.loadURL(smokeQuery ? `${START_URL}?${smokeQuery}` : START_URL);
  return window;
}

// Headless check used by tools/desktop-smoke.mjs: wait for the title screen,
// print what the page logged, then quit with a status the script can read.
function attachSmokeTest(window) {
  const problems = [];
  window.webContents.on("console-message", (_event, level, message) => {
    if (level >= 3) problems.push(message);
  });
  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    problems.push(`load failed ${code} ${description} ${url}`);
  });
  window.webContents.once("did-finish-load", async () => {
    const deadline = Date.now() + Number(process.env.DUNGEON_RESTAURANT_SMOKE_WAIT_MS ?? 6000);
    // The store showcase marks the page when its scene is ready; stop waiting early then.
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const ready = await window.webContents.executeJavaScript("Boolean(document.body.dataset.storeShowcase)");
      if (ready) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        break;
      }
    }
    const state = await window.webContents.executeJavaScript(`({
      title: document.title,
      canvas: Boolean(document.querySelector("canvas")),
      bodyText: document.body.innerText.slice(0, 600),
      showcase: document.body.dataset.storeShowcase ?? null,
      probe: document.querySelector("[data-qa-result], .qa-probe, #qa-probe")?.textContent ?? null,
    })`);
    // Store screenshots: DUNGEON_RESTAURANT_CAPTURE names the PNG to write.
    if (process.env.DUNGEON_RESTAURANT_CAPTURE) {
      const image = await window.webContents.capturePage();
      fs.writeFileSync(process.env.DUNGEON_RESTAURANT_CAPTURE, image.toPNG());
    }
    process.stdout.write(`SMOKE ${JSON.stringify({ state, problems })}\n`);
    app.exit(problems.length === 0 && state.canvas ? 0 : 1);
  });
}

// Smoke runs and store captures use a throwaway profile so they never touch a
// player's saves or each other's.
if (process.env.DUNGEON_RESTAURANT_SMOKE === "1" && process.env.DUNGEON_RESTAURANT_USER_DATA) {
  app.setPath("userData", process.env.DUNGEON_RESTAURANT_USER_DATA);
}

// A game has no use for Chromium's background component updates.
app.commandLine.appendSwitch("disable-component-update");

Menu.setApplicationMenu(null);

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.whenReady().then(() => {
    registerGameProtocol();
    createWindow();
  });
  app.on("window-all-closed", () => app.quit());
}
