import { EditorView, basicSetup } from "codemirror";
import { python } from "@codemirror/lang-python";
import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import { Decoration, MatchDecorator, ViewPlugin, keymap } from "@codemirror/view";
import { Compartment, StateEffect, StateField, Prec } from "@codemirror/state";
import { COMMANDS, insertCommand, levelCommands } from "./commands.js";
import { DIRS, parseLevel, simulate } from "./engine.js";
import { friendlyError } from "./errors.js";
import { LANGS, LANG_NAMES, FALLBACK, t, loadLang, mergeLang } from "./i18n.js";
import { renderText } from "./richtext.js";
import { loadPython, runCode } from "./pyrunner.js";
import { initPet } from "./petui.js";
import { initSheet } from "./sheet.js";
import { xpForSolve, baseXp } from "./pet.js";

const CELL = 96; // logical px of one board cell
const GAP = 6;
const S = CELL / 88; // the mockup was drawn at about 88px per cell
const STEP_MS = 450;
const STORE = "robopy.progress";
const FWD = [[1, 0], [0, -1], [-1, 0], [0, 1]]; // same order as engine DIRS
const COLORS = { ink: "#1B1B3A", brand: "#5B3DF5", sun: "#5CC8FF", mint: "#2FD9B5", win: "#0B6B57", err: "#B3261E" };
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ease = {
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t) => 1 + 2.5 * (t - 1) ** 3 + 1.5 * (t - 1) ** 2, // overshoots about 8%
  outQuad: (t) => 1 - (1 - t) * (1 - t),
};

// value: null or {n: line number, cls: css class}
const setLine = StateEffect.define();
const lineField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setLine)) continue;
      const v = e.value;
      deco = v && v.n <= tr.state.doc.lines
        ? Decoration.set([Decoration.line({ class: v.cls }).range(tr.state.doc.line(v.n).from)])
        : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const mark = (n, cls = "cm-activeLine-run") => editor.dispatch({ effects: setLine.of(n ? { n, cls } : null) });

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

const state = { dicts: {}, lang: "en", ids: [], index: 0, level: null, map: null, hints: 0, speed: 1, token: 0, running: false, robot: null, collected: new Set(), status: null };
// pose is in canvas px; a is the canvas rotation (state.robot.d counts counter-clockwise, so a = -d * PI/2)
const pose = { x: 0, y: 0, a: 0, hop: 0, bob: 0, ant: 0, wob: 0, squash: 1, flash: null, goalScale: 1 };
let editor;
let pet;
let staticLayer;
let dpr = 1;

const tr = (key, params) => t(state.dicts[state.lang], key, params);
const center = (x, y) => [x * (CELL + GAP) + CELL / 2, y * (CELL + GAP) + CELL / 2];
const boardSize = () => [state.map.w * CELL + (state.map.w - 1) * GAP, state.map.h * CELL + (state.map.h - 1) * GAP];

// The command panel: commands that are new in this level come first with an explanation, known ones are plain chips
// that explain themselves on hover and focus. A click writes the command into the editor.
function renderCommands() {
  const focus = state.level.focus ?? [];
  const chip = (id) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cmd";
    b.textContent = COMMANDS[id].code;
    b.onclick = (e) => addCommand(id, e.detail === 0);
    return b;
  };
  $("cmds-new").replaceChildren(...focus.map((id) => {
    const li = document.createElement("li");
    const b = chip(id);
    const badge = Object.assign(document.createElement("span"), { className: "cmd-badge", textContent: tr("level.cmdNew") });
    const desc = Object.assign(document.createElement("span"), { id: `cmd-desc-${id}` });
    renderText(desc, tr(`commands.${id}`));
    b.setAttribute("aria-describedby", desc.id);
    li.append(b, badge, desc);
    return li;
  }));
  $("cmds-new").hidden = !focus.length;
  const help = (id) => renderText($("cmds-help"), id ? tr(`commands.${id}`) : tr("level.cmdTip"));
  const known = levelCommands(state.level).filter((id) => !focus.includes(id));
  $("cmds-known").replaceChildren(...known.map((id) => {
    const b = chip(id);
    b.setAttribute("aria-description", tr(`commands.${id}`).replaceAll("`", ""));
    b.onpointerenter = b.onfocus = () => help(id);
    b.onpointerleave = b.onblur = () => help(null);
    return b;
  }));
  $("cmds-known").hidden = !known.length;
  help(null);
  $("cmds-added").textContent = "";
}

function addCommand(id, byKeyboard) {
  const { from, to } = editor.state.selection.main;
  editor.dispatch({ ...insertCommand(editor.state.doc.toString(), { from, to }, id), scrollIntoView: true, userEvent: "input" });
  $("cmds-added").textContent = tr("level.cmdAdded", { code: COMMANDS[id].code });
  // Keyboard users stay on the chip to add more; on touch, focusing the editor would open the on-screen keyboard.
  if (!byKeyboard && matchMedia("(pointer: fine)").matches) editor.focus();
}

// Known robot commands light up in the editor, so a typo is easy to spot before pressing Run.
const cmdHighlight = new Compartment();
function commandHighlighter(level) {
  const names = [...level.commands, ...(level.sensors ?? [])].join("|");
  const matcher = new MatchDecorator({
    regexp: new RegExp(`\\b(?:${names})\\b`, "g"),
    decorate: (add, from, to, _m, view) => {
      const line = view.state.doc.lineAt(from);
      if (!line.text.slice(0, from - line.from).includes("#")) add(from, to, Decoration.mark({ class: "cm-cmd" }));
    },
  });
  return ViewPlugin.define((view) => ({
    deco: matcher.createDeco(view),
    update(u) { this.deco = matcher.updateDeco(u, this.deco); },
  }), { decorations: (v) => v.deco });
}

function setCode(code) {
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: code }, selection: { anchor: code.length } });
}

function applyTexts() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = tr(el.dataset.i18n)));
  const id = state.level.id;
  $("level-label").textContent = tr("level.label", { n: state.index + 1, total: state.ids.length });
  $("level-title").textContent = tr(`levels.${id}.title`);
  renderText($("level-goal"), tr(`levels.${id}.goal`));
  renderCommands();
  $("run").textContent = tr("btn.run");
  $("reset").textContent = tr("btn.reset");
  $("next").textContent = tr("btn.next");
  $("lang").value = state.lang;
  $("lang").setAttribute("aria-label", tr("btn.langLabel"));
  setThemeUi();
  $("editor-label").textContent = tr("editor.label");
  if (state.status) $("status-text").textContent = tr(state.status.key, state.status.params);
  updateHintUi();
  describeBoard();
}

// ---- theme (dark default, choice kept in localStorage; src/theme.js sets it before first paint) ----
function setThemeUi() {
  const dark = document.documentElement.dataset.theme !== "light";
  const b = $("theme");
  b.setAttribute("aria-label", tr(dark ? "theme.toLight" : "theme.toDark"));
  b.title = tr(dark ? "theme.toLight" : "theme.toDark");
  b.setAttribute("aria-pressed", String(dark));
}
function toggleTheme() {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("robopy.theme", next); } catch { /* private mode: the choice just lasts this visit */ }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0E0E0F" : "#FFF8EC");
  palCache = null;
  setThemeUi();
  buildStatic();
  render();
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
    renderText(li, tr(`levels.${id}.hints.${i}`));
    list.append(li);
  }
}

// cls: ready | running | win | err | wall. Re-setting the class restarts the slide-in animation.
function setStatus(key, params, cls) {
  const el = $("status");
  state.status = { key, params };
  el.className = "";
  void el.offsetWidth;
  el.className = cls;
  $("status-text").textContent = tr(key, params);
}

function describeBoard() {
  const r = state.robot;
  const left = state.map.items.length - state.collected.size;
  $("board").setAttribute("aria-label", tr("canvas.label", {
    x: r.x + 1, y: r.y + 1, dir: tr(`dir.${DIRS[r.d]}`), gx: state.map.goal.x + 1, gy: state.map.goal.y + 1,
  }) + (left > 0 ? " " + tr("canvas.items", { n: left }) : ""));
}

// ---- drawing ----
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

const isDark = () => document.documentElement.dataset.theme !== "light";
// Dark canvas palette comes from CSS variables (--cv-*) so the theme file owns every dark colour.
let palCache = null;
function pal() {
  if (palCache) return palCache;
  const cs = getComputedStyle(document.documentElement);
  const g = (n, f) => cs.getPropertyValue(n).trim() || f;
  palCache = {
    floorA: g("--cv-floor-a", "#2A2D5A"), floorB: g("--cv-floor-b", "#23264F"), wall: g("--cv-wall", "#DCE6FF"), wallLine: g("--cv-wall-line", "#B4C4F2"),
    edge: g("--cv-edge", "#F2F0FF"), body: g("--cv-body", COLORS.brand), accent: g("--cv-accent", COLORS.sun), goal: g("--cv-goal", "#C9F7EA"),
    glow: g("--cv-glow", "transparent"), glowBlur: Number(g("--cv-glow-blur", "0")), face: g("--cv-face", "#fff"), confetti: g("--cv-confetti", "#5B3DF5,#FFC93C,#2FD9B5,#FF7A8A,#FFFFFF").split(","), grid: g("--cv-grid", "transparent"),
  };
  return palCache;
}

// Dark theme: block colors are inverted (light walls, dark floor); outlines turn light so shapes stay readable on dark tiles.
const edge = () => (isDark() ? pal().edge : COLORS.ink);

function buildStatic() {
  const { map } = state;
  const [W, H] = boardSize();
  dpr = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const cv = $("board");
  cv.width = W * dpr;
  cv.height = H * dpr;
  staticLayer = document.createElement("canvas");
  staticLayer.width = W * dpr;
  staticLayer.height = H * dpr;
  const ctx = staticLayer.getContext("2d");
  ctx.scale(dpr, dpr);
  for (let y = 0; y < map.h; y++) {
    for (let x = 0; x < map.w; x++) {
      const px = x * (CELL + GAP);
      const py = y * (CELL + GAP);
      ctx.save();
      rr(ctx, px, py, CELL, CELL, 12);
      ctx.clip();
      if (map.walls[y][x]) { // diagonal stripes: walls are not only a color
        ctx.fillStyle = isDark() ? pal().wall : "#2A2D5A";
        ctx.fillRect(px, py, CELL, CELL);
        ctx.strokeStyle = isDark() ? pal().wallLine : "#3A3E78";
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let i = -CELL; i < CELL * 2; i += 14) {
          ctx.moveTo(px + i, py + CELL);
          ctx.lineTo(px + i + CELL, py);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = isDark() ? ((x + y) % 2 === 0 ? pal().floorA : pal().floorB) : (x + y) % 2 === 0 ? "#DCE6FF" : "#E9F0FF";
        ctx.fillRect(px, py, CELL, CELL);
      }
      ctx.restore();
    }
  }
}

function drawGoal(ctx) {
  const [cx, cy] = center(state.map.goal.x, state.map.goal.y);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(pose.goalScale, pose.goalScale);
  ctx.translate(-CELL / 2, -CELL / 2);
  rr(ctx, 0, 0, CELL, CELL, 12);
  ctx.fillStyle = isDark() ? pal().goal : "#C9F7EA";
  ctx.fill();
  rr(ctx, 1.5, 1.5, CELL - 3, CELL - 3, 11);
  ctx.strokeStyle = COLORS.mint;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = COLORS.ink;
  rr(ctx, CELL * 0.34, CELL * 0.18, 5 * S, CELL * 0.6, 3);
  ctx.fill();
  ctx.fillStyle = COLORS.win;
  ctx.beginPath();
  ctx.moveTo(CELL * 0.34 + 5 * S, CELL * 0.18);
  ctx.lineTo(CELL * 0.34 + 35 * S, CELL * 0.18 + 14 * S);
  ctx.lineTo(CELL * 0.34 + 5 * S, CELL * 0.18 + 28 * S);
  ctx.fill();
  ctx.restore();
}

// collectibles ("C" on the map) disappear when the robot walks over them
function drawItems(ctx) {
  for (const it of state.map.items) {
    if (state.collected.has(`${it.x},${it.y}`)) continue;
    const [cx, cy] = center(it.x, it.y);
    ctx.beginPath();
    ctx.arc(cx, cy, CELL * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = isDark() ? pal().accent : COLORS.sun;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = edge();
    ctx.stroke();
  }
}

function drawRobot(ctx) {
  const size = CELL * 0.72;
  const h = size / 2;
  const ground = pose.y;
  ctx.fillStyle = `rgba(27, 27, 58, ${Math.max(0.08, 0.22 - (pose.hop + pose.bob) * 0.004)})`;
  ctx.beginPath();
  ctx.ellipse(pose.x, ground + h + 4, size * 0.4, size * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(pose.x, pose.y - pose.hop - pose.bob + (1 - pose.squash) * h);
  ctx.scale(1, pose.squash);
  ctx.lineWidth = 3;
  ctx.strokeStyle = edge();
  // antenna stays upright; the body below rotates
  ctx.save();
  ctx.translate(0, -h);
  ctx.rotate(pose.ant);
  ctx.fillStyle = edge();
  ctx.fillRect(-2, -12 * S, 4, 12 * S);
  ctx.beginPath();
  ctx.arc(0, -15 * S, 6 * S, 0, Math.PI * 2);
  ctx.fillStyle = isDark() ? pal().accent : COLORS.sun;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.rotate(pose.a + pose.wob);
  rr(ctx, -h, -h, size, size, size * 0.3);
  ctx.fillStyle = isDark() ? pal().body : COLORS.brand;
  if (isDark() && pal().glowBlur) { ctx.shadowColor = pal().glow; ctx.shadowBlur = pal().glowBlur; }
  ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowColor = "transparent";
  ctx.stroke();
  const fw = size * 0.46;
  const fh = size * 0.34;
  rr(ctx, -fw / 2, -fh / 2, fw, fh, fh * 0.45);
  ctx.fillStyle = isDark() ? pal().face : "#fff";
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#000"; // black eyes
  for (const ex of [-fw * 0.2, fw * 0.2]) {
    ctx.beginPath();
    ctx.ellipse(ex, 0, fw * 0.075, fh * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = edge();
  ctx.beginPath(); // the arrow shows the facing direction
  ctx.moveTo(h - 5 * S, -9 * S);
  ctx.lineTo(h + 9 * S, 0);
  ctx.lineTo(h - 5 * S, 9 * S);
  ctx.closePath();
  ctx.fillStyle = isDark() ? pal().accent : COLORS.sun;
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function render() {
  const [W, H] = boardSize();
  const ctx = $("board").getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(staticLayer, 0, 0, W, H);
  drawGoal(ctx);
  drawItems(ctx);
  if (pose.flash) {
    const f = pose.flash;
    rr(ctx, f.x * (CELL + GAP), f.y * (CELL + GAP), CELL, CELL, 12);
    ctx.fillStyle = `rgba(179, 38, 30, ${f.alpha})`;
    ctx.fill();
  }
  drawRobot(ctx);
}

// ---- animation ----
// Resolves false when Reset/Run bumped state.token, so every caller can bail out.
function tween(ms, fn, token = state.token) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = (now) => {
      if (token !== state.token) return resolve(false);
      const t = Math.min(1, (now - t0) / ms);
      fn(t, now - t0);
      render();
      if (t < 1) requestAnimationFrame(tick);
      else resolve(true);
    };
    requestAnimationFrame(tick);
  });
}

let idleId = 0;
function stopIdle() {
  idleId++;
  pose.bob = 0;
  pose.ant = 0;
}
function startIdle() {
  stopIdle();
  if (reduced.matches) return;
  const id = idleId;
  const t0 = performance.now();
  const loop = (now) => {
    if (id !== idleId) return;
    if (reduced.matches) {
      pose.bob = 0;
      pose.ant = 0;
      return render();
    }
    const p = ((now - t0) / 2400) * Math.PI * 2;
    pose.bob = 1.5 * (1 + Math.sin(p)); // 0..3 px
    pose.ant = 0.25 * Math.sin(p * 2);
    render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function setPose(r) {
  [pose.x, pose.y] = center(r.x, r.y);
  pose.a = (-r.d * Math.PI) / 2;
  Object.assign(pose, { hop: 0, bob: 0, ant: 0, wob: 0, squash: 1, flash: null, goalScale: 1 });
}

async function animateTo(step, prev) {
  const token = state.token;
  const [tx, ty] = center(step.x, step.y);
  const [fx, fy] = center(prev.x, prev.y);
  if (reduced.matches) {
    setPose(step);
    if (step.bump) pose.flash = { ...bumpTile(step), alpha: 0.35 };
    render();
    await sleep(STEP_MS * state.speed);
    pose.flash = null;
  } else if (step.bump) {
    const [dx, dy] = FWD[step.d];
    const off = CELL * 0.22;
    const wall = bumpTile(step);
    const board = $("board-wrap");
    board.classList.add("bump");
    setTimeout(() => board.classList.remove("bump"), 200);
    tween(220 * state.speed, (t) => (pose.flash = { ...wall, alpha: 0.35 * (1 - t) }));
    await tween(140 * state.speed, (t) => {
      const e = ease.outQuad(t);
      pose.x = fx + dx * off * e;
      pose.y = fy + dy * off * e;
    });
    await tween(220 * state.speed, (t) => {
      const e = 1 - ease.outBack(t);
      pose.x = fx + dx * off * e;
      pose.y = fy + dy * off * e;
    });
    if (token !== state.token) return;
    setPose(step);
    render();
    await sleep(90 * state.speed);
  } else if (step.x !== prev.x || step.y !== prev.y) {
    await tween(360 * state.speed, (t, el) => {
      const e = ease.inOutCubic(t);
      pose.x = fx + (tx - fx) * e;
      pose.y = fy + (ty - fy) * e;
      pose.hop = 4 * Math.sin(Math.PI * t);
      pose.squash = el < 80 ? 0.94 + 0.06 * (el / 80) : 1;
    });
    if (token !== state.token) return;
    Object.assign(pose, { x: tx, y: ty, hop: 0, squash: 1 });
    render();
    await sleep(90 * state.speed);
  } else {
    let q = (((step.d - prev.d) % 4) + 4) % 4; // quarter turns, counter-clockwise positive
    if (q === 3) q = -1;
    const a0 = pose.a;
    const da = (-q * Math.PI) / 2;
    await tween(300 * state.speed, (t) => (pose.a = a0 + da * ease.outBack(t)));
    if (token !== state.token) return;
    pose.a = a0 + da;
    render();
    await sleep(150 * state.speed);
  }
  if (token !== state.token) return;
  state.robot = { x: step.x, y: step.y, d: step.d };
  if (step.got) state.collected.add(`${step.x},${step.y}`);
  describeBoard();
}

// the tile the robot bumped into (may be outside the map: then nothing flashes)
function bumpTile(step) {
  const [dx, dy] = FWD[step.d];
  return { x: step.x + dx, y: step.y + dy };
}

async function headShake() {
  if (reduced.matches) return;
  await tween(300, (t) => (pose.wob = 0.18 * Math.sin(t * 3 * Math.PI * 2) * (1 - t)));
  pose.wob = 0;
}

// reward = {gain, oldXp, newXp} for a first solve, null for a replay
async function celebrate(reward) {
  const token = state.token;
  const winStatus = () => {
    const s = reward && pet.statusFor(reward.gain, reward.oldXp, reward.newXp, reward.failed);
    s ? setStatus(s.key, s.params, "win") : setStatus("status.win", {}, "win");
  };
  if (reduced.matches) {
    winStatus();
    popNext();
    if (reward) pet.reward(reward.gain, reward.oldXp, reward.newXp);
    return;
  }
  const a0 = pose.a;
  tween(260, (t) => (pose.hop = 14 * Math.sin(Math.PI * t)));
  tween(600, (t) => (pose.a = a0 + ease.inOutCubic(t) * Math.PI * 2)).then(() => (pose.a = a0));
  await sleep(120);
  if (token !== state.token) return;
  // pulse and burst start together, both at the goal tile
  tween(800, (t) => (pose.goalScale = 1 + 0.08 * Math.abs(Math.sin(t * 2 * Math.PI)))).then(() => (pose.goalScale = 1));
  fireConfetti();
  await sleep(180);
  if (token !== state.token) return;
  winStatus();
  if (reward) pet.reward(reward.gain, reward.oldXp, reward.newXp);
  await sleep(600);
  if (token !== state.token) return;
  popNext();
}

function fireConfetti() {
  if (typeof confetti !== "function") return; // vendor file missing: the game still works
  const fire = confetti.create($("confetti"), { resize: true, disableForReducedMotion: true });
  // goal tile centre: canvas logical px -> viewport px (the canvas is scaled by CSS)
  const [W] = boardSize();
  const r = $("board").getBoundingClientRect();
  const k = r.width / W;
  const [gx, gy] = center(state.map.goal.x, state.map.goal.y);
  const origin = { x: (r.left + gx * k) / innerWidth, y: (r.top + gy * k) / innerHeight };
  const opts = {
    origin, gravity: 0.9, ticks: 160, scalar: 1,
    colors: isDark() ? pal().confetti : ["#5B3DF5", "#FFC93C", "#2FD9B5", "#FF7A8A", "#FFFFFF"], shapes: ["square", "circle"], disableForReducedMotion: true,
  };
  fire({ ...opts, particleCount: 80, spread: 360, startVelocity: 30 });
  setTimeout(() => fire({ ...opts, particleCount: 50, spread: 100, angle: 90, startVelocity: 42 }), 150);
}

function popNext() {
  if (state.index + 1 >= state.ids.length) return;
  const b = $("next");
  b.hidden = false;
  b.classList.remove("pop");
  void b.offsetWidth;
  b.classList.add("pop");
  b.focus();
}

function resetBoard() {
  state.token++; // cancels a running animation
  state.running = false;
  $("run").disabled = false;
  mark(null);
  $("line-info").textContent = "";
  $("next").hidden = true;
  $("board-wrap").classList.remove("bump");
  state.robot = { x: state.map.start.x, y: state.map.start.y, d: state.map.d };
  state.collected = new Set();
  setPose(state.robot);
  render();
  describeBoard();
  setStatus("status.ready", {}, "ready");
  startIdle();
}

// A Run that ends without a win counts against the first-solve XP (stored, so a reload keeps it).
function countFailed() {
  const id = state.level.id;
  if (progress.xpAwarded?.[id]) return;
  progress.attempts = { ...progress.attempts, [id]: Math.min(1000, (progress.attempts?.[id] ?? 0) + 1) };
  saveProgress();
}

async function run() {
  if (state.running) return;
  resetBoard();
  stopIdle();
  state.running = true;
  $("run").disabled = true;
  const token = state.token;
  setStatus("status.running", {}, "running");
  const { actions, error } = runCode(editor.state.doc.toString(), state.level);
  const result = simulate(state.level, actions);
  state.speed = Math.min(1, Math.max(0.05, 4000 / (Math.max(1, actions.length) * 450))); // long runs play faster, about 4 s at most
  let prev = result.steps[0];
  for (const step of result.steps.slice(1)) {
    if (step.line) {
      mark(step.line);
      $("line-info").textContent = tr("line", { n: step.line });
    }
    await animateTo(step, prev);
    if (token !== state.token) return;
    prev = step;
  }
  state.running = false;
  $("run").disabled = false;
  mark(null);
  $("line-info").textContent = "";
  if (result.status !== "win" || error) countFailed();
  if (result.status === "wall") return setStatus("status.wall", {}, "wall");
  if (error) {
    const f = friendlyError(error, [...state.level.commands, ...(state.level.sensors ?? [])]);
    if (error.line) mark(error.line, "cm-activeLine-error");
    setStatus(f.key, f.params, "err");
    return headShake();
  }
  if (result.status === "win") {
    const id = state.level.id;
    progress.solved = { ...progress.solved, [id]: true };
    let reward = null;
    if (!progress.xpAwarded?.[id]) {
      // first solve only: replays give 0 XP. Keep the winning actions so the server can re-play them.
      const failed = progress.attempts?.[id] ?? 0;
      const gain = xpForSolve(state.hints, failed, baseXp(id));
      const oldXp = progress.xp ?? 0;
      progress.xp = oldXp + gain;
      progress.xpAwarded = { ...progress.xpAwarded, [id]: gain };
      progress.solvedActions = { ...progress.solvedActions, [id]: { actions: actions.map((a) => a.cmd), hints: state.hints, attempts: failed } };
      reward = { gain, oldXp, newXp: progress.xp, failed };
    }
    if (progress.attempts?.[id] !== undefined) {
      const { [id]: _gone, ...rest } = progress.attempts;
      progress.attempts = rest; // solved: the counter is done
    }
    saveProgress();
    if (reward) pet.sync();
    return celebrate(reward);
  }
  if (result.missing > 0 && state.robot.x === state.map.goal.x && state.robot.y === state.map.goal.y) setStatus("status.items", { n: result.missing }, "err");
  else setStatus("status.short", {}, "err");
  headShake();
}

async function openLevel(index, fade = false) {
  const play = document.querySelector(".play");
  if (fade && !reduced.matches) {
    play.classList.add("out");
    await sleep(140);
  }
  state.index = index;
  const res = await fetch(`levels/${state.ids[index]}.json`);
  if (!res.ok) throw new Error(`cannot load level ${state.ids[index]}`);
  state.level = await res.json();
  state.map = parseLevel(state.level);
  state.hints = progress.hints?.[state.level.id] ?? 0;
  progress.current = index;
  saveProgress();
  buildStatic();
  setCode(state.level.starterCode);
  editor.dispatch({ effects: cmdHighlight.reconfigure(commandHighlighter(state.level)) });
  resetBoard();
  applyTexts();
  pet.render();
  play.classList.remove("out");
}

async function main() {
  const fromBrowser = LANGS.find((l) => navigator.language?.toLowerCase().startsWith(l));
  const prefer = progress.lang ?? fromBrowser ?? FALLBACK;
  state.lang = LANGS.includes(prefer) ? prefer : FALLBACK;
  const base = await loadLang(FALLBACK);
  await Promise.all(LANGS.map(async (l) => (state.dicts[l] = l === FALLBACK ? base : mergeLang(base, await loadLang(l).catch(() => null)))));
  const sel = $("lang");
  sel.replaceChildren(...LANGS.map((l) => Object.assign(document.createElement("option"), { value: l, textContent: LANG_NAMES[l] })));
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
      syntaxHighlighting(classHighlighter),
      lineField,
      cmdHighlight.of([]),
      Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => (run(), true) }])),
      EditorView.contentAttributes.of({ "aria-labelledby": "editor-label" }),
    ],
  });
  pet = initPet({ tr, progress, save: saveProgress, reduced, focusAfter: () => ($("next").hidden ? $("run") : $("next")) });
  state.ids = await (await fetch("levels/index.json")).json();
  $("loading").hidden = true;
  $("app").hidden = false; // visible before the first draw so the canvas has its final size
  await openLevel(Math.min(progress.current ?? 0, state.ids.length - 1));

  $("run").onclick = run;
  // Reset asks first (sheet); only a confirmation runs the original reset.
  initSheet({
    dialog: $("reset-dlg"),
    trigger: $("reset"),
    onConfirm: () => {
      setCode(state.level.starterCode);
      resetBoard();
    },
  });
  $("hint").onclick = () => {
    state.hints = Math.min(3, state.hints + 1);
    progress.hints = { ...progress.hints, [state.level.id]: state.hints };
    saveProgress();
    updateHintUi();
  };
  $("next").onclick = () => openLevel(state.index + 1, true);
  $("theme").onclick = toggleTheme;
  $("lang").onchange = (e) => {
    state.lang = LANGS.includes(e.target.value) ? e.target.value : FALLBACK;
    progress.lang = state.lang;
    saveProgress();
    applyTexts();
    pet.render();
  };
}

main().catch((e) => console.error(e));

// Dark theme: soft light follows the pointer across panels (skipped with reduced motion).
if (matchMedia("(prefers-reduced-motion: no-preference)").matches && matchMedia("(pointer: fine)").matches) {
  document.addEventListener("pointermove", (e) => {
    if (!isDark()) return;
    const el = e.target.closest?.(".goal, .board, #editor, .pet-card, .hint");
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", (e.clientX - r.left) + "px");
    el.style.setProperty("--my", (e.clientY - r.top) + "px");
  }, { passive: true });
}
