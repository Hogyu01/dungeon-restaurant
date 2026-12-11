/**
 * Player-facing text lookup. The Korean source text is the key, so code stays
 * readable and a missing English entry falls back to Korean instead of a blank.
 * Placeholders are positional ({0}, {1}) because English word order differs.
 *
 * The locale is read once at module load and changing it reloads the page, so
 * module-level tables wrapped in t() stay correct without re-rendering.
 * Domain state and saves keep Korean text; only display goes through t().
 */
import { EN_STRINGS } from "./locale-en.js";

export const LOCALE_STORAGE_KEY = "dungeonRestaurant.settings.locale.v1";
export const SUPPORTED_LOCALES = Object.freeze(["ko", "en"]);
export const LOCALE_LABELS = Object.freeze({ ko: "한국어", en: "English" });

export function normalizeLocale(value) {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  if (lower.startsWith("ko")) return "ko";
  if (lower.startsWith("en")) return "en";
  return null;
}

/** Stored choice first, then a ?lang= override, then the browser language. Non-Korean browsers get English. */
export function resolveLocale({ storage = null, search = "", navigatorLanguage = "" } = {}) {
  const fromQuery = normalizeLocale(new URLSearchParams(search).get("lang"));
  if (fromQuery) return fromQuery;
  let stored = null;
  try { stored = normalizeLocale(storage?.getItem?.(LOCALE_STORAGE_KEY)); } catch { stored = null; }
  if (stored) return stored;
  if (!navigatorLanguage) return "ko";
  return normalizeLocale(navigatorLanguage) ?? "en";
}

export function writeLocale(storage, locale) {
  const normalized = normalizeLocale(locale) ?? "ko";
  try { storage?.setItem?.(LOCALE_STORAGE_KEY, normalized); return true; } catch { return false; }
}

function detectInitialLocale() {
  if (typeof globalThis.window === "undefined") return "ko";
  let storage = null;
  try { storage = globalThis.window.localStorage; } catch { storage = null; }
  const search = globalThis.window.location?.search ?? "";
  const locale = resolveLocale({ storage, search, navigatorLanguage: globalThis.navigator?.language ?? "" });
  // A ?lang= link should stick, so the next plain visit stays in that language.
  if (normalizeLocale(new URLSearchParams(search).get("lang"))) writeLocale(storage, locale);
  return locale;
}

let activeLocale = detectInitialLocale();

export function currentLocale() {
  return activeLocale;
}

/** Tests only: the browser changes locale by reloading. */
export function setLocaleForTesting(locale) {
  activeLocale = normalizeLocale(locale) ?? "ko";
}

export function formatTemplate(template, args) {
  if (args.length === 0) return template;
  return template.replace(/\{(\d+)\}/g, (match, index) => (Number(index) < args.length ? String(args[Number(index)]) : match));
}

export function t(key, ...args) {
  const template = activeLocale === "en" ? (EN_STRINGS[key] ?? key) : key;
  return formatTemplate(template, args);
}

/** Static markup in index.html is Korean; swap matching text nodes and labels once at boot. */
export function translateDocument(root) {
  if (!root?.body) return 0;
  root.documentElement.lang = activeLocale;
  if (activeLocale === "ko") return 0;
  let count = 0;
  const walker = root.createTreeWalker(root.body, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
  for (const node of nodes) {
    const text = node.nodeValue;
    const trimmed = text.trim();
    if (!trimmed || !(trimmed in EN_STRINGS)) continue;
    node.nodeValue = text.replace(trimmed, EN_STRINGS[trimmed]);
    count += 1;
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder], [data-empty]")) {
    for (const attribute of ["aria-label", "title", "placeholder", "data-empty"]) {
      const value = element.getAttribute(attribute);
      if (value && value in EN_STRINGS) {
        element.setAttribute(attribute, EN_STRINGS[value]);
        count += 1;
      }
    }
  }
  if (root.title in EN_STRINGS) root.title = EN_STRINGS[root.title];
  return count;
}
