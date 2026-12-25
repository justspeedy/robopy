// Apple-style confirmation sheet: native <dialog> (focus trap, Esc), spring motion from the trigger, interruptible.
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Critically damped-ish spring sampled into keyframe progress values (0..1), response in seconds.
function springCurve(damping = 0.86, response = 0.34, span = 1.7, n = 28) {
  const w = (2 * Math.PI) / response, z = damping, pts = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * response * span;
    const wd = w * Math.sqrt(1 - z * z);
    pts.push(1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t)));
  }
  pts[n] = 1;
  return { pts, ms: response * span * 1000 };
}
const SPRING = springCurve();
const SPRING_OUT = springCurve(0.98, 0.18, 2.2, 20); // exit: critically damped, no bounce

export function initSheet({ dialog, trigger, onConfirm }) {
  const cancel = dialog.querySelector("[data-cancel]");
  const ok = dialog.querySelector("[data-ok]");
  let anim = null, closing = false;

  const current = () => {
    const m = new DOMMatrix(getComputedStyle(dialog).transform);
    const o = Number(getComputedStyle(dialog).opacity);
    return { y: m.m42, s: m.a, o };
  };
  function play(from, to, spring = SPRING) {
    // from/to: {y, s, o}; always starts at the live on-screen values (interruptible).
    anim?.cancel();
    if (reduced()) {
      anim = dialog.animate([{ opacity: from.o, transform: "none" }, { opacity: to.o, transform: "none" }], { duration: 160, fill: "forwards", easing: "ease-out" });
      return anim;
    }
    const frames = spring.pts.map((p) => ({
      opacity: from.o + (to.o - from.o) * Math.min(1, p),
      transform: `translateY(${from.y + (to.y - from.y) * p}px) scale(${from.s + (to.s - from.s) * p})`,
    }));
    anim = dialog.animate(frames, { duration: spring.ms, fill: "forwards", easing: "linear" });
    return anim;
  }
  function origin() {
    const r = trigger.getBoundingClientRect();
    const d = dialog.getBoundingClientRect();
    dialog.style.transformOrigin = `${r.left + r.width / 2 - d.left}px ${r.top + r.height / 2 - d.top}px`;
  }
  function open() {
    if (!dialog.open) dialog.showModal();
    closing = false;
    dialog.classList.remove("is-closing");
    origin();
    const from = anim ? current() : { y: 24, s: 0.94, o: 0 };
    play(from, { y: 0, s: 1, o: 1 });
    cancel.focus(); // safe default: the non-destructive choice
  }
  function close(confirmed) {
    if (!dialog.open || closing) { return; }
    closing = true;
    dialog.classList.add("is-closing"); // scrim fades with the sheet
    const a = play(current(), { y: 18, s: 0.96, o: 0 }, SPRING_OUT);
    const done = () => {
      if (!closing) return; // reopened meanwhile
      dialog.close();
      anim = null;
      trigger.focus();
      if (confirmed) onConfirm();
    };
    a.finished.then(done, () => {});
  }
  trigger.addEventListener("click", open);
  cancel.addEventListener("click", () => close(false));
  ok.addEventListener("click", () => close(true));
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(false); }); // Esc
  dialog.addEventListener("click", (e) => { if (e.target === dialog) close(false); }); // scrim
  // Explicit focus trap (Tab / Shift+Tab wrap inside the sheet).
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...dialog.querySelectorAll("button:not([disabled])")];
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); f[0].focus(); }
  });
  // Press feedback on pointer-down for sheet buttons.
  dialog.querySelectorAll(".b").forEach((b) => {
    b.addEventListener("pointerdown", () => b.classList.add("pressed"));
    ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => b.addEventListener(ev, () => b.classList.remove("pressed")));
  });
}
