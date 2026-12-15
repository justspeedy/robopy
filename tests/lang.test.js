import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LANGS, LANG_NAMES, FALLBACK, mergeLang, t } from "../src/i18n.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const leaves = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? leaves(v, `${p}${k}.`) : [[`${p}${k}`, v]]));
const en = read("lang/en.json");
const ids = readdirSync(new URL("../levels", import.meta.url)).filter((f) => f.endsWith(".json")).map((f) => read(`levels/${f}`));
const ph = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("every language file exists and is listed", () => {
  const files = readdirSync(new URL("../lang", import.meta.url)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
  assert.deepEqual([...LANGS].sort(), files);
  assert.equal(FALLBACK, "en");
  assert.deepEqual(Object.keys(LANG_NAMES).sort(), [...LANGS].sort());
});

for (const l of LANGS.filter((x) => x !== "en")) {
  test(`lang ${l}: same keys, placeholders and hint count as en`, () => {
    const d = read(`lang/${l}.json`);
    const dm = new Map(leaves(d));
    for (const [k, v] of leaves(en)) {
      assert.ok(dm.has(k), `${l}: missing ${k}`);
      if (Array.isArray(v)) {
        const x = dm.get(k);
        assert.ok(Array.isArray(x) && x.length === v.length, `${l}: ${k} length`);
        v.forEach((s, i) => assert.equal(ph(x[i]), ph(s), `${l}: ${k}[${i}] placeholders`));
      } else {
        assert.equal(typeof dm.get(k), "string", `${l}: ${k} must be a string`);
        assert.ok(dm.get(k).trim() !== "", `${l}: ${k} empty`);
        assert.equal(ph(dm.get(k)), ph(v), `${l}: ${k} placeholders`);
      }
    }
    assert.equal(dm.size, leaves(en).length, `${l}: extra keys`);
  });
  test(`lang ${l}: hints do not give away the solution`, () => {
    const d = read(`lang/${l}.json`);
    for (const lv of ids.filter((x) => x.solution && !x.sensors)) for (const h of d.levels[lv.id].hints) assert.ok(!h.includes(lv.solution), `${l} level ${lv.id}`);
  });
}

test("mergeLang falls back to en for missing keys, empty strings and wrong-length arrays", () => {
  const base = { a: "A", b: { c: "C", d: ["1", "2", "3"] } };
  assert.deepEqual(mergeLang(base, { a: "x", b: { d: ["1"] } }), { a: "x", b: { c: "C", d: ["1", "2", "3"] } });
  assert.deepEqual(mergeLang(base, { a: "" }), base);
  assert.deepEqual(mergeLang(base, null), base);
  assert.equal(t(mergeLang(base, {}), "b.c"), "C");
});
