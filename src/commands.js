// The commands a level can list in its command panel. No DOM: shared by the browser and the tests.
// code: what the chip shows. insert: what a click adds (default: code). ___ marks a blank the player fills in.
// inline: goes in at the cursor (part of a line). Everything else gets its own line.
export const COMMANDS = {
  move: { code: "move()" },
  turn_left: { code: "turn_left()" },
  wall_ahead: { code: "wall_ahead()", inline: true },
  at_goal: { code: "at_goal()", inline: true },
  items_left: { code: "items_left()", inline: true },
  for: { code: "for i in range(3):", insert: "for i in range(___):\n    " },
  def: { code: "def name():", insert: "def ___():\n    " },
  var: { code: "n = 3", insert: "n = ___" },
  math: { code: "n * 2", inline: true },
  count: { code: "n = n + 1" },
  while: { code: "while ...:", insert: "while ___:\n    " },
  not: { code: "not", insert: "not ", inline: true },
  if: { code: "if ...: else:", insert: "if ___:\n    \nelse:\n    " },
  compare: { code: "> 0", insert: " > 0", inline: true },
  list: { code: "for n in [2, 4]:", insert: "for n in [___]:\n    " },
  index: { code: "lst[0]", inline: true },
  len: { code: "len(lst)", insert: "len(___)", inline: true },
  append: { code: "lst.append(5)", insert: "___.append(___)" },
  for_range: { code: "for n in range(1, 4):", insert: "for n in range(1, ___):\n    " },
};

export const levelCommands = (level) => [...(level.commands ?? []), ...(level.sensors ?? []), ...(level.tools ?? [])];

const BLANK = "___";
const INDENT = "    ";
const isBlank = (line) => line.trim() === "";
const isComment = (line) => line.trimStart().startsWith("#");

// Where a command goes when the player clicks its chip. sel is {from, to} in doc.
// Returns the text change and the new selection (on the first ___ if there is one).
export function insertCommand(doc, sel, id) {
  const { code, insert = code, inline } = COMMANDS[id];
  const lineStart = doc.lastIndexOf("\n", sel.to - 1) + 1;
  const lineEnd = (doc + "\n").indexOf("\n", sel.to);
  const line = doc.slice(lineStart, lineEnd);

  if (inline && !isComment(line)) return place(sel.from, sel.to, insert);

  const indented = (indent) => insert.trimStart().split("\n").map((l) => indent + l).join("\n");
  if (isBlank(line)) return place(lineStart, lineEnd, indented(line));

  const opensBlock = !isComment(line) && /:\s*(#.*)?$/.test(line);
  const text = indented(line.match(/^\s*/)[0] + (opensBlock ? INDENT : ""));
  if (lineEnd < doc.length) {
    const nextEnd = (doc + "\n").indexOf("\n", lineEnd + 1);
    const nextIsBlank = isBlank(doc.slice(lineEnd + 1, nextEnd));
    // use the empty line a template left behind instead of adding another one
    if (nextIsBlank && (opensBlock || nextEnd === doc.length)) return place(lineEnd + 1, nextEnd, text);
  }
  return place(lineEnd, lineEnd, "\n" + text);
}

function place(from, to, insert) {
  const at = insert.indexOf(BLANK);
  const anchor = from + (at < 0 ? insert.length : at);
  return { changes: { from, to, insert }, selection: { anchor, head: at < 0 ? anchor : anchor + BLANK.length } };
}
