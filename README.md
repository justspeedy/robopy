# RoboPy

Learn Python by steering a small robot with real code. It runs in your browser: no install, no account.

**Play now:** https://robopy.pages.dev

RoboPy is a working name.

## What you get

- Write Python, press Run (or Ctrl+Enter), watch the robot walk step by step. The line that runs right now is highlighted.
- Friendly errors: a typo like `moev()` gives "There's no command `moev`. Did you mean `move`?"
- Three hints per level, nudges only: the concept, a small example from another situation, the structure with blanks. The solution is never shown.
- German and English. Progress is saved in your browser (localStorage).
- Works with the keyboard alone.

Status: prototype with six levels.

## Run it locally

You need Python 3 (only to serve the files) and an internet connection (Pyodide and CodeMirror load from a CDN).

```bash
python -m http.server 8000
```

Open http://localhost:8000. Opening `index.html` directly will not work, because browsers block module loading from `file://`.

## Run the tests

Needs Node 18 or newer. No dependencies to install.

```bash
npm test
```

The tests check that every level can be solved, that walls stop the robot, that errors become friendly messages, and that German and English have the same texts.

## Contributing / adding a level

New levels and translations are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

1. Copy `levels/01.json` to the next free number, for example `levels/07.json`, and edit it:
   - `map`: rows of text. `#` wall, `.` floor, `S` start, `G` goal, `C` collectible coin (the level is won on `G` with every coin collected). Outside the map counts as a wall.
   - `startDir`: `east`, `north`, `west` or `south`.
   - `commands`: the commands the player may use (`move`, `turn_left`).
   - `sensors` (optional): read-only functions the player may use: `wall_ahead()`, `at_goal()`, `items_left()`. They emit no action, so the server (which only re-plays actions) needs nothing for them.
   - `starterCode`: what is in the editor at the start.
   - `solution`: the solution as Python code (tests only, never shown in the game; no hint may contain it), and `solutionActions`: the same as a list of commands. Both are checked by the tests.
2. Add `"07"` to `levels/index.json`.
3. Add title, goal and three hints (nudges, see CONTRIBUTING) under `levels.07` in both `lang/de.json` and `lang/en.json`.
4. Run `npm test`.

## Project layout

| Path | What |
|---|---|
| `src/engine.js` | Level rules and the automatic level check (no browser code) |
| `src/errors.js` | Python errors to friendly messages |
| `src/pyrunner.js` | Runs the player's code in Pyodide |
| `src/main.js` | Editor, canvas, buttons |
| `lang/` | All texts, one file per language |
| `levels/` | One JSON file per level |

## License

MIT, see `LICENSE`.

## Third-party files (vendored, no runtime download)

- `fonts/`: Fredoka and JetBrains Mono (SIL OFL 1.1, via Fontsource)
- `vendor/confetti.browser.js`: canvas-confetti 1.9.4 (ISC)
