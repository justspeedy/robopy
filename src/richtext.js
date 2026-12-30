// Texts in lang/*.json mark code with backticks: `move()`. Code with line breaks becomes a block, so Python keeps its indentation.
export function parseText(text) {
  return String(text).split("`").map((part, i) => ({ text: part, code: i % 2 === 1, block: i % 2 === 1 && part.includes("\n") })).filter((p) => p.text !== "");
}

export function renderText(el, text) {
  el.replaceChildren(...parseText(text).map((p) => {
    if (!p.code) return document.createTextNode(p.text);
    const node = document.createElement(p.block ? "pre" : "code");
    if (!p.block) node.className = "code-chip";
    node.textContent = p.text;
    return node;
  }));
}
