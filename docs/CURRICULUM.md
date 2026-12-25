# RoboPy curriculum plan (30 levels)

Status: shipped. Levels 01-30 are in `levels/` and on the live site. This file is the plan they were built from. `maxLines` and a trap tile were not added. Goal of the plan: harder levels, minimal help, real Python only.

## 1. Key finding: the server stays almost unchanged
The server never runs Python. It re-plays the list of robot actions (`verify.js` + `simulate()` in `src/engine.js`). `while`, `if`, `def`, variables, lists and arithmetic run only in the browser (Pyodide) and only produce a longer action list. So these concepts cost 0 lines on the server.
Only three things touch the shared engine, because the server must be able to re-play them: new map symbols, a win rule, and sensors (see 3).

## 2. Curriculum (6 existing stay as tutorial)
Each concept: 1 intro level, then practice levels that force combining it with earlier ones.

| Levels | Concept | Intro / practice idea |
|---|---|---|
| 01-06 | move, turn_left, for (tutorial, unchanged except hints in step 2) | existing |
| 07-09 | nested for | 07 zigzag stairs (intro), 08 saw-tooth with 2 sizes, 09 rectangular spiral, 10x8 map |
| 10-12 | functions (`def`) | 10 define `turn_right()` yourself (no built-in), 11 define `stair()` and call it in a loop, 12 two helpers + loop |
| 13-15 | variables + arithmetic | 13 `steps = 3` reused, 14 growing staircase `for i in range(1, 5)` with `move` x i, 15 counter/`+=`, distance computed from variables |
| 16-18 | while + wall_ahead() | 16 walk to the wall, 17 corridor that ends in a turn (repeat), 18 bigger map, same code must work for a longer corridor (shows why while) |
| 19-21 | if / else | 19 `if wall_ahead(): turn else: move`, 20 maze: follow the right wall, 21 maze with dead ends and collectibles |
| 22-24 | lists + for-in | 22 `for n in [3, 1, 4]` walk n steps, 23 list of turns + lengths, 24 build a route list in code, collectibles |
| 25-27 | debugging | given broken code (off by one, wrong turn, infinite loop caught by the step cap, wrong indent); player fixes it, may not rewrite from scratch (line limit) |
| 28-30 | capstone, write it yourself with a line limit | 28 maze solver in 8 lines, 29 collect all items, 30 big map (12x10) needing def + loop + if |

Puzzle quality rules: maps grow from 5x4 to 12x10; mazes with dead ends; collectibles so there is a reason to plan a route; per-level `maxLines` (client check) and optional `maxActions` (server-checked, deterministic) so copy-paste of a long straight solution fails; no level solvable by pasting the previous one.
Decision: **no built-in turn_right / turn_around**. Players write them with `def` (level 10), that is the lesson. Fewer commands = less engine and server code.

## 3. Engine changes (shared by client, tests, server)
1. **Live robot**: refactor `simulate()` into a small robot object (`move`, `turnLeft`, `wallAhead`, state). Pyodide calls it while the code runs so sensors can answer; the action list is still recorded and `simulate()` still re-plays it unchanged for the server. Estimated +40 lines in `engine.js`.
2. **Sensors** (level field `sensors`, like `commands`): `wall_ahead()`, `at_goal()`, `items_left()` (collectibles). Read-only, no action emitted. Server impact: none, a sensor only changes which actions the code emitted.
3. **Map symbols**: `C` collectible (auto-collected when stepped on). Win = on goal and all `C` collected, so the replay stays deterministic. Parse + win rule: ~+10 lines. A trap symbol is not planned (wall bump already fails).
4. **Safety limits** (already exist, tune): `MAX_ACTIONS` 500 -> 1500 (bigger maps, loops), trace-event cap 50000 stays (stops `while True:` without actions; friendly "too many steps, endless loop?" message in DE+EN). Pyodide runs on the main thread, so the trace cap is the only guard; if players hit page freezes we can move it into a Web Worker later (out of scope).
5. **Pacing**: step duration scales with action count (e.g. 350 ms for <=20 actions down to 90 ms for >=200, constant 25 ms floor) so level 6 style runs stop taking 8 s. Skip/finish-fast button optional.

## 4. Server impact and cost
- `verify.js`: only the `MAX_ACTIONS` constant and the actions format (see next point).
- `levels.js`: +1 import line per level (24 lines) and +24 level JSON files (~1 KB each, ~30 KB more in the Worker bundle). Echo redeploys after each batch.
- **Request size bug waiting to happen**: the body cap is 64 KB and `actions` are sent as a JSON array of strings (~7 bytes/action). 30 levels x 1500 actions would be ~300 KB. Fix in step 3 (own PR with the engine work): client sends actions as a compact run-length string (`"3m l 2m"`, typically < 100 bytes/level), server decodes it (+~15 lines, old array format still accepted), cap raised to 128 KB.
- CPU: 30 levels x 1500 steps of integer math per submit, negligible next to the PBKDF2 work.
- Not verifiable on the server (accepted, like hints/attempts): that the code used a loop/def, `maxLines`, and which Python the player wrote. Verifiable: the resulting route, items collected, `maxActions`.
- Tests: engine tests for sensors/items/limits, a server test per new symbol, level tests run every `solution` through real Python (already the case).

## 5. Hints and help (step 2, own PR)
- Remove the `solution` from hint 3 everywhere. Keep 3 hints (XP formula unchanged): 1 = which concept applies, 2 = small example from a different situation, 3 = structure with blanks, never the answer.
- Rewrite hints for 01-06 DE+EN. Starter code: empty or one comment line after the tutorial (no almost-solved code, no "change the number" text). Debug levels are the exception (broken code is the task).
- `solution` stays in the level JSON for tests only, never rendered. Update CONTRIBUTING/README and the test that requires hint 3 == solution.

## 6. Batches (step 3+, each its own PR, engine first)
1. Engine: live robot, sensors, `C` items, run-length actions, limits, pacing. No new levels.
2. 07-12 (nested for, def).
3. 13-18 (variables, while).
4. 19-24 (if/else, lists).
5. 25-30 (debug, capstone).
Each batch: levels + `levels.js` import + DE+EN texts + tests; mobile check for maps wider than 9 tiles (canvas scales by CSS, tile size floor, horizontal scroll fallback).

## 7. XP and pet curve (needs your decision, nothing changed yet)
Now: 30 XP per level, legend (pet level 7) at 405 XP = 13.5 clean levels, so the pet is done around level 14 of 30; the total of 30 levels is 900 XP (pet level 11, "legend" already since level 7, no new look for the second half).
Proposal (only for NEW levels, existing awards untouched): base XP by tier, 07-18 = 40, 19-30 = 50; total max = 180 + 480 + 600 = 1260 (pet level 13). Add one stage after legend, "master" at pet level 11 (975 XP), so evolution keeps going. Penalties stay as they are (hints -10, attempts -2, floor 5), so hard levels reward clean play more. Change in `xpForSolve(hints, failedRuns, base = 30)` with `base` read from the level JSON, server verified (+~3 lines). Pet art for "master" needs the Web Designer.
Alternative without new art: only the XP tiers, legend stays the last look.
