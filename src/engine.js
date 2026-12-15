// Pure game logic, no DOM: shared by the browser, the Worker and the tests.
export const DIRS = ["east", "north", "west", "south"];
export const KNOWN_COMMANDS = ["move", "turn_left"];
// Sensors only read the robot state, they emit no action (so the server never needs them: it re-plays actions).
export const KNOWN_SENSORS = ["wall_ahead", "at_goal", "items_left"];
export const MAX_ACTIONS = 1500; // per level, browser runner and server share it
const DX = [1, 0, -1, 0];
const DY = [0, -1, 0, 1];

export function parseLevel(level) {
  const rows = level.map;
  if (!Array.isArray(rows) || !rows.length) throw new Error("level.map must be a list of rows");
  const w = rows[0].length;
  let start = null;
  let goal = null;
  const items = [];
  const walls = rows.map((row, y) => {
    if (row.length !== w) throw new Error(`row ${y} has a different length`);
    return [...row].map((c, x) => {
      if (!"#.SGC".includes(c)) throw new Error(`unknown map symbol "${c}"`);
      if (c === "S") start = { x, y };
      if (c === "G") goal = { x, y };
      if (c === "C") items.push({ x, y }); // collectible, picked up by walking over it
      return c === "#";
    });
  });
  if (!start || !goal) throw new Error("level needs one S and one G");
  const d = DIRS.indexOf(level.startDir ?? "east");
  if (d < 0) throw new Error(`unknown startDir "${level.startDir}"`);
  const bad = (level.commands ?? []).find((c) => !KNOWN_COMMANDS.includes(c));
  if (bad) throw new Error(`unknown command "${bad}"`);
  const badSensor = (level.sensors ?? []).find((c) => !KNOWN_SENSORS.includes(c));
  if (badSensor) throw new Error(`unknown sensor "${badSensor}"`);
  return { walls, start, goal, items, w, h: rows.length, d };
}

export function isWall(m, x, y) {
  return x < 0 || y < 0 || x >= m.w || y >= m.h || m.walls[y][x];
}

// A robot you can drive one action at a time. The browser drives it live while Python runs (so sensors can answer),
// simulate() drives it from a finished action list. Same code, same result.
export function createRobot(level) {
  const m = parseLevel(level);
  const r = { x: m.start.x, y: m.start.y, d: m.d };
  const left = new Set(m.items.map((i) => `${i.x},${i.y}`));
  const ahead = () => [r.x + DX[r.d], r.y + DY[r.d]];
  return {
    map: m,
    pos: () => ({ x: r.x, y: r.y, d: r.d }),
    wallAhead: () => isWall(m, ...ahead()),
    atGoal: () => r.x === m.goal.x && r.y === m.goal.y,
    itemsLeft: () => left.size,
    turnLeft() {
      r.d = (r.d + 1) % 4;
      return { ...r };
    },
    // returns the new state; bump: true when a wall stopped the robot, got: true when an item was picked up
    move() {
      const [nx, ny] = ahead();
      if (isWall(m, nx, ny)) return { ...r, bump: true };
      r.x = nx;
      r.y = ny;
      const got = left.delete(`${nx},${ny}`);
      return got ? { ...r, got: true } : { ...r };
    },
  };
}

// actions: [{cmd, line}]. Returns every robot state plus the level check result:
// "win" (on goal, all items collected), "short" (stopped elsewhere or items missing), "wall" (bumped into a wall).
export function simulate(level, actions) {
  const robot = createRobot(level);
  const steps = [{ ...robot.pos(), line: null }];
  for (const a of actions) {
    let s;
    if (a.cmd === "turn_left") s = robot.turnLeft();
    else if (a.cmd === "move") s = robot.move();
    else throw new Error(`unknown action "${a.cmd}"`);
    steps.push({ ...s, line: a.line });
    if (s.bump) return { steps, status: "wall" };
  }
  return { steps, status: robot.atGoal() && !robot.itemsLeft() ? "win" : "short", missing: robot.itemsLeft() };
}

// Compact wire format for the leaderboard: "m" move, "l" turn_left, a count in front repeats it ("4ml2m").
const SHORT = { move: "m", turn_left: "l" };
export function encodeActions(cmds) {
  let out = "";
  for (let i = 0; i < cmds.length; ) {
    let n = 1;
    while (cmds[i + n] === cmds[i]) n++;
    if (!SHORT[cmds[i]]) throw new Error(`unknown action "${cmds[i]}"`);
    out += (n > 1 ? n : "") + SHORT[cmds[i]];
    i += n;
  }
  return out;
}

// Returns a list of commands, or null for a malformed or too long string.
export function decodeActions(text) {
  if (typeof text !== "string" || !/^(?:[1-9]\d{0,3}[ml]|[ml])*$/.test(text)) return null;
  const out = [];
  for (const [, n, c] of text.matchAll(/([1-9]\d*)?([ml])/g)) {
    if (out.length + (n ? Number(n) : 1) > MAX_ACTIONS) return null;
    for (let i = n ? Number(n) : 1; i > 0; i--) out.push(c === "m" ? "move" : "turn_left");
  }
  return out;
}
