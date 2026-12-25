// Re-plays submitted action lists with the real engine. The client never sends XP.
import { simulate, decodeActions, MAX_ACTIONS } from "../../src/engine.js";
import { xpForSolve, baseXp } from "../../src/pet.js";
import { LEVELS } from "./levels.js";

export { MAX_ACTIONS };
const MAX_LEVELS = 100;

export class BadRequest extends Error {}

// solved: { "01": { actions: ["move", ...] or "4ml2m", hints: 0..3, attempts: 0..1000 } }
// Returns { xp, gains: {id: xp}, verified: [ids], rejected: [ids] }. Throws BadRequest on a malformed shape.
export function verifySolved(solved, levels = LEVELS) {
  if (!solved || typeof solved !== "object" || Array.isArray(solved)) throw new BadRequest("solved");
  const ids = Object.keys(solved);
  if (ids.length > MAX_LEVELS) throw new BadRequest("solved");
  let xp = 0;
  const gains = {};
  const verified = [];
  const rejected = [];
  for (const id of ids) {
    const level = Object.hasOwn(levels, id) ? levels[id] : null;
    let { actions, hints, attempts = 0 } = solved[id] ?? {};
    if (typeof actions === "string") actions = decodeActions(actions); // run-length format ("4ml2m"), null when malformed // attempts missing = 0 (older clients)
    if (!Array.isArray(actions) || actions.length > MAX_ACTIONS || !Number.isInteger(hints) || hints < 0 || hints > 3 || !Number.isInteger(attempts) || attempts < 0 || attempts > 1000) throw new BadRequest("solved");
    const allowed = level?.commands ?? [];
    if (!level || !actions.every((c) => typeof c === "string" && allowed.includes(c))) {
      rejected.push(id);
      continue;
    }
    const r = simulate(level, actions.map((cmd) => ({ cmd, line: null })));
    if (r.status === "win") {
      verified.push(id);
      gains[id] = xpForSolve(hints, attempts, baseXp(id));
      xp += gains[id];
    } else rejected.push(id);
  }
  return { xp, gains, verified, rejected };
}
