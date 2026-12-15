import { test } from "node:test";
import assert from "node:assert/strict";
import { xpForSolve, xpForLevel, petLevel, stageId, rankFor } from "../src/pet.js";
import { nicknameError } from "../src/nickname.js";

test("XP: 30 minus 10 per hint, floor 5, bad input is safe", () => {
  assert.deepEqual([0, 1, 2, 3].map((h) => xpForSolve(h)), [30, 20, 10, 5]);
  assert.equal(xpForSolve(9), 5);
  assert.equal(xpForSolve(-2), 30);
  assert.equal(xpForSolve("x"), 30);
});

test("pet level thresholds match the spec table and every level-up costs more", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(xpForLevel),
    [0, 30, 75, 135, 210, 300, 405, 525, 660, 810, 975, 1155, 1350, 1560, 1785]);
  for (let n = 1; n < 40; n++) {
    assert.equal(xpForLevel(n + 1) - xpForLevel(n), 30 + 15 * (n - 1));
    assert.ok(Number.isInteger(xpForLevel(n)));
  }
  assert.deepEqual([0, 29, 30, 74, 75, 404, 405, 450, 1785].map(petLevel), [1, 1, 2, 2, 3, 6, 7, 7, 15]);
});

test("stages and ranks switch at pet levels; 6 clean levels reach kid, 450 XP reaches legend", () => {
  assert.deepEqual([0, 29, 30, 134, 135, 209, 210, 404, 405, 974, 975, 5000].map(stageId),
    ["egg", "egg", "baby", "baby", "kid", "kid", "teen", "teen", "legend", "legend", "master", "master"]);
  assert.deepEqual([0, 30, 135, 210, 405, 975].map(rankFor), [null, "bronze", "silver", "gold", "diamond", "master"]);
  assert.equal(stageId(6 * xpForSolve(0)), "kid");
  assert.equal(stageId(15 * xpForSolve(0)), "legend");
});

test("nickname rules", () => {
  for (const ok of ["Speedy", "abc", "AbCdEf", "x".repeat(16)]) assert.equal(nicknameError(ok), null, ok);
  for (const bad of ["ab", "x".repeat(17), "has space", "ümlaut", "a;b", "", null, 5, "Speedy42", "a_b", "a-b", "R0b0Py", "sh1t"]) assert.equal(nicknameError(bad), "bad_nickname", String(bad));
  for (const blocked of ["Fuckyou", "ScheisseXY", "xHitlerx", "Admin", "RoboPy", "SHIT"]) assert.equal(nicknameError(blocked), "nickname_blocked", blocked);
});

test("XP: 2 per failed run, max 10, floor 5, first try keeps full XP", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 1000].map((f) => xpForSolve(0, f)), [30, 28, 26, 24, 22, 20, 20, 20]);
  assert.deepEqual([0, 1, 5].map((f) => xpForSolve(1, f)), [20, 18, 10]);
  assert.deepEqual([0, 2, 5].map((f) => xpForSolve(2, f)), [10, 6, 5]);
  assert.equal(xpForSolve(3, 5), 5);
  assert.equal(xpForSolve(0), 30); // old callers: no failed runs
  assert.equal(xpForSolve(0, -3), 30);
  assert.equal(xpForSolve(0, "x"), 30);
});
