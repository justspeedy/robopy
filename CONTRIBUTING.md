# Contributing to RoboPy

Thanks for helping! New levels, better hints and translations are the most useful things.

## Run it locally

```bash
python -m http.server 8000
```

Open http://localhost:8000 (needs internet, Pyodide and CodeMirror load from a CDN). No build step, no dependencies.

## Add a level

1. Copy the newest `levels/NN.json` to the next number and edit `map`, `startDir`, `commands`, `starterCode`, `solution` (Python code) and `solutionActions` (the same as a list of commands). Field details are in the README.
2. Add the number to `levels/index.json`.
3. Add `title`, `goal` and exactly 3 `hints` under `levels.NN` in every supported language file in `lang/`. Hint 3 is the solution code and must equal `solution`.
4. Run `npm test` (Node 18 or newer). It runs your solution as real Python through the game engine and checks that the robot ends on the goal, and that all supported languages have the same keys.

## Level rules

- One new concept per level.
- A 12-year-old should not get stuck without help: hint 1 nudges, hint 2 shows most of the idea, hint 3 is the solution.
- A level should take 1 to 3 minutes.
- Write plain, friendly texts in all supported languages.

## Pull requests

Keep them small, one topic each. `npm test` must pass. By contributing you agree that your work is under the MIT license.
