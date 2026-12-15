import { EditorView, basicSetup } from "codemirror";
import { python } from "@codemirror/lang-python";
import { Decoration, keymap } from "@codemirror/view";
import { StateEffect, StateField, Prec } from "@codemirror/state";
import { DIRS, parseLevel, simulate } from "./engine.js";
import { friendlyError } from "./errors.js";
import { LANGS, t, loadLang } from "./i18n.js";
import { loadPython, runCode } from "./pyrunner.js";

const CELL = 80;
const STEP_MS = 450;
const STORE = "robopy.progress";
const $ = (id) => document.getElementById(id);

const setLine = StateEffect.define();
const lineField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setLine)) continue;
      const n = e.value;
      deco = n && n <= tr.state.doc.lines
        ? Decoration.set([Decoration.line({ class: "cm-activeLine-run" }).range(tr.state.doc.line(n).from)])
        : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) ?? {};
  } catch {
    return {};
  }
}
const progress = loadProgress();
function saveProgress() {
  try {
    localStorage.setItem(STORE, JSON.stringify(progress));
  } catch { /* private mode or full storage: the game still works, only saving is lost */ }
}

const state = { dicts: {}, lang: "en", ids: [], index: 0, level: null, map: null, hints: 0, token: 0, running: false, robot: null, bump: false };
let editor;

const tr = (key, params) => t(state.dicts[state.lang], key, params);

function applyTexts() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = tr(el.dataset.i18n)));
  const id = state.level.id;
  $("level-label").textContent = tr("level.label", { n: state.index + 1, total: state.ids.length });
  $("level-title").textContent = tr(`levels.${id}.title`);
  $("level-goal").textContent = tr(`levels.${id}.goal`);
  $("run").textContent = tr("btn.run");
  $("reset").textContent = tr("btn.reset");
  $("next").textContent = tr("btn.next");
  $("lang").textContent = tr("btn.lang");
  $("editor-label").textContent = tr("editor.label");
  updateHintUi();
  describeBoard();
}

function updateHintUi() {
  const id = state.level.id;
  const btn = $("hint");
  btn.textContent = state.hints >= 3 ? tr("btn.hintDone") : tr("btn.hint", { n: state.hints });
  btn.disabled = state.hints >= 3;
  $("hints").hidden = state.hints === 0;
  const list = $("hint-list");
  list.replaceChildren();
  for (let i = 0; i < state.hints; i++) {
    const li = document.createElement("li");
    const text = tr(`levels.${id}.hints.${i}`);
    if (i === 2) {
      const pre = document.createElement("pre");
      pre.textContent = text;
      li.append(pre);
    } else li.textContent = text;
    list.append(li);
  }
}

function setStatus(text, cls = "") {
  const el = $("status");
  el.textContent = text;
  el.className = cls;
}

function describeBoard() {
  const r = state.robot;
  $("board").setAttribute("aria-label", tr("canvas.label", {
    x: r.x + 1, y: r.y + 1, dir: tr(`dir.${DIRS[r.d]}`), gx: state.map.goal.x + 1, gy: state.map.goal.y + 1,
  }));
}

function draw() {
  const { map, robot } = state;
  const cv = $("board");
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
  for (let y = 0; y < map.h; y++) {
    for (let x = 0; x < map.w; x++) {
      const px = x * CELL;
      const py = y * CELL;
      ctx.fillStyle = map.walls[y][x] ? "#2b3340" : "#eef1f6";
      ctx.fillRect(px, py, CELL, CELL);
      ctx.strokeStyle = "#9aa4b5";
      ctx.strokeRect(px, py, CELL, CELL);
      if (map.walls[y][x]) { // hatching: walls are not only a color
        ctx.strokeStyle = "#8b96a8";
        ctx.beginPath();
        for (let i = 10; i < CELL * 2; i += 20) {
          ctx.moveTo(px + Math.min(i, CELL), py + Math.max(0, i - CELL));
          ctx.lineTo(px + Math.max(0, i - CELL), py + Math.min(i, CELL));
        }
        ctx.stroke();
      }
    }
  }
  const gx = map.goal.x * CELL;
  const gy = map.goal.y * CELL;
  ctx.fillStyle = "#c9f0d3";
  ctx.fillRect(gx + 2, gy + 2, CELL - 4, CELL - 4);
  ctx.strokeStyle = "#14181f";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(gx + 28, gy + 66);
  ctx.lineTo(gx + 28, gy + 14);
  ctx.stroke();
  ctx.fillStyle = "#0a6b2d";
  ctx.beginPath();
  ctx.moveTo(gx + 28, gy + 14);
  ctx.lineTo(gx + 64, gy + 28);
  ctx.lineTo(gx + 28, gy + 42);
  ctx.fill();
  ctx.lineWidth = 1;

  const cx = robot.x * CELL + CELL / 2;
  const cy = robot.y * CELL + CELL / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-robot.d * Math.PI) / 2); // d counts counter-clockwise, canvas rotates clockwise
  ctx.fillStyle = "#0b5cd5";
  ctx.strokeStyle = state.bump ? "#a3170f" : "#14181f";
  ctx.lineWidth = state.bump ? 6 : 3;
  ctx.fillRect(-24, -24, 48, 48);
  ctx.strokeRect(-24, -24, 48, 48);
  ctx.fillStyle = "#fff";
  ctx.beginPath(); // arrow shows the facing direction
  ctx.moveTo(20, 0);
  ctx.lineTo(-8, -14);
  ctx.lineTo(-8, 14);
  ctx.fill();
  ctx.restore();
}

function showRobot(step) {
  state.robot = { x: step.x, y: step.y, d: step.d };
  state.bump = !!step.bump;
  draw();
  describeBoard();
}

function resetBoard() {
  state.token++; // cancels a running animation
  state.running = false;
  $("run").disabled = false;
  editor.dispatch({ effects: setLine.of(null) });
  $("line-info").textContent = "";
  $("next").hidden = true;
  setStatus(tr("status.ready"));
  showRobot({ ...state.map.start, d: state.map.d });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  if (state.running) return;
  resetBoard();
  state.running = true;
  $("run").disabled = true;
  const token = state.token;
  setStatus(tr("status.running"));
  const { actions, error } = runCode(editor.state.doc.toString(), state.level.commands);
  const result = simulate(state.level, actions);
  for (const step of result.steps.slice(1)) {
    await sleep(STEP_MS);
    if (token !== state.token) return;
    showRobot(step);
    if (step.line) {
      editor.dispatch({ effects: setLine.of(step.line) });
      $("line-info").textContent = tr("line", { n: step.line });
    }
  }
  await sleep(STEP_MS);
  if (token !== state.token) return;
  state.running = false;
  $("run").disabled = false;
  editor.dispatch({ effects: setLine.of(null) });
  $("line-info").textContent = "";
  if (result.status === "wall") return setStatus(tr("status.wall"), "err");
  if (error) {
    const f = friendlyError(error, state.level.commands);
    if (error.line) editor.dispatch({ effects: setLine.of(error.line) });
    return setStatus(tr(f.key, f.params), "err");
  }
  if (result.status === "win") {
    progress.solved = { ...progress.solved, [state.level.id]: true };
    saveProgress();
    $("next").hidden = state.index + 1 >= state.ids.length;
    return setStatus(tr("status.win"), "win");
  }
  setStatus(tr("status.short"), "err");
}

async function openLevel(index) {
  state.index = index;
  const res = await fetch(`levels/${state.ids[index]}.json`);
  if (!res.ok) throw new Error(`cannot load level ${state.ids[index]}`);
  state.level = await res.json();
  state.map = parseLevel(state.level);
  state.hints = progress.hints?.[state.level.id] ?? 0;
  progress.current = index;
  saveProgress();
  const cv = $("board");
  cv.width = state.map.w * CELL;
  cv.height = state.map.h * CELL;
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: state.level.starterCode } });
  resetBoard();
  applyTexts();
}

async function main() {
  const prefer = progress.lang ?? (navigator.language?.startsWith("de") ? "de" : "en");
  state.lang = LANGS.includes(prefer) ? prefer : "en";
  await Promise.all(LANGS.map(async (l) => (state.dicts[l] = await loadLang(l))));
  document.querySelectorAll("#loading [data-i18n]").forEach((el) => (el.textContent = tr(el.dataset.i18n)));
  try {
    await loadPython();
  } catch (e) {
    const el = $("loading-error");
    el.textContent = tr("loading.error");
    el.hidden = false;
    throw e;
  }

  editor = new EditorView({
    parent: $("editor"),
    extensions: [
      basicSetup,
      python(),
      lineField,
      Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => (run(), true) }])),
      EditorView.contentAttributes.of({ "aria-labelledby": "editor-label" }),
    ],
  });
  state.ids = await (await fetch("levels/index.json")).json();
  await openLevel(Math.min(progress.current ?? 0, state.ids.length - 1));

  $("run").onclick = run;
  $("reset").onclick = () => {
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: state.level.starterCode } });
    resetBoard();
  };
  $("hint").onclick = () => {
    state.hints = Math.min(3, state.hints + 1);
    progress.hints = { ...progress.hints, [state.level.id]: state.hints };
    saveProgress();
    updateHintUi();
  };
  $("next").onclick = () => openLevel(state.index + 1);
  $("lang").onclick = () => {
    state.lang = LANGS[(LANGS.indexOf(state.lang) + 1) % LANGS.length];
    progress.lang = state.lang;
    saveProgress();
    applyTexts();
    if (!state.running) setStatus(tr("status.ready"));
  };
  $("loading").hidden = true;
  $("app").hidden = false;
}

main().catch((e) => console.error(e));
