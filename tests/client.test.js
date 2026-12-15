import test from "node:test";
import assert from "node:assert/strict";
import { deleteEntry, getBoard, nickErrorKey, submitScore } from "../src/leaderboard.js";

const fakeFetch = (status, body) => async (url, opts) => ({ ok: status < 400, status, json: async () => body, url, opts });

test("leaderboard client: success, error code and network failure never throw", async () => {
  assert.deepEqual(await getBoard(fakeFetch(200, { entries: [] })), { ok: true, entries: [] });
  assert.deepEqual(await getBoard(fakeFetch(429, { error: "rate_limited" })), { ok: false, status: 429, error: "rate_limited" });
  const down = async () => { throw new TypeError("offline"); };
  assert.deepEqual(await submitScore("Pip_1", null, {}, down), { ok: false, status: 0, error: "network" });
  assert.deepEqual(await deleteEntry("Pip_1", "t", down), { ok: false, status: 0, error: "network" });
});

test("leaderboard client: POST sends JSON, token only when present", async () => {
  let seen;
  const spy = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => ({}) }; };
  await submitScore("Pip_1", null, { "01": { actions: ["move"], hints: 0 } }, spy);
  assert.equal(seen.opts.headers["Content-Type"], "application/json");
  assert.equal(seen.opts.method, "POST");
  assert.ok(!("token" in JSON.parse(seen.opts.body)));
  await submitScore("Pip_1", "abc", {}, spy);
  assert.equal(JSON.parse(seen.opts.body).token, "abc");
});

test("nickname error codes map to dialog messages", () => {
  assert.equal(nickErrorKey("nickname_taken"), "nick.taken");
  assert.equal(nickErrorKey("nickname_blocked"), "nick.blocked");
  assert.equal(nickErrorKey("whatever"), "nick.network");
});

test("account calls: create sends the password once, login and availability hit the right routes", async () => {
  let seen;
  const spy = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => ({ available: true }) }; };
  const { createAccount, login, checkName } = await import("../src/leaderboard.js");
  await createAccount("Pip", "correct horse battery", {}, spy);
  assert.match(seen.url, /\/api\/score$/);
  assert.equal(JSON.parse(seen.opts.body).password, "correct horse battery");
  assert.ok(!("token" in JSON.parse(seen.opts.body)));
  await login("Pip", "correct horse battery", spy);
  assert.match(seen.url, /\/api\/login$/);
  assert.equal(seen.opts.headers["Content-Type"], "application/json");
  assert.equal((await checkName("Pi p", spy)).available, true);
  assert.match(seen.url, /\/api\/nickname\?name=Pi%20p$/);
  assert.equal(seen.opts.body, undefined);
  assert.equal(nickErrorKey("bad_login"), "nick.badLogin");
  assert.equal(nickErrorKey("bad_password"), "nick.pwShort");
});

test("the dialog texts exist in all supported languages", async () => {
  const { readFileSync } = await import("node:fs");
  const [de, en, es] = ["de", "en", "es"].map((lang) =>
    JSON.parse(readFileSync(new URL(`../lang/${lang}.json`, import.meta.url), "utf8")).nick,
  );
  for (const k of ["taken", "noRecovery", "pwLabel", "pwShort", "badLogin", "tooMany", "free", "haveAccount", "loginTitle", "chars"]) {
    assert.ok(de[k] && en[k] && es[k], k);
  }
  assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(de).sort(), Object.keys(es).sort());
  assert.match(en.noRecovery, /no password recovery/i);
  assert.match(de.noRecovery, /keine Passwort-Wiederherstellung/);
  assert.match(es.noRecovery, /no se puede recuperar la contraseña/i);
});

test("logout call and weak password message", async () => {
  let seen;
  const spy = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => ({ loggedOut: true }) }; };
  const { logout } = await import("../src/leaderboard.js");
  assert.equal((await logout("tok", spy)).loggedOut, true);
  assert.match(seen.url, /\/api\/logout$/);
  assert.deepEqual(JSON.parse(seen.opts.body), { token: "tok" });
  assert.equal(nickErrorKey("weak_password"), "nick.pwWeak");
});

test("delete without session sends nickname + password; texts exist in all supported languages", async () => {
  let seen;
  const spy = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => ({ deleted: true }) }; };
  const { deleteWithPassword } = await import("../src/leaderboard.js");
  assert.equal((await deleteWithPassword("Pip", "correct horse battery", spy)).deleted, true);
  assert.equal(seen.opts.method, "DELETE");
  assert.deepEqual(JSON.parse(seen.opts.body), { nickname: "Pip", password: "correct horse battery" });
  assert.equal(seen.opts.headers["Content-Type"], "application/json");
  const { readFileSync } = await import("node:fs");
  const [de, en, es] = ["de", "en", "es"].map((l) =>
    JSON.parse(readFileSync(new URL(`../lang/${l}.json`, import.meta.url), "utf8")).acc,
  );
  assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(de).sort(), Object.keys(es).sort());
  for (const k of ["delete", "title", "body", "bodyIn", "needPw", "expired", "confirm", "done", "fail"]) {
    assert.ok(de[k] && en[k] && es[k], k);
  }
});

test("leaderboard client: attempts travel with each solved level", async () => {
  let body;
  const spy = async (url, opts) => { body = JSON.parse(opts.body); return { ok: true, status: 200, json: async () => ({}) }; };
  await submitScore("Pip", "t", { "01": { actions: ["move"], hints: 1, attempts: 3 } }, spy);
  assert.equal(body.solved["01"].attempts, 3);
});
