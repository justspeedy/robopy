// Runs the player's code in Pyodide. Commands drive a live JS robot (so sensors like wall_ahead() can answer) and are recorded; JS replays them.
import { createRobot, MAX_ACTIONS } from "./engine.js";
// SRI for the pinned pyodide.js (v0.27.7); bump together with CDN.
const PYODIDE_SRI = "sha384-90so5tCKvl0xs9agU29IMKlAVzhfzFX7QO//YxQkRhJG58bBZrFN+2ZTRB026X5X";
const CDN = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
const MAX_TRACE_EVENTS = 50000;

// StepLimit is a BaseException so `except Exception` in player code can't swallow it.
export const PY = `
import sys, json
class StepLimit(BaseException): pass
class Bumped(BaseException): pass  # the robot hit a wall: the run ends there, like the replay
def run_robot(code, names_json, sensors_json, max_actions, max_events, step, sense):
    actions = []
    events = 0
    def make(n):
        def f():
            if len(actions) >= max_actions: raise StepLimit()
            actions.append({"cmd": n, "line": sys._getframe(1).f_lineno})
            if step(n): raise Bumped()
        f.__name__ = n
        return f
    def make_sensor(n):
        def f(): return sense(n)
        f.__name__ = n
        return f
    g = {"__name__": "__main__"}
    for n in json.loads(names_json): g[n] = make(n)
    for n in json.loads(sensors_json): g[n] = make_sensor(n)
    def tracer(frame, event, arg):
        nonlocal events
        if frame.f_code.co_filename != "<robot>": return None
        events += 1
        if events > max_events: raise StepLimit()
        return tracer
    err = None
    try:
        compiled = compile(code, "<robot>", "exec")
        sys.settrace(tracer)
        try:
            exec(compiled, g)
        finally:
            sys.settrace(None)
    except Bumped:
        pass
    except BaseException as e:
        line = getattr(e, "lineno", None) if isinstance(e, SyntaxError) else None
        tb = e.__traceback__
        while tb:
            if tb.tb_frame.f_code.co_filename == "<robot>": line = tb.tb_lineno
            tb = tb.tb_next
        err = {"type": type(e).__name__, "msg": str(e), "line": line}
    return json.dumps({"actions": actions, "error": err})
`;

let run = null;

function loadScript(src, integrity) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    if (integrity) { s.integrity = integrity; s.crossOrigin = "anonymous"; }
    s.onload = resolve;
    s.onerror = () => reject(new Error(`cannot load ${src}`));
    document.head.append(s);
  });
}

export async function loadPython() {
  if (run) return;
  await loadScript(`${CDN}pyodide.js`, PYODIDE_SRI);
  const pyodide = await globalThis.loadPyodide({ indexURL: CDN });
  pyodide.runPython(PY);
  run = pyodide.globals.get("run_robot");
}

// Returns {actions: [{cmd, line}], error: {type, msg, line} | null}
export function runCode(code, level) {
  const robot = createRobot(level);
  const step = (name) => !!(name === "move" ? robot.move() : robot.turnLeft()).bump;
  const sense = (name) => ({ wall_ahead: robot.wallAhead, at_goal: robot.atGoal, items_left: robot.itemsLeft })[name]();
  const names = JSON.stringify(level.commands ?? []);
  return JSON.parse(run(code, names, JSON.stringify(level.sensors ?? []), MAX_ACTIONS, MAX_TRACE_EVENTS, step, sense));
}
