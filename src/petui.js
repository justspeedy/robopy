// Pet card, XP animation, level-up, evolution dialog, leaderboard and nickname dialogs.
// All texts come from lang/*.json via ctx.tr. Nicknames are only ever set with textContent.
import { STAGES, petLevel, stageFor, xpForLevel, attemptPenalty } from "./pet.js";
import { petSvg, rankSvg, STAGES as ART } from "./pet-art.js";
import { nicknameError } from "./nickname.js";
import { checkName, createAccount, deleteEntry, deleteWithPassword, enabled, getBoard, login, logout, nickErrorKey, submitScore } from "./leaderboard.js";

const stageNo = (id) => Math.max(1, ART.findIndex((s) => s.id === id) + 1);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const restart = (node, cls) => {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
};

// ctx: {tr, progress, save, say(key, params), reduced, focusAfter()}
export function initPet(ctx) {
  const { tr, progress } = ctx;
  const card = document.getElementById("pet");
  const bar = card.querySelector(".xp > i");
  let shownStage = null;
  let nickAsked = false;

  const xp = () => progress.xp ?? 0;

  function fire(opts) {
    if (typeof confetti !== "function") return () => {};
    return confetti.create(opts.canvas, { resize: true, disableForReducedMotion: true });
  }

  // (Re)writes all texts and numbers. Rebuilds the artwork only when the stage changed.
  function render() {
    const pd = document.getElementById("pet-del");
    pd.hidden = !enabled();
    pd.textContent = tr("acc.delete");
    const total = xp();
    const L = petLevel(total);
    const st = stageFor(total);
    const name = tr(`pet.stage.${st.id}`);
    const base = xpForLevel(L);
    const need = xpForLevel(L + 1) - base;
    const into = total - base;
    if (shownStage !== st.id) {
      card.querySelector(".pet-art").innerHTML = petSvg(stageNo(st.id), { label: name });
      shownStage = st.id;
    } else card.querySelector(".pet-art svg")?.setAttribute("aria-label", name);
    card.classList.toggle("is-master", st.id === "master");
    card.querySelector("#pet-name").textContent = name;
    card.querySelector(".lvpill").textContent = tr("pet.lv", { n: L });
    const chip = card.querySelector(".rank-chip");
    chip.replaceChildren();
    if (st.rank) {
      chip.insertAdjacentHTML("beforeend", rankSvg(st.rank, { size: 28 }));
      chip.append(tr(`pet.rank.${st.rank}`));
    } else chip.textContent = tr("pet.noRank");
    const nxt = STAGES.find((s) => s.level > L);
    card.querySelector(".xp-txt").textContent =
      tr("pet.xpLine", { into, need, next: L + 1 }) + " · " + (nxt ? tr("pet.formAt", { name: tr(`pet.stage.${nxt.id}`), lv: nxt.level }) : tr("pet.maxForm"));
    const pb = card.querySelector(".xp");
    pb.setAttribute("aria-label", tr("pet.barLabel"));
    pb.setAttribute("aria-valuemax", need);
    pb.setAttribute("aria-valuenow", into);
    bar.style.width = `${Math.round((into / need) * 100)}%`;
    const rb = document.getElementById("rank");
    rb.querySelector(".txt").textContent = tr("lb.button");
  }

  // Called once after a first solve. oldXp/newXp decide pop, level toast or evolution.
  function reward(gain, oldXp, newXp) {
    const L0 = petLevel(oldXp);
    const L1 = petLevel(newXp);
    const s0 = stageFor(oldXp).id;
    const s1 = stageFor(newXp).id;
    const pop = card.querySelector(".xp-pop");
    pop.textContent = tr("pet.gain", { n: gain });
    restart(pop, "go");
    if (L1 > L0 && !ctx.reduced.matches) {
      bar.style.width = "100%"; // fill the old level first, then start the new one
      setTimeout(render, 650);
    } else render();
    const pet = card.querySelector(".pet");
    if (pet) {
      pet.classList.remove("hop");
      pet.classList.add("is-happy");
      void pet.getBoundingClientRect();
      pet.classList.add("hop");
      setTimeout(() => pet?.classList.remove("is-happy", "hop"), 1300);
    }
    if (L1 > L0) {
      if (s1 !== s0) setTimeout(() => evolve(s1), 900);
      else {
        const toast = card.querySelector(".lvl-toast");
        toast.textContent = tr("pet.levelToast", { n: L1 });
        restart(toast, "go");
        const r = card.getBoundingClientRect();
        fire({ canvas: document.getElementById("confetti") })({
          particleCount: 60, spread: 70, startVelocity: 35, origin: { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight },
          colors: ["#2FD9B5", "#FFC93C", "#5B3DF5"],
        });
      }
    }
  }

  // What to write into the polite status line after a win (null = nothing to add for a replay).
  function statusFor(gain, oldXp, newXp, failed = 0) {
    const L0 = petLevel(oldXp);
    const L1 = petLevel(newXp);
    if (L1 > L0 && stageFor(oldXp).id !== stageFor(newXp).id) {
      const [title, text] = [tr(`pet.evo.${stageFor(newXp).id}.0`), tr(`pet.evo.${stageFor(newXp).id}.1`)];
      return { key: "status.winEvo", params: { title, text } };
    }
    if (L1 > L0) return { key: "status.winLevel", params: { n: L1 } };
    const params = { n: gain, left: xpForLevel(L1 + 1) - newXp, next: L1 + 1, p: attemptPenalty(failed), f: failed };
    return { key: params.p ? (failed === 1 ? "status.winGainPen1" : "status.winGainPen") : "status.winGain", params };
  }

  // ---- evolution dialog ----
  let evo;
  function evolve(toId) {
    if (!evo) {
      evo = document.createElement("dialog");
      evo.className = "pdlg evo";
      evo.setAttribute("aria-labelledby", "evo-t");
      evo.innerHTML =
        '<canvas class="evo-confetti" aria-hidden="true" style="position:fixed;inset:0;width:100%;height:100%;pointer-events:none"></canvas>' +
        '<div class="in"><div class="evo-stage"><div class="glow"></div><span class="ring"></span><span class="ring two"></span><div class="evo-old"></div><div class="evo-new"></div><div class="evo-flash"></div></div>' +
        '<div class="txt-in"><h2 id="evo-t"></h2><p id="evo-p"></p><span class="new-rank" id="evo-r"></span></div>' +
        '<div class="row-btns" style="justify-content:center"><button class="b run" id="evo-ok" type="button"></button></div></div>';
      document.body.append(evo);
      evo.querySelector("#evo-ok").onclick = () => evo.close();
      evo.addEventListener("close", () => ctx.focusAfter()?.focus());
    }
    const toNo = stageNo(toId);
    evo.className = toId === "master" ? "pdlg evo master" : "pdlg evo";
    evo.querySelector(".evo-old").innerHTML = petSvg(toNo - 1, { label: "" }).replace('class="pet', 'class="pet wobble');
    evo.querySelector(".evo-new").innerHTML = petSvg(toNo, { mood: "happy", label: tr(`pet.stage.${toId}`) });
    evo.querySelector("#evo-t").textContent = tr(`pet.evo.${toId}.0`);
    evo.querySelector("#evo-p").textContent = tr(`pet.evo.${toId}.1`);
    const rk = STAGES.find((s) => s.id === toId).rank;
    const rankBox = evo.querySelector("#evo-r");
    rankBox.replaceChildren();
    if (rk) {
      rankBox.insertAdjacentHTML("beforeend", rankSvg(rk, { size: 32 }));
      rankBox.append(el("span", "", tr("pet.newRank", { rank: tr(`pet.rank.${rk}`) })));
    }
    evo.querySelector("#evo-ok").textContent = tr("pet.awesome");
    if (!evo.open) evo.showModal();
    void evo.offsetWidth;
    evo.classList.add("play");
    evo.querySelector("#evo-ok").focus();
    if (ctx.reduced.matches) return;
    const f = fire({ canvas: evo.querySelector(".evo-confetti") });
    const master = toId === "master";
    const colors = master ? ["#2FD9B5", "#FFC93C", "#5B3DF5", "#DDD5FF"] : ["#2FD9B5", "#FFC93C", "#5B3DF5"];
    const n = master ? 80 : 70;
    setTimeout(() => {
      f({ particleCount: n, angle: 60, spread: 70, origin: { x: 0, y: 0.8 }, colors });
      f({ particleCount: n, angle: 120, spread: 70, origin: { x: 1, y: 0.8 }, colors });
      if (toId === "legend") setTimeout(() => f({ particleCount: 160, spread: 120, origin: { y: 0.5 }, colors, scalar: 1.2 }), 500);
      if (master) setTimeout(() => f({ particleCount: 220, spread: 130, origin: { y: 0.5 }, colors, scalar: 1.2 }), 500);
    }, 1050);
  }

  // ---- server sync (fire and forget) ----
  async function sync() {
    if (!enabled() || !progress.nickname || !progress.token || !progress.solvedActions) return;
    const r = await submitScore(progress.nickname, progress.token, progress.solvedActions);
    progress.syncPending = !r.ok && r.error !== "bad_token";
    // session expired or ended elsewhere: drop it so the player can log in again from the ranking
    if (r.error === "bad_token") {
      delete progress.nickname;
      delete progress.token;
      nickAsked = false;
    }
    ctx.save();
  }

  // ---- dialogs ----
  function dialog(cls, title) {
    const d = document.createElement("dialog");
    d.className = `pdlg ${cls}`;
    const id = `dlg-${Math.random().toString(36).slice(2, 7)}`;
    d.setAttribute("aria-labelledby", id);
    const inner = el("div", "in");
    const x = el("button", "b x", "×");
    x.type = "button";
    x.setAttribute("aria-label", tr("lb.close"));
    x.onclick = () => d.close();
    inner.append(x);
    const h = el("h2", "", title);
    h.id = id;
    inner.append(h);
    d.append(inner);
    d.addEventListener("click", (e) => e.target === d && d.close());
    d.addEventListener("close", () => d.remove());
    document.body.append(d);
    return { d, inner, h };
  }

  // Password strength hint: length only, no composition rules.
  const strength = (pw) => (!pw ? "" : pw.length < 10 ? "pwShort" : pw.length < 14 ? "pwOk" : "pwGood");

  // After login: take over the account, restore XP and solved levels from the server.
  function restore(r) {
    progress.nickname = r.nickname;
    progress.token = r.token;
    progress.xpAwarded = progress.xpAwarded ?? {};
    for (const [id, gain] of Object.entries(r.solved ?? {})) {
      progress.xpAwarded[id] = Math.max(progress.xpAwarded[id] ?? 0, gain);
      progress.solved = progress.solved ?? [];
      if (!progress.solved.includes(id)) progress.solved.push(id);
    }
    const sum = Object.values(progress.xpAwarded).reduce((x, y) => x + y, 0);
    progress.xp = Math.max(progress.xp ?? 0, r.xp ?? 0, sum);
    progress.syncPending = true;
    ctx.save();
    render();
    sync();
  }

  function nicknameDialog(then) {
    const { d, inner, h } = dialog("nick", tr("nick.title"));
    const art = el("div");
    art.style.cssText = "width:96px;margin:0 auto -.2rem";
    art.innerHTML = petSvg(2, { mood: "happy", label: "" });
    art.setAttribute("aria-hidden", "true");
    inner.insertBefore(art, h);
    h.style.textAlign = "center";
    const body = el("p", "", tr("nick.body"));
    body.style.textAlign = "center";
    let mode = "new"; // "new" = create account, "login" = already have one
    const form = el("form", "field");
    const label = el("label", "", tr("nick.label"));
    label.htmlFor = "nick-in";
    const input = el("input");
    Object.assign(input, { id: "nick-in", maxLength: 16, autocomplete: "username" });
    input.setAttribute("autocapitalize", "off");
    input.spellcheck = false;
    const hint = el("p", "fhint", tr("nick.hint"));
    hint.id = "nick-h";
    const avail = el("p", "fhint");
    avail.id = "nick-a";
    avail.setAttribute("role", "status");
    const pwLabel = el("label", "", tr("nick.pwLabel"));
    pwLabel.htmlFor = "nick-pw";
    pwLabel.style.marginTop = ".6rem";
    const pw = el("input");
    Object.assign(pw, { id: "nick-pw", type: "password", maxLength: 128, autocomplete: "new-password" });
    const pwHint = el("p", "fhint", tr("nick.pwHint"));
    pwHint.id = "nick-ph";
    const warn = el("p", "fhint", tr("nick.noRecovery"));
    warn.id = "nick-w";
    warn.style.cssText = "font-weight:700;color:var(--ink)";
    const priv = el("p", "fhint", tr("nick.privacy"));
    priv.id = "nick-p";
    priv.style.fontSize = ".85rem";
    const err = el("p", "err");
    err.id = "nick-e";
    err.setAttribute("role", "alert");
    input.setAttribute("aria-describedby", "nick-h nick-a");
    pw.setAttribute("aria-describedby", "nick-ph nick-w");
    const row = el("div", "row-btns");
    const join = el("button", "b run", tr("nick.join"));
    join.type = "submit";
    const later = el("button", "b", tr("nick.later"));
    later.type = "button";
    row.append(join, later);
    const swap = el("button", "b", tr("nick.haveAccount"));
    swap.type = "button";
    swap.style.marginTop = ".6rem";
    form.append(label, input, hint, avail, pwLabel, pw, pwHint, warn, priv, err, row, swap);
    inner.append(body, form);
    const clear = () => {
      err.textContent = "";
      input.removeAttribute("aria-invalid");
      pw.removeAttribute("aria-invalid");
    };
    const fail = (key, field = input) => {
      err.textContent = tr(key);
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", `${field === pw ? "nick-ph nick-w" : "nick-h nick-a"} nick-e`);
    };
    const setMode = (m) => {
      mode = m;
      clear();
      avail.textContent = "";
      const nw = m === "new";
      h.textContent = tr(nw ? "nick.title" : "nick.loginTitle");
      body.textContent = tr(nw ? "nick.body" : "nick.loginBody");
      join.textContent = tr(nw ? "nick.join" : "nick.login");
      swap.textContent = tr(nw ? "nick.haveAccount" : "nick.newAccount");
      pw.autocomplete = nw ? "new-password" : "current-password";
      for (const n of [hint, pwHint, warn, priv]) n.hidden = !nw;
      pwHint.textContent = tr("nick.pwHint");
    };
    swap.onclick = () => setMode(mode === "new" ? "login" : "new");
    later.onclick = () => {
      d.close();
      then();
    };
    // Is the name free? Asked as soon as the player leaves the field, before they think up a password.
    let checking = 0;
    input.onblur = async () => {
      const nick = input.value.trim();
      if (mode !== "new" || !nick || nicknameError(nick)) return;
      const mine = ++checking;
      const r = await checkName(nick);
      if (mine !== checking || !r.ok) return;
      if (r.available) {
        avail.textContent = tr("nick.free");
        clear();
      } else fail(nickErrorKey(r.reason));
    };
    input.oninput = () => {
      checking++;
      avail.textContent = "";
      clear();
    };
    pw.oninput = () => {
      clear();
      if (mode === "new") pwHint.textContent = pw.value ? tr(`nick.${strength(pw.value)}`) : tr("nick.pwHint");
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      clear();
      const nick = input.value.trim();
      const pass = pw.value;
      const bad = nicknameError(nick);
      if (bad) return fail(bad === "nickname_blocked" ? "nick.blocked" : nick.length < 3 ? "nick.short" : "nick.chars");
      if (mode === "new" ? pass.length < 10 : !pass) return fail(mode === "new" ? "nick.pwShort" : "nick.badLogin", pw);
      join.disabled = true;
      const r = mode === "new" ? await createAccount(nick, pass, progress.solvedActions ?? {}) : await login(nick, pass);
      join.disabled = false;
      pw.value = ""; // the password lives only in this field, never in storage
      if (!r.ok) return fail(nickErrorKey(r.error), ["bad_password", "weak_password", "bad_login", "bad_request", "rate_limited"].includes(r.error) ? pw : input);
      if (mode === "new") {
        progress.nickname = r.nickname ?? nick;
        progress.token = r.token;
        progress.syncPending = false;
        ctx.save();
      } else restore(r);
      d.close();
      then();
    };
    d.showModal();
    input.focus();
  }

  function boardDialog() {
    const { d, inner } = dialog("lbdlg", tr("lb.title"));
    inner.append(el("p", "lb-sub", tr("lb.sub")));
    const body = el("div");
    inner.append(body);
    const load = async () => {
      body.replaceChildren();
      const busy = el("div", "lb-scroll");
      busy.setAttribute("aria-busy", "true");
      busy.innerHTML = '<table class="lb skel"><tbody>' + '<tr><td><span></span></td><td><span></span></td><td><span></span></td></tr>'.repeat(6) + "</tbody></table>";
      const status = el("p", "lb-note", tr("lb.loading"));
      status.setAttribute("role", "status");
      body.append(busy, status);
      const r = await getBoard();
      if (!d.isConnected) return;
      body.replaceChildren();
      if (!r.ok) return body.append(errorBox(load));
      body.append(...tableBlock(r.entries ?? []));
    };
    const errorBox = (retry) => {
      const box = el("div", "lb-scroll");
      box.style.cssText = "padding:1.2rem;text-align:center";
      const art = el("div");
      art.style.cssText = "width:110px;margin:0 auto";
      art.innerHTML = petSvg(2, { mood: "happy", label: "" });
      art.setAttribute("aria-hidden", "true");
      const p1 = el("p", "", tr("lb.error"));
      p1.style.fontWeight = "700";
      const p2 = el("p", "lb-note", tr("lb.errorSafe"));
      const b = el("button", "b run", tr("lb.retry"));
      b.type = "button";
      b.style.marginTop = ".5rem";
      b.onclick = retry;
      box.append(art, p1, p2, b);
      return box;
    };
    const tableBlock = (entries) => {
      if (!entries.length) {
        const box = el("div", "lb-scroll");
        box.style.cssText = "padding:1.2rem;text-align:center";
        const art = el("div");
        art.style.cssText = "width:110px;margin:0 auto";
        art.innerHTML = petSvg(1, { label: "" });
        art.setAttribute("aria-hidden", "true");
        box.append(art, el("p", "", tr("lb.empty")));
        return [box, footer(null)];
      }
      const me = (progress.nickname ?? "").toLowerCase();
      const scroll = el("div", "lb-scroll");
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", tr("lb.regionLabel"));
      const table = el("table", "lb");
      table.append(el("caption", "", tr("lb.caption")));
      const head = table.createTHead().insertRow();
      for (const [key, cls] of [["#", "num"], ["lb.colPet", "sr"], ["lb.colPlayer", ""], ["lb.colLevel", "lvcell"], ["lb.colRank", ""], ["lb.colXp", "num"]]) {
        const th = el("th", cls === "sr" ? "" : cls, key === "#" ? "#" : "");
        th.scope = "col";
        if (key !== "#") {
          const t = tr(key);
          if (cls === "sr") th.append(el("span", "sr-only", t));
          else th.textContent = t;
        }
        head.append(th);
      }
      const tb = table.createTBody();
      let mine = null;
      for (const e of entries) {
        const own = String(e.nickname).toLowerCase() === me;
        if (own) mine = e;
        const row = tb.insertRow();
        if (own) {
          row.className = "me";
          row.setAttribute("aria-current", "true");
        }
        const pos = row.insertCell();
        pos.append(el("span", `pos${e.position <= 3 ? ` p${e.position}` : ""}`, String(e.position)));
        const av = row.insertCell();
        const avBox = el("div", "av");
        avBox.setAttribute("aria-hidden", "true");
        avBox.innerHTML = petSvg(stageNo(e.stage), { label: "" });
        av.append(avBox);
        const nc = row.insertCell();
        const nick = el("span", "nick", String(e.nickname));
        nick.title = String(e.nickname);
        nc.append(nick);
        if (own) nc.append(el("span", "you", tr("lb.you")));
        row.insertCell().append(el("span", "lv", tr("pet.lv", { n: e.level })));
        row.cells[3].className = "lvcell";
        const rc = row.insertCell();
        const rk = el("span", "rk");
        if (e.rank && ["bronze", "silver", "gold", "diamond", "master"].includes(e.rank)) {
          rk.insertAdjacentHTML("beforeend", rankSvg(e.rank, { size: 28 }));
          rk.append(el("span", "rk-t", tr(`pet.rank.${e.rank}`)));
        } else rk.append(el("span", "rk-t", "–"));
        rc.append(rk);
        const xc = row.insertCell();
        xc.className = "num";
        xc.textContent = String(e.xp);
      }
      return [scroll.appendChild(table) && scroll, footer(mine)];
    };
    const footer = (mine) => {
      const wrap = el("div");
      if (progress.nickname) {
        const line = el("p", "lb-me");
        const pos = mine ? `#${mine.position} · ` : "";
        line.append(el("span", "", tr("lb.youLine", { pos, nick: progress.nickname })), el("span", "", String(xp())));
        wrap.append(line);
      }
      wrap.append(el("p", "lb-note", tr("lb.note")));
      const row = el("div", "row-btns");
      if (!progress.nickname) {
        const j = el("button", "b run", tr("lb.join"));
        j.type = "button";
        j.onclick = () => {
          d.close();
          nicknameDialog(boardDialog);
        };
        row.append(j);
      } else {
        const del = el("button", "b", tr("lb.delete"));
        del.type = "button";
        del.onclick = () => {
          d.close();
          deleteDialog();
        };
        const out = el("button", "b", tr("lb.logout"));
        out.type = "button";
        out.onclick = async () => {
          out.disabled = true;
          await logout(progress.token); // best effort: the token is dropped here either way
          delete progress.nickname;
          delete progress.token;
          delete progress.syncPending;
          ctx.save();
          nickAsked = true;
          d.close();
        };
        row.append(out, del);
      }
      wrap.append(row);
      return wrap;
    };
    d.showModal();
    load();
  }

  // Delete my entry, reachable from the main screen at any time. With a valid session one confirmation is enough,
  // otherwise (logged out, expired, other device) nickname + password are asked. Pet and XP on this device stay.
  function deleteDialog() {
    if (!enabled()) return;
    const { d, inner, h } = dialog("deldlg", tr("acc.title"));
    const body = el("p", "", tr("acc.body"));
    const form = el("form", "field");
    const label = el("label", "", tr("nick.label"));
    label.htmlFor = "del-nick";
    const nick = el("input");
    Object.assign(nick, { id: "del-nick", maxLength: 16, autocomplete: "username", value: progress.nickname ?? "" });
    nick.setAttribute("autocapitalize", "off");
    nick.spellcheck = false;
    const pwLabel = el("label", "", tr("nick.pwLabel"));
    pwLabel.htmlFor = "del-pw";
    pwLabel.style.marginTop = ".6rem";
    const pw = el("input");
    Object.assign(pw, { id: "del-pw", type: "password", maxLength: 128, autocomplete: "current-password" });
    const err = el("p", "err");
    err.id = "del-e";
    err.setAttribute("role", "alert");
    const row = el("div", "row-btns");
    const go = el("button", "b danger", tr("acc.confirm"));
    go.type = "submit";
    const cancel = el("button", "b", tr("acc.cancel"));
    cancel.type = "button";
    cancel.onclick = () => d.close();
    row.append(go, cancel);
    let viaToken = !!(progress.nickname && progress.token);
    const showFields = (on) => {
      for (const n of [label, nick, pwLabel, pw]) n.hidden = !on;
    };
    const fail = (key, field) => {
      err.textContent = tr(key);
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", "del-e");
    };
    // a signed-in player only confirms; the nickname is shown in the text
    if (viaToken) {
      body.textContent = tr("acc.bodyIn").replace("{nick}", progress.nickname);
      showFields(false);
    } else form.prepend(el("p", "fhint", tr("acc.needPw")));
    form.append(label, nick, pwLabel, pw, err, row);
    inner.append(body, form);
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.textContent = "";
      nick.removeAttribute("aria-invalid");
      pw.removeAttribute("aria-invalid");
      const who = viaToken ? progress.nickname : nick.value.trim();
      if (!viaToken) {
        if (nicknameError(who) === "bad_nickname") return fail("nick.chars", nick);
        if (!pw.value) return fail("nick.badLogin", pw);
      }
      go.disabled = true;
      const r = viaToken ? await deleteEntry(who, progress.token) : await deleteWithPassword(who, pw.value);
      go.disabled = false;
      pw.value = ""; // never kept
      if (!r.ok && viaToken && r.error === "bad_token") {
        // session ended or expired: ask for the password instead
        viaToken = false;
        showFields(true);
        nick.value = who;
        body.textContent = tr("acc.body");
        err.textContent = tr("acc.expired");
        pw.focus();
        return;
      }
      if (!r.ok) {
        const pwErr = ["bad_login", "bad_request", "rate_limited"].includes(r.error);
        return fail(r.error === "bad_login" || r.error === "bad_request" ? "nick.badLogin" : r.error === "rate_limited" ? "nick.tooMany" : "acc.fail", pwErr ? pw : nick);
      }
      // gone for good: forget the account on this device when it was the same one, keep pet and XP
      if ((progress.nickname ?? "").toLowerCase() === who.toLowerCase()) {
        delete progress.nickname;
        delete progress.token;
        delete progress.syncPending;
        ctx.save();
      }
      nickAsked = true;
      inner.replaceChildren();
      const x = el("h2", "", tr("acc.doneTitle"));
      const ok = el("p", "", tr("acc.done"));
      ok.setAttribute("role", "status");
      const close = el("button", "b run", tr("acc.ok"));
      close.type = "button";
      close.onclick = () => d.close();
      inner.append(x, ok, close);
      close.focus();
    };
    d.showModal();
    (viaToken ? go : nick).focus();
  }

  function openRanking() {
    if (!enabled()) return;
    if (!progress.nickname && !nickAsked && Object.keys(progress.solvedActions ?? {}).length) {
      nickAsked = true;
      nicknameDialog(boardDialog);
    } else boardDialog();
  }

  const rb = document.getElementById("rank");
  rb.hidden = !enabled();
  rb.onclick = openRanking;
  document.getElementById("pet-del").onclick = deleteDialog;
  render();
  if (progress.syncPending) sync();
  return { render, reward, statusFor, sync };
}
