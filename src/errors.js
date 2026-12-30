// Turns a Python error {type, msg, line} into {key, params} for the language file.
export function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

export function suggest(name, candidates) {
  const limit = Math.max(2, Math.floor(name.length / 3));
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = distance(name.toLowerCase(), c);
    if (d <= limit && d < bestD) [best, bestD] = [c, d];
  }
  return best;
}

export function friendlyError(err, commands) {
  const line = err.line ?? "?";
  const name = /name '(.+?)' is not defined/.exec(err.msg)?.[1];
  if (err.type === "NameError" && name === "___") return { key: "err.blank", params: { line } };
  if (err.type === "NameError" && name) {
    const guess = suggest(name, commands);
    return guess
      ? { key: "err.nameGuess", params: { name, guess, line } }
      : { key: "err.name", params: { name, line } };
  }
  const opener = /^expected an indented block after .* on line (\d+)/.exec(err.msg)?.[1];
  if (opener) return { key: "err.body", params: { line: Number(opener) } };
  if (err.type === "IndentationError") return { key: "err.indent", params: { line } };
  if (err.type === "SyntaxError") return { key: "err.syntax", params: { line } };
  if (err.type === "StepLimit") return { key: "err.loop", params: { line } };
  const fn = /^(\w+)\(\) takes/.exec(err.msg)?.[1];
  if (err.type === "TypeError" && fn) return { key: "err.args", params: { name: fn, line } };
  return { key: "err.generic", params: { type: err.type, msg: err.msg, line } };
}
