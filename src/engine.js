// Pure game logic, no DOM: shared by the browser and the tests.
export const DIRS = ["east", "north", "west", "south"];
export const KNOWN_COMMANDS = ["move", "turn_left"];
const DX = [1, 0, -1, 0];
const DY = [0, -1, 0, 1];

export function parseLevel(level) {
  const rows = level.map;
  if (!Array.isArray(rows) || !rows.length) throw new Error("level.map must be a list of rows");
  const w = rows[0].length;
  let start = null;
  let goal = null;
  const walls = rows.map((row, y) => {
    if (row.length !== w) throw new Error(`row ${y} has a different length`);
    return [...row].map((c, x) => {
      if (!"#.SG".includes(c)) throw new Error(`unknown map symbol "${c}"`);
      if (c === "S") start = { x, y };
      if (c === "G") goal = { x, y };
      return c === "#";
    });
  });
  if (!start || !goal) throw new Error("level needs one S and one G");
  const d = DIRS.indexOf(level.startDir ?? "east");
  if (d < 0) throw new Error(`unknown startDir "${level.startDir}"`);
  const bad = (level.commands ?? []).find((c) => !KNOWN_COMMANDS.includes(c));
  if (bad) throw new Error(`unknown command "${bad}"`);
  return { walls, start, goal, w, h: rows.length, d };
}

export function isWall(m, x, y) {
  return x < 0 || y < 0 || x >= m.w || y >= m.h || m.walls[y][x];
}

// actions: [{cmd, line}]. Returns every robot state plus the level check result:
// "win" (robot on goal), "short" (stopped elsewhere), "wall" (bumped into a wall).
export function simulate(level, actions) {
  const m = parseLevel(level);
  let { x, y } = m.start;
  let d = m.d;
  const steps = [{ x, y, d, line: null }];
  for (const a of actions) {
    if (a.cmd === "turn_left") d = (d + 1) % 4;
    else if (a.cmd === "move") {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (isWall(m, nx, ny)) {
        steps.push({ x, y, d, line: a.line, bump: true });
        return { steps, status: "wall" };
      }
      x = nx;
      y = ny;
    } else throw new Error(`unknown action "${a.cmd}"`);
    steps.push({ x, y, d, line: a.line });
  }
  return { steps, status: x === m.goal.x && y === m.goal.y ? "win" : "short" };
}
