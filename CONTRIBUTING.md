# Contributing to RoboPy

Thanks for helping! New levels, better hints and translations are the most useful things.

## Run it locally

```bash
python -m http.server 8000
```

Open http://localhost:8000 (needs internet, Pyodide and CodeMirror load from a CDN). No build step, no dependencies.

## Add a level

1. Copy the newest `levels/NN.json` to the next number and edit `map`, `startDir`, `commands`, `tools`, `focus`, `starterCode`, `solution` (Python code) and `solutionActions` (the same as a list of commands). Field details are in the README.
2. Add the number to `levels/index.json`.
3. Add `title`, `goal` and exactly 3 `hints` under `levels.NN` in **both** `lang/de.json` and `lang/en.json`. Hints are nudges, never the answer (see the hint rule below). `solution` is for the tests only and is never shown in the game.
4. Run `npm test` (Node 22 or newer, and Python 3). It runs your solution as real Python through the game engine and checks that the robot ends on the goal, and that DE and EN have the same keys.

## Level rules

- One new concept per level.
- Hint rule (the player should learn it, not copy it): hint 1 names the concept that applies, hint 2 shows a small example from a DIFFERENT situation, hint 3 shows the structure with blanks (`___`). No hint may contain the solution; a test checks this. After the tutorial (levels 01-06) the starter code is just a comment and the goal text does not say what to change.
- `tools` lists all the Python the solution needs, `focus` only what no earlier level used. Tests check both. New Python needs an entry in `src/commands.js` and a one-line explanation under `commands` in every language file.
- Put code in goals, hints and explanations between backticks: `` `move()` ``. The game highlights it. Code with line breaks is shown as a block and keeps its indentation.
- A level should take 1 to 3 minutes.
- Write plain, friendly texts in German and English.

## Add a translation

English and German live in `lang/en.json` and `lang/de.json`. They must use the same keys. `npm test` checks that, including a title, a goal and 3 hints on every level.

To add a language, copy `lang/en.json` to `lang/<code>.json` and translate the values. Leave the keys and the code between backticks as they are. Add the code to `LANGS` in `src/i18n.js` (the language button already cycles that list). Then include the new file in the key check in `tests/engine.test.js`. Until you do, that test only compares German and English.

## Pull requests

Keep them small, one topic each. `npm test` must pass. By contributing you agree that your work is under the MIT license.
