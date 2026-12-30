# RoboPy

[![Tests](https://github.com/justspeedy/robopy/actions/workflows/ci.yml/badge.svg)](https://github.com/justspeedy/robopy/actions/workflows/ci.yml)

Learn Python by steering a small robot with real code. It runs in your browser: no install, no account.

![Level 1 of RoboPy: the robot on the grid, a Python editor, and Pip the pet](docs/screenshot.png)

**Play now:** https://robopy.pages.dev

RoboPy is a working name.

## What you get

- 30 levels. You write real Python and the robot walks it step by step. The line that runs right now is highlighted.
- Coins to pick up, and sensors such as `wall_ahead()`, `at_goal()` and `items_left()`. A few later levels start with code that is wrong on purpose.
- Friendly errors: a typo like `moev()` gives "There's no command `moev`. Did you mean `move`?"
- Every level shows the commands it needs. New ones are marked and explained, and a click adds a command to your code.
- Three hints per level, nudges only: the concept, a small example from another situation, the structure with blanks. The solution is never shown.
- Pip, a pet that gains XP and grows as you solve levels. A leaderboard if you pick a nickname. Both are optional for playing.
- German and English. Progress is saved in your browser (localStorage).
- Works with the keyboard alone.

## The levels

| Levels | What you practice |
|---|---|
| 01-03 | `move()` and `turn_left()` |
| 04-06 | `for` loops |
| 07-09 | a loop inside a loop |
| 10-12 | your own commands with `def` |
| 13-15 | variables and arithmetic |
| 16-18 | `while`, and the sensors `wall_ahead()` and `at_goal()` |
| 19-21 | `if` / `else`, mazes, coins |
| 22-24 | lists |
| 25-27 | reading code that is almost right and fixing it |
| 28-30 | longer challenges that mix the earlier ideas |

## Run it locally

You need Python 3 (only to serve the files) and an internet connection (Pyodide and CodeMirror load from a CDN).

```bash
python -m http.server 8000
```

Open http://localhost:8000. Opening `index.html` directly will not work, because browsers block module loading from `file://`.

## Run the tests

Needs Node 22 or newer and Python 3. CI runs on Node 22. The server tests use `node:sqlite`, which Node 22 has. There are no npm packages to install. Python is what runs each level's reference solution.

```bash
npm test
```

The tests check that every level's solution, run as real Python, reaches the goal and matches `solutionActions`, that the starter code does not already win, that walls stop the robot, that errors become friendly messages, and that German and English have the same texts.

## Contributing / adding a level

New levels and translations are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

1. Copy `levels/01.json` to the next free number, `levels/31.json`, and edit it:
   - `map`: rows of text. `#` wall, `.` floor, `S` start, `G` goal, `C` collectible coin (the level is won on `G` with every coin collected). Outside the map counts as a wall.
   - `startDir`: `east`, `north`, `west` or `south`.
   - `commands`: the commands the player may use (`move`, `turn_left`).
   - `sensors` (optional): read-only functions the player may use: `wall_ahead()`, `at_goal()`, `items_left()`. They emit no action, so the server (which only re-plays actions) needs nothing for them.
   - `tools` (optional): the Python the level needs, such as `for`, `while` or `def`. The command panel shows them next to `commands` and `sensors`. All names are in `src/commands.js`.
   - `focus` (optional): the commands that appear for the first time in this level. They are marked "New" and explained.
   - `starterCode`: what is in the editor at the start.
   - `solution`: the solution as Python code (tests only, never shown in the game; no hint may contain it), and `solutionActions`: the same as a list of commands. Both are checked by the tests.
2. Add `"31"` to `levels/index.json`.
3. Add title, goal and three hints (nudges, see CONTRIBUTING) under `levels.31` in both `lang/de.json` and `lang/en.json`.
4. Run `npm test`.

## Project layout

| Path | What |
|---|---|
| `src/engine.js` | Level rules and the automatic level check (no browser code) |
| `src/errors.js` | Python errors to friendly messages |
| `src/commands.js` | The commands in the command panel and how a click adds them to the code |
| `src/pyrunner.js` | Runs the player's code in Pyodide |
| `src/main.js` | Editor, canvas, buttons |
| `src/pet.js` | XP, pet level and rank |
| `server/` | Leaderboard API (Cloudflare Worker) |
| `lang/` | All texts, one file per language |
| `levels/` | One JSON file per level |

## License

MIT, see `LICENSE`.

## Third-party files (vendored, no runtime download)

- `fonts/`: Fredoka and JetBrains Mono (SIL OFL 1.1, via Fontsource)
- `vendor/confetti.browser.js`: canvas-confetti 1.9.4 (ISC)
