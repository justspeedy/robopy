export const LANGS = ["de", "en", "es"];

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
