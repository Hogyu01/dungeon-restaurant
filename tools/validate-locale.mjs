#!/usr/bin/env node
// 영어 번역: 화면에 나가는 한국어 문장이 모두 영어 표에 있고, {0} 같은 자리 표시가 맞는지 확인한다.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { EN_STRINGS } from "../js/ui/locale-en.js";
import { formatTemplate, LOCALE_STORAGE_KEY, normalizeLocale, resolveLocale, setLocaleForTesting, t } from "../js/ui/i18n.js";
import { InMemoryStorage } from "../js/infrastructure/storage-adapter.js";

const ROOT = new URL("..", import.meta.url).pathname;
const HANGUL = /[가-힣]/;
// Files whose Korean string literals reach the player. Domain and core files keep developer-only messages.
const UI_FILES = [
  "js/app/bootstrap.js",
  "js/ui/prototype-hub-adapter.js",
  "js/ui/management-ui.js",
  "js/ui/panel-manager.js",
  "js/ui/onboarding.js",
  "js/ui/onboarding-hints.js",
  "js/ui/error-screen.js",
  "js/ui/key-bindings.js",
  "js/ui/credits-shell.js",
  "js/ui/route-map-overlay.js",
];
// The language label is meant to show both languages.
const BILINGUAL_VALUES = new Set(["언어 · Language"]);

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith(".js")) out.push(path);
  }
  return out;
}

function read(path) {
  return readFileSync(join(ROOT, path), "utf8");
}

function placeholders(text) {
  return [...text.matchAll(/\{(\d+)\}/g)].map((match) => match[1]).sort().join(",");
}

function collectKeys() {
  const keys = new Map();
  const add = (key, source) => { if (HANGUL.test(key) && !keys.has(key)) keys.set(key, source); };
  for (const file of walk(join(ROOT, "js"))) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g)) add(JSON.parse(match[1]), relative(ROOT, file));
  }
  const html = read("index.html");
  for (const match of html.matchAll(/>([^<>]*[가-힣][^<>]*)</g)) add(match[1].trim(), "index.html");
  for (const match of html.matchAll(/(?:aria-label|title|placeholder|data-empty)="([^"]*[가-힣][^"]*)"/g)) add(match[1], "index.html");
  const data = (name) => JSON.parse(read(`data/${name}.json`));
  for (const recipe of data("recipes").recipes) add(recipe.displayName, "data/recipes.json");
  for (const ingredient of data("ingredients").ingredients) {
    add(ingredient.displayName, "data/ingredients.json");
    add(ingredient.flavorProfile, "data/ingredients.json");
  }
  for (const guest of data("guests").guestArchetypes) add(guest.displayName, "data/guests.json");
  for (const facility of data("upgrades").facilities) add(facility.displayName, "data/upgrades.json");
  for (const [file, pattern] of [
    ["js/domain/run-upgrades.js", /(?:displayName|description|label): "([^"]+)"/g],
    ["js/domain/challenge.js", /rule: "([^"]+)"/g],
    ["js/domain/quality-grade.js", /label: "([^"]+)"/g],
    ["js/domain/roguelite.js", /(?:displayName|description|label|title): "([^"]+)"/g],
    ["js/domain/route-map.js", /(?:displayName|description): "([^"]+)"/g],
    ["js/domain/run-synergy.js", /label: "([^"]+)"/g],
    ["js/domain/tavern-decor.js", /(?:displayName|description): "([^"]+)"/g],
  ]) {
    for (const match of read(file).matchAll(pattern)) add(match[1], file);
  }
  return keys;
}

const keys = collectKeys();

await check("every-player-facing-korean-string-has-english", () => {
  const missing = [...keys].filter(([key]) => !(key in EN_STRINGS)).map(([key, source]) => `${source}: ${key}`);
  assert(missing.length === 0, `영어가 없는 문장 ${missing.length}개: ${missing.slice(0, process.env.LOCALE_SHOW_ALL ? 999 : 5).join(" | ")}`);
  return `${keys.size} strings`;
});

await check("english-table-has-no-unused-entries", () => {
  const unused = Object.keys(EN_STRINGS).filter((key) => !keys.has(key));
  assert(unused.length === 0, `쓰지 않는 항목: ${unused.slice(0, 5).join(" | ")}`);
});

await check("placeholders-match-and-english-has-no-korean", () => {
  const problems = [];
  for (const [key, value] of Object.entries(EN_STRINGS)) {
    if (placeholders(key) !== placeholders(value)) problems.push(`자리 표시 다름: ${key}`);
    if (!BILINGUAL_VALUES.has(key) && HANGUL.test(value)) problems.push(`영어에 한글: ${key}`);
    if (value.trim() === "") problems.push(`빈 번역: ${key}`);
  }
  assert(problems.length === 0, problems.slice(0, 5).join(" | "));
});

await check("ui-files-have-no-unwrapped-korean-literals", () => {
  const leaks = [];
  for (const file of UI_FILES) {
    const lines = read(file).split("\n");
    let inBlockComment = false;
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (inBlockComment) {
        if (trimmed.includes("*/")) inBlockComment = false;
        return;
      }
      if (trimmed.startsWith("/*")) {
        if (!trimmed.includes("*/")) inBlockComment = true;
        return;
      }
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
      if (/throw new|Error\(/.test(line)) return;
      const code = line
        .replace(/\/\/.*$/, "")
        .replace(/\bt\("(?:[^"\\]|\\.)*"/g, "t(KEY")
        .replace(/^\s*"[^"]*":/, "");
      for (const literal of code.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g)) {
        if (HANGUL.test(literal[0])) leaks.push(`${file}:${index + 1} ${literal[0].slice(0, 40)}`);
      }
    });
  }
  for (const match of read("css/style.css").matchAll(/content:\s*("[^"]*")/g)) {
    if (HANGUL.test(match[1])) leaks.push(`css/style.css ${match[1].slice(0, 40)}`);
  }
  assert(leaks.length === 0, `t()로 감싸지 않은 한국어 ${leaks.length}개: ${leaks.slice(0, 4).join(" | ")}`);
});

await check("lookup-formats-and-falls-back", () => {
  setLocaleForTesting("en");
  try {
    assert(t("슬롯 {0}", 2) === "Slot 2", `영어 슬롯 표시가 "${t("슬롯 {0}", 2)}"입니다.`);
    assert(t("{0} · {1}일차 · 현금 {2}G", "Slot 2", 5, 340) === "Slot 2 · Day 5 · Cash 340G", "자리 순서가 틀렸습니다.");
    assert(t("표에 없는 문장") === "표에 없는 문장", "표에 없는 문장은 한국어 그대로 나와야 합니다.");
    assert(t("recipe.unknown-id") === "recipe.unknown-id", "ID는 그대로 나와야 합니다.");
  } finally {
    setLocaleForTesting("ko");
  }
  assert(t("슬롯 {0}", 2) === "슬롯 2", "한국어 모드에서 자리 표시가 안 채워졌습니다.");
  assert(formatTemplate("{0}/{1}", [3]) === "3/{1}", "모자란 인자는 자리 표시를 그대로 둬야 합니다.");
});

await check("locale-resolution-order", () => {
  const storage = new InMemoryStorage();
  assert(resolveLocale({ storage, navigatorLanguage: "en-US" }) === "en", "영어 브라우저는 영어여야 합니다.");
  assert(resolveLocale({ storage, navigatorLanguage: "ko-KR" }) === "ko", "한국어 브라우저는 한국어여야 합니다.");
  assert(resolveLocale({ storage, navigatorLanguage: "ja-JP" }) === "en", "다른 언어 브라우저는 영어여야 합니다.");
  storage.setItem(LOCALE_STORAGE_KEY, "ko");
  assert(resolveLocale({ storage, navigatorLanguage: "en-US" }) === "ko", "저장한 선택이 브라우저 언어보다 먼저여야 합니다.");
  assert(resolveLocale({ storage, search: "?lang=en", navigatorLanguage: "ko-KR" }) === "en", "?lang=en이 가장 먼저여야 합니다.");
  assert(normalizeLocale("fr") === null, "지원하지 않는 언어를 받아들였습니다.");
});

const passed = results.filter(Boolean).length;
console.log(`Locale validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
