import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMMANDS, insertCommand, levelCommands } from "../src/commands.js";
import { friendlyError } from "../src/errors.js";
import { LANGS } from "../src/i18n.js";
import { parseText } from "../src/richtext.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const ids = read("levels/index.json");
const levels = ids.map((id) => read(`levels/${id}.json`));
const langs = Object.fromEntries(LANGS.map((l) => [l, read(`lang/${l}.json`)]));

test("every command in a level is known and explained in every language", () => {
  for (const lv of levels) for (const id of levelCommands(lv)) assert.ok(COMMANDS[id], `level ${lv.id}: ${id}`);
  for (const l of LANGS) assert.deepEqual(Object.keys(langs[l].commands).sort(), Object.keys(COMMANDS).sort(), l);
});

test("focus lists exactly the commands that appear for the first time", () => {
  const seen = new Set();
  for (const lv of levels) {
    const all = levelCommands(lv);
    assert.deepEqual(lv.focus ?? [], all.filter((id) => !seen.has(id)), `level ${lv.id}`);
    all.forEach((id) => seen.add(id));
  }
});

test("the command panel covers everything the reference solution uses", () => {
  const uses = {
    move: /\bmove\(/, turn_left: /\bturn_left\(/, wall_ahead: /\bwall_ahead\(/, at_goal: /\bat_goal\(/, items_left: /\bitems_left\(/,
    for: /\bfor\b.*\brange\((?!\d+, )/, for_range: /\brange\(\d+, /, list: /\bin \[/, index: /\w\[\w+\]/, len: /\blen\(/, append: /\.append\(/,
    def: /\bdef\b/, while: /\bwhile\b/, not: /\bnot\b/, if: /\bif\b/, compare: /[<>]|==/, math: /\w \* \w/, count: /\b(\w+) = \1 \+/, var: /^\w+ = \d/m,
  };
  assert.deepEqual(Object.keys(uses).sort(), Object.keys(COMMANDS).sort());
  for (const lv of levels) {
    // a helper that is defined but never called does not count
    const code = lv.solution.replace(/^def (\w+)\(\):\n(?: +.*\n)+/gm, (m, name) => (lv.solution.split(`${name}()`).length > 2 ? m : ""));
    for (const [id, re] of Object.entries(uses)) if (re.test(code)) assert.ok(levelCommands(lv).includes(id), `level ${lv.id} needs ${id}`);
  }
});

test("texts mark the same code in every language", () => {
  const code = (s) => parseText(s).filter((p) => p.code).map((p) => p.text.replace(/\bliste\b/, "list")).sort();
  for (const l of LANGS) for (const id of ids) {
    const [a, b] = [langs.en.levels[id], langs[l].levels[id]];
    for (const s of [b.goal, ...b.hints]) assert.equal(s.split("`").length % 2, 1, `${l} ${id}: unclosed backtick`);
    assert.deepEqual(code(b.goal), code(a.goal), `${l} ${id} goal`);
    for (const i of [0, 1]) assert.deepEqual(code(b.hints[i]), code(a.hints[i]), `${l} ${id} hint ${i + 1}`);
    assert.equal(code(b.hints[2]).length, code(a.hints[2]).length, `${l} ${id} hint 3`); // comments in it are translated
  }
});

test("no robot command is left unmarked in a goal, hint or explanation", () => {
  for (const l of LANGS) {
    const texts = [...Object.values(langs[l].levels).flatMap((v) => [v.goal, ...v.hints]), ...Object.values(langs[l].commands)];
    for (const s of texts) for (const p of parseText(s)) if (!p.code) assert.doesNotMatch(p.text, /\w\(\)/, `${l}: ${s}`);
  }
});

test("parseText splits prose, inline code and code blocks", () => {
  assert.deepEqual(parseText("Use `move()`:\n`for i in x:\n    move()`"), [
    { text: "Use ", code: false, block: false }, { text: "move()", code: true, block: false },
    { text: ":\n", code: false, block: false }, { text: "for i in x:\n    move()", code: true, block: true },
  ]);
});

// Clicks chips one after the other, like a player. {type: "x"} types over the selection.
function click(start, ...steps) {
  let doc = start;
  let sel = { from: doc.length, to: doc.length };
  for (const s of steps) {
    const e = s.type ? { changes: { ...sel, insert: s.type }, selection: { anchor: sel.from + s.type.length, head: sel.from + s.type.length } } : insertCommand(doc, sel, s);
    doc = doc.slice(0, e.changes.from) + e.changes.insert + doc.slice(e.changes.to);
    sel = { from: Math.min(e.selection.anchor, e.selection.head), to: Math.max(e.selection.anchor, e.selection.head) };
  }
  return { doc, selected: doc.slice(sel.from, sel.to) };
}
const START = "# write your code here\n";

test("clicking commands writes one per line, below the starter comment", () => {
  assert.equal(click(START, "move", "move", "turn_left").doc, `${START}move()\nmove()\nturn_left()`);
  assert.equal(insertCommand(START, { from: 0, to: 0 }, "move").changes.from, START.length); // cursor still on the comment
  assert.equal(insertCommand(START, { from: 3, to: 3 }, "wall_ahead").changes.from, START.length); // never inside the comment
});

test("clicking a loop selects its blank, and the next commands land inside the loop", () => {
  assert.equal(click(START, "for").selected, "___");
  assert.equal(click(START, "for", { type: "4" }, "move", "turn_left").doc, `${START}for i in range(4):\n    move()\n    turn_left()`);
  assert.equal(click(START, "for", "move").doc, `${START}for i in range(___):\n    move()`);
  assert.equal(click(START, "for", { type: "3" }, "for", { type: "4" }, "move").doc, `${START}for i in range(3):\n    for i in range(4):\n        move()`);
});

test("conditions are built inside the blank", () => {
  assert.equal(click(START, "while", "not", "wall_ahead", "move").doc, `${START}while not wall_ahead():\n    move()`);
  assert.equal(click(START, "while", "items_left", "compare", "move").doc, `${START}while items_left() > 0:\n    move()`);
  assert.equal(click(START, "if", "wall_ahead", "turn_left").doc, `${START}if wall_ahead():\n    turn_left()\nelse:\n    `);
});

test("a command goes below the cursor line and keeps the code after it", () => {
  const doc = "for i in range(2):\n    move()\nturn_left()\n";
  const e = insertCommand(doc, { from: 25, to: 25 }, "turn_left");
  assert.equal(doc.slice(0, e.changes.from) + e.changes.insert + doc.slice(e.changes.to), "for i in range(2):\n    move()\n    turn_left()\nturn_left()\n");
  assert.equal(insertCommand("", { from: 0, to: 0 }, "move").changes.insert, "move()");
});

test("friendly errors for an unfilled blank and an empty block", () => {
  assert.deepEqual(friendlyError({ type: "NameError", msg: "name '___' is not defined", line: 2 }, ["move"]), { key: "err.blank", params: { line: 2 } });
  assert.deepEqual(friendlyError({ type: "IndentationError", msg: "expected an indented block after 'for' statement on line 2 (<robot>, line 3)", line: 3 }, ["move"]), { key: "err.body", params: { line: 2 } });
  assert.equal(friendlyError({ type: "IndentationError", msg: "unexpected indent (<robot>, line 1)", line: 1 }, ["move"]).key, "err.indent");
});
