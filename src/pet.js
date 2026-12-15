// XP, pet level, stage and rank rules. Pure JS, shared by the browser, the Worker and the tests (docs/PET-SYSTEM.md).
export const MAX_HINTS = 3;

// Stage (look) and rank badge switch at pet levels; the badge belongs to the stage.
export const STAGES = [
  { id: "egg", level: 1, rank: null },
  { id: "baby", level: 2, rank: "bronze" },
  { id: "kid", level: 4, rank: "silver" },
  { id: "teen", level: 5, rank: "gold" },
  { id: "legend", level: 7, rank: "diamond" },
];

// XP for the FIRST solve of a level; replays give 0 and are the caller's job.
export function xpForSolve(hints) {
  const h = Math.min(MAX_HINTS, Math.max(0, Math.floor(Number(hints)) || 0));
  return Math.max(5, 30 - 10 * h);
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
