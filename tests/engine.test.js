import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { simulate, parseLevel } from "../src/engine.js";
import { friendlyError, suggest } from "../src/errors.js";
import { t } from "../src/i18n.js";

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
// No Python: skip locally. CI sets CI=true, and then a missing Python fails the run.
const pySkip = !python && !process.env.CI && "python not installed";

test("every reference solution is real Python that wins and matches solutionActions and no hint gives it away", { skip: pySkip }, () => {
  assert.ok(python, "Python 3 is required to run level solutions");
  const de = read("lang/de.json");
  const en = read("lang/en.json");
  for (const level of levels) {
    if (level.sensors) { for (const lang of [de, en]) for (const h of lang.levels[level.id].hints) assert.ok(!h.includes(level.solution)); continue; } // sensors need the full runner, see the test at the end
    const r = spawnSync(python, ["-I", "-c", PY], { input: level.solution, encoding: "utf8" });
    assert.equal(r.status, 0, `level ${level.id}: ${r.stderr}`);
    const cmds = r.stdout.trim().split(" ");
    assert.deepEqual(cmds, level.solutionActions, `level ${level.id} solutionActions`);
    assert.equal(simulate(level, cmds.map((cmd, i) => ({ cmd, line: i + 1 }))).status, "win", `level ${level.id}`);
    // hints are nudges: no hint may contain the solution, and the UI never shows `solution`
    for (const lang of [de, en]) for (const h of lang.levels[level.id].hints) assert.ok(!h.includes(level.solution), `a hint of level ${level.id} gives the solution away`);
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

test("DE and EN have the same keys and every level has texts and 3 hints", () => {
  const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  const de = read("lang/de.json");
  const en = read("lang/en.json");
  assert.deepEqual(keys(de).sort(), keys(en).sort());
  for (const lang of [de, en]) for (const id of ids) {
    assert.equal(lang.levels[id].hints.length, 3, `hints ${id}`);
    assert.ok(lang.levels[id].title && lang.levels[id].goal);
  }
  assert.equal(t(de, "err.nameGuess", { line: 1, name: "moev", guess: "move" }), "Zeile 1: Es gibt keinen Befehl moev. Meintest du move?");
});

// ---- engine 2: sensors, collectibles, run-length actions, live robot ----
import { createRobot, encodeActions, decodeActions, MAX_ACTIONS } from "../src/engine.js";
import { PY as RUNNER } from "../src/pyrunner.js";

const coinLevel = { id: "t1", map: ["S.C.G"], commands: ["move", "turn_left"], sensors: ["wall_ahead", "at_goal", "items_left"] };

test("collectibles: win needs the goal AND every coin; robot reports pickups", () => {
  const lvl = { ...coinLevel, map: ["S.C.G", "#####"] };
  assert.equal(parseLevel(lvl).items.length, 1);
  assert.equal(simulate(lvl, act("move", "move", "move", "move")).status, "win");
  const miss = simulate({ ...lvl, map: ["SC..G", "#C###"] }, act("move", "move", "move", "move"));
  assert.deepEqual([miss.status, miss.missing], ["short", 1]);
  const r = createRobot(lvl);
  assert.equal(r.itemsLeft(), 1);
  assert.equal(r.move().got, undefined);
  assert.equal(r.move().got, true);
  assert.equal(r.itemsLeft(), 0);
  assert.equal(r.wallAhead(), false);
  r.move(); r.move();
  assert.deepEqual([r.wallAhead(), r.atGoal(), r.move().bump], [true, true, true]);
});

test("level checks: unknown sensor and map symbol are rejected", () => {
  assert.throws(() => parseLevel({ ...coinLevel, sensors: ["fly"] }), /sensor/);
  assert.throws(() => parseLevel({ ...coinLevel, map: ["S.X.G"] }), /symbol/);
});

test("run-length actions round trip and refuse bad input", () => {
  const cmds = ["move", "move", "move", "turn_left", "move", "turn_left", "turn_left"];
  assert.equal(encodeActions(cmds), "3ml m2l".replace(/ /g, ""));
  assert.deepEqual(decodeActions(encodeActions(cmds)), cmds);
  assert.deepEqual(decodeActions(""), []);
  assert.equal(decodeActions(`${MAX_ACTIONS}m`).length, MAX_ACTIONS);
  for (const bad of [`${MAX_ACTIONS + 1}m`, "0m", "x", "3", "m m", null, 5]) assert.equal(decodeActions(bad), null, String(bad));
  assert.throws(() => encodeActions(["fly"]));
});

// The browser runner (src/pyrunner.js PY) in real Python, with a Python stand-in for the live robot.
const HARNESS = (level) => `
import json, sys
${RUNNER}
lvl = json.loads(${JSON.stringify(JSON.stringify(level))})
rows = lvl["map"]; H = len(rows); W = len(rows[0])
cells = {(x, y): c for y, r in enumerate(rows) for x, c in enumerate(r)}
x, y = next(k for k, c in cells.items() if c == "S"); d = 0
goal = next(k for k, c in cells.items() if c == "G"); coins = {k for k, c in cells.items() if c == "C"}
DX = [1, 0, -1, 0]; DY = [0, -1, 0, 1]
def wall(a, b): return not (0 <= a < W and 0 <= b < H) or cells[(a, b)] == "#"
def step(n):
    global x, y, d
    if n == "turn_left": d = (d + 1) % 4; return False
    if wall(x + DX[d], y + DY[d]): return True
    x += DX[d]; y += DY[d]; coins.discard((x, y)); return False
def sense(n): return {"wall_ahead": wall(x + DX[d], y + DY[d]), "at_goal": (x, y) == goal, "items_left": len(coins)}[n]
r = json.loads(run_robot(sys.stdin.read(), json.dumps(lvl["commands"]), json.dumps(lvl.get("sensors", [])), ${MAX_ACTIONS}, 50000, step, sense))
print(json.dumps(r))`;
const runPy = (level, code) => {
  assert.ok(python, "Python 3 is required to run level solutions");
  const r = spawnSync(python, ["-I", "-c", HARNESS(level)], { input: code, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("python runner: while/if/def with sensors, collectibles, wall stop, endless loop guard", { skip: pySkip }, () => {
  const lvl = { id: "t2", map: ["S.C.....G"], commands: ["move", "turn_left"], sensors: ["wall_ahead", "at_goal", "items_left"] };
  const ok = runPy(lvl, "def go():\n    move()\nwhile not at_goal():\n    if wall_ahead():\n        turn_left()\n    else:\n        go()\n");
  assert.equal(ok.error, null);
  assert.equal(simulate(lvl, ok.actions).status, "win");
  assert.equal(ok.actions.length, 8);
  assert.equal(runPy(lvl, "x = items_left()\nfor i in range(x + 3):\n    move()\n").actions.length, 4); // 1 coin + 3 moves
  const bump = runPy({ ...lvl, map: ["S.G"] }, "while True:\n    move()\n");
  assert.deepEqual([bump.actions.length, bump.error], [3, null]); // the third move bumps, the run ends there, no error
  const endless = runPy(lvl, "while True:\n    x = 1\n");
  assert.equal(endless.error.type, "StepLimit");
  const many = runPy({ ...lvl, map: ["S.G"] }, "while True:\n    turn_left()\n");
  assert.equal(many.actions.length, MAX_ACTIONS);
  assert.equal(many.error.type, "StepLimit");
});

test("every level's solution, run by the real Python runner, wins and matches solutionActions", { skip: pySkip }, () => {
  for (const lv of levels) {
    const r = runPy(lv, lv.solution);
    assert.equal(r.error, null, lv.id);
    assert.deepEqual(r.actions.map((a) => a.cmd), lv.solutionActions, lv.id);
    assert.equal(simulate(lv, r.actions).status, "win", lv.id);
  }
});

test("a level's starter code never wins by itself (bug-hunt levels start broken)", { skip: pySkip }, () => {
  for (const lv of levels) {
    const r = runPy(lv, lv.starterCode);
    assert.ok(r.error || simulate(lv, r.actions).status !== "win", `level ${lv.id}`);
  }
});
