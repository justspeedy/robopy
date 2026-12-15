// Runs the player's code in Pyodide and records the robot commands; JS replays them.
const CDN = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
const MAX_ACTIONS = 500;
const MAX_TRACE_EVENTS = 50000;

// StepLimit is a BaseException so `except Exception` in player code can't swallow it.
const PY = `
import sys, json
class StepLimit(BaseException): pass
def run_robot(code, names_json, max_actions, max_events):
    actions = []
    events = 0
    def make(n):
        def f():
            if len(actions) >= max_actions: raise StepLimit()
            actions.append({"cmd": n, "line": sys._getframe(1).f_lineno})
        f.__name__ = n
        return f
    g = {"__name__": "__main__"}
    for n in json.loads(names_json): g[n] = make(n)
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

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`cannot load ${src}`));
    document.head.append(s);
  });
}

export async function loadPython() {
  if (run) return;
  await loadScript(`${CDN}pyodide.js`);
  const pyodide = await globalThis.loadPyodide({ indexURL: CDN });
  pyodide.runPython(PY);
  run = pyodide.globals.get("run_robot");
}

// Returns {actions: [{cmd, line}], error: {type, msg, line} | null}
export function runCode(code, commands) {
  return JSON.parse(run(code, JSON.stringify(commands), MAX_ACTIONS, MAX_TRACE_EVENTS));
}
