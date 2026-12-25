export const LANGS = ["en", "de", "es", "fr", "it", "tr", "pl"];
export const FALLBACK = "en";
// Each language is listed under its own name (never translated), so people can always find theirs.
export const LANG_NAMES = { en: "English", de: "Deutsch", es: "Español", fr: "Français", it: "Italiano", tr: "Türkçe", pl: "Polski" };

// Deep merge: values of `over` win, anything missing falls back to `base` (so a missing key shows English, never a raw key).
export function mergeLang(base, over) {
  if (Array.isArray(base)) return Array.isArray(over) && over.length === base.length ? over : base;
  if (base && typeof base === "object") {
    const o = over && typeof over === "object" ? over : {};
    return Object.fromEntries(Object.keys(base).map((k) => [k, mergeLang(base[k], o[k])]));
  }
  return typeof over === "string" && over !== "" ? over : base;
}

export function t(dict, key, params = {}) {
  const text = key.split(".").reduce((o, k) => o?.[k], dict);
  if (typeof text !== "string") return key;
  return text.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? `{${k}}`);
}

export async function loadLang(lang) {
  const res = await fetch(`lang/${lang}.json`);
  if (!res.ok) throw new Error(`cannot load lang/${lang}.json`);
  return res.json();
}
