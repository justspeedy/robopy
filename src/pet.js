// XP, pet level, stage and rank rules. Pure JS, shared by the browser, the Worker and the tests (docs/PET-SYSTEM.md).
export const MAX_HINTS = 3;

// Stage (look) and rank badge switch at pet levels; the badge belongs to the stage.
export const STAGES = [
  { id: "egg", level: 1, rank: null },
  { id: "baby", level: 2, rank: "bronze" },
  { id: "kid", level: 4, rank: "silver" },
  { id: "teen", level: 5, rank: "gold" },
  { id: "legend", level: 7, rank: "diamond" },
  { id: "master", level: 11, rank: "master" },
];

// Base XP of a level's first solve: the tutorial (01-06) stays 30, 07-18 give 40, 19-30 give 50.
// Everything after 30 keeps 50. Penalties (hints, failed runs) stay absolute, so harder levels reward clean play more.
export function baseXp(levelId) {
  const n = parseInt(levelId, 10);
  return n <= 6 ? 30 : n <= 18 ? 40 : 50;
}

export const MAX_PENALTY_RUNS = 5; // failed runs beyond this cost nothing more (max -10 XP)

// XP lost to failed runs before the first win: 2 per run, at most 10.
export const attemptPenalty = (failedRuns) => 2 * Math.min(MAX_PENALTY_RUNS, Math.max(0, Math.floor(Number(failedRuns)) || 0));

// XP for the FIRST solve of a level; replays give 0 and are the caller's job.
// failedRuns = Runs that did not reach the goal before the first win (first try = 0 = full XP).
export function xpForSolve(hints, failedRuns = 0, base = 30) {
  const h = Math.min(MAX_HINTS, Math.max(0, Math.floor(Number(hints)) || 0));
  return Math.max(5, base - 10 * h - attemptPenalty(failedRuns));
}

// Total XP needed to reach pet level L: the step from n to n+1 costs 30 + 15 * (n - 1).
export const xpForLevel = (level) => (15 * (level - 1) * (level + 2)) / 2;

export function petLevel(xp) {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level++;
  return level;
}

export function stageFor(xp) {
  const level = petLevel(xp);
  return [...STAGES].reverse().find((s) => level >= s.level);
}

export const stageId = (xp) => stageFor(xp).id;
export const rankFor = (xp) => stageFor(xp).rank;
