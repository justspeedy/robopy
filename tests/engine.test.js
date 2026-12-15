import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { simulate, parseLevel } from "../src/engine.js";
import { friendlyError, suggest } from "../src/errors.js";
import { LANGS, t } from "../src/i18n.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const ids = read("levels/index.json");
const levels = ids.map((id) => read(`levels/${id}.json`));
const act = (...cmds) => cmds.map((cmd, i) => ({ cmd, line: i + 1 }));

test("every level parses and its solution wins", () => {
  for (const level of levels) {
    parseLevel(level);
    const r = simulate(level, level.solutionActions.map((cmd, i) => ({ cmd, line: i + 1 })));
    assert.equal(r.status, "win", `level ${level.id}`);
  }
});

// Runs the reference solution as real Python and returns the recorded commands.
const PY = "import sys\nacts=[]\ng={'move':lambda:acts.append('move'),'turn_left':lambda:acts.append('turn_left')}\nexec(sys.stdin.read(),g)\nprint(' '.join(acts))";
const python = ["python", "python3"].find((c) => spawnSync(c, ["--version"]).status === 0);

test("every reference solution is real Python that wins and matches the hints and solutionActions", { skip: !python && "python not installed" }, () => {
  const translations = LANGS.map((lang) => read(`lang/${lang}.json`));
  for (const level of levels) {
    const r = spawnSync(python, ["-I", "-c", PY], { input: level.solution, encoding: "utf8" });
    assert.equal(r.status, 0, `level ${level.id}: ${r.stderr}`);
    const cmds = r.stdout.trim().split(" ");
    assert.deepEqual(cmds, level.solutionActions, `level ${level.id} solutionActions`);
    assert.equal(simulate(level, cmds.map((cmd, i) => ({ cmd, line: i + 1 }))).status, "win", `level ${level.id}`);
    for (const lang of translations) assert.equal(lang.levels[level.id].hints[2], level.solution, `hint 3 of level ${level.id}`);
  }
});

test("no level is solved by doing nothing", () => {
  for (const level of levels) assert.equal(simulate(level, []).status, "short", `level ${level.id}`);
});

test("no code and a wrong path do not win", () => {
  const l = levels[0];
  assert.equal(simulate(l, []).status, "short");
  assert.equal(simulate(l, act("move", "move")).status, "short");
});

test("walking into a wall stops the robot and reports it", () => {
  const r = simulate(levels[0], act("turn_left", "move"));
  assert.equal(r.status, "wall");
  assert.equal(r.steps.at(-1).bump, true);
});

test("order matters: turning too early hits the wall", () => {
  assert.equal(simulate(levels[0], act("move", "turn_left", "move")).status, "wall");
});

test("bad levels are rejected", () => {
  assert.throws(() => parseLevel({ map: ["S.", "G"] }));
  assert.throws(() => parseLevel({ map: ["S.."] }));
  assert.throws(() => parseLevel({ map: ["SXG"] }));
  assert.throws(() => parseLevel({ map: ["SG"], startDir: "up" }));
  assert.throws(() => parseLevel({ map: ["SG"], commands: ["fly"] }));
});

test("friendly errors", () => {
  const cmds = ["move", "turn_left"];
  assert.equal(suggest("moev", cmds), "move");
  assert.equal(suggest("banana", cmds), null);
  const f = friendlyError({ type: "NameError", msg: "name 'moev' is not defined", line: 2 }, cmds);
  assert.deepEqual(f, { key: "err.nameGuess", params: { name: "moev", guess: "move", line: 2 } });
  assert.equal(friendlyError({ type: "NameError", msg: "name 'zzzzzz' is not defined", line: 1 }, cmds).key, "err.name");
  assert.equal(friendlyError({ type: "SyntaxError", msg: "x", line: 1 }, cmds).key, "err.syntax");
  assert.equal(friendlyError({ type: "IndentationError", msg: "x", line: 1 }, cmds).key, "err.indent");
  assert.equal(friendlyError({ type: "StepLimit", msg: "", line: 1 }, cmds).key, "err.loop");
  assert.equal(friendlyError({ type: "TypeError", msg: "move() takes 0 positional arguments but 1 was given", line: 1 }, cmds).key, "err.args");
  assert.equal(friendlyError({ type: "ValueError", msg: "bad", line: null }, cmds).key, "err.generic");
});

test("all supported languages have the same keys and every level has texts and 3 hints", () => {
  const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  assert.ok(LANGS.includes("es"), "Spanish is available in the language switcher");
  const translations = LANGS.map((lang) => read(`lang/${lang}.json`));
  const [reference, ...others] = translations;
  for (const lang of others) assert.deepEqual(keys(reference).sort(), keys(lang).sort());
  for (const lang of translations) for (const id of ids) {
    assert.equal(lang.levels[id].hints.length, 3, `hints ${id}`);
    assert.ok(lang.levels[id].title && lang.levels[id].goal);
  }
  const de = translations[LANGS.indexOf("de")];
  assert.equal(t(de, "err.nameGuess", { line: 1, name: "moev", guess: "move" }), "Zeile 1: Es gibt keinen Befehl moev. Meintest du move?");
});
