// Builds the desktop folders that go into a Steam depot:
//   dist/desktop/Dungeon Restaurant-win32-x64/
//   dist/desktop/Dungeon Restaurant-linux-x64/
// Usage: node tools/desktop-pack.mjs [--platform win32|linux|all]
// A plain folder is what Steam's ContentBuilder uploads, so no installer is made.
// Electron's packager sets the Windows .exe icon with rcedit, which needs wine on
// Linux. Without wine the icon and version info are written with resedit, a
// pure JavaScript PE editor, after packaging.
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as ResEdit from "resedit";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const platformArg = args[args.indexOf("--platform") + 1];
const platforms = !args.includes("--platform") || platformArg === "all"
  ? ["win32", "linux"]
  : [platformArg];

function hasWine() {
  try {
    execFileSync("wine", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Everything the player never needs: tooling, reports, docs, sources of
// generated art, and node_modules (the game loads PixiJS from js/libs).
const ignore = [
  /^\/node_modules($|\/)/,
  /^\/tools($|\/)/,
  /^\/reports($|\/)/,
  /^\/docs($|\/)/,
  /^\/dist($|\/)/,
  /^\/store($|\/)/,
  /^\/steam($|\/)/,
  /^\/prototype-3d($|\/)/,
  /^\/\.(git|github|kiro|claude)($|\/)/,
  /^\/\.tmp-/,
  /\.md$/,
  /^\/package-lock\.json$/,
];

const icon = path.join(root, "desktop", "icon");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function stampWindowsExecutable(exePath) {
  const executable = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(executable);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(`${icon}.ico`));
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    group?.id ?? 1,
    group?.lang ?? 1033,
    iconFile.icons.map((item) => item.data),
  );
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  const lang = { lang: 1033, codepage: 1200 };
  const numbers = version.split(".").map(Number);
  info.setFileVersion(...numbers, 0, 1033);
  info.setProductVersion(...numbers, 0, 1033);
  info.setStringValues(lang, {
    CompanyName: "Dungeon Restaurant team",
    FileDescription: "Dungeon Restaurant",
    ProductName: "Dungeon Restaurant",
    OriginalFilename: "DungeonRestaurant.exe",
    InternalName: "DungeonRestaurant",
    LegalCopyright: "Dungeon Restaurant team",
    FileVersion: version,
    ProductVersion: version,
  });
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(executable);
  fs.writeFileSync(exePath, Buffer.from(executable.generate()));
  console.log(`set icon and version info on ${path.basename(exePath)} with resedit`);
}
const results = [];
for (const platform of platforms) {
  const wantsIcon = platform !== "win32" || hasWine();
  const paths = await packager({
    dir: root,
    out: path.join(root, "dist", "desktop"),
    name: "Dungeon Restaurant",
    executableName: platform === "win32" ? "DungeonRestaurant" : "dungeon-restaurant",
    platform,
    arch: "x64",
    overwrite: true,
    prune: true,
    asar: true,
    ignore,
    icon: wantsIcon ? icon : undefined,
    appCopyright: "Dungeon Restaurant team",
    win32metadata: { CompanyName: "Dungeon Restaurant team", ProductName: "Dungeon Restaurant" },
  });
  results.push(...paths);
  if (platform === "win32" && !wantsIcon) {
    for (const output of paths) stampWindowsExecutable(path.join(output, "DungeonRestaurant.exe"));
  }
}
for (const output of results) console.log(`built ${path.relative(root, output)}`);
