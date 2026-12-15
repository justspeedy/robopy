import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { purge, RETENTION_MS } from "../server/src/index.js";
import { ipKey } from "../server/src/ip.js";
import { encodeActions } from "../src/engine.js";
import { verifySolved, BadRequest } from "../server/src/verify.js";
import { LEVELS } from "../server/src/levels.js";
import { hashPassword, pbkdf2 } from "../server/src/password.js";
import { baseXp } from "../src/pet.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sols = Object.fromEntries(Object.values(LEVELS).filter((l) => l.id <= "06").map((l) => [l.id, { actions: l.solutionActions, hints: 0 }]));

// Minimal D1 look-alike on node:sqlite, enough for the Worker's queries.
function makeDb() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(read("server/schema.sql"));
  return {
    prepare(q) {
      const st = sql.prepare(q);
      let args = [];
      const o = {
        bind: (...a) => ((args = a), o),
        first: async () => st.get(...args) ?? null,
        all: async () => ({ results: st.all(...args) }),
        run: async () => (st.run(...args), {}),
      };
      return o;
    },
    batch: async (stmts) => { for (const s of stmts) await s.run(); return []; },
    raw: sql,
  };
}

const env = () => ({ DB: makeDb(), SALT: "test-salt", ALLOWED_ORIGINS: "https://robopy.pages.dev" });
const PW = "correct horse battery";
let t0 = 1_800_000_000_000;
async function post(e, body, { ip = "1.1.1.1", now = (t0 += 1000), raw, headers = {} } = {}) {
  if (body && !raw && !("password" in body) && !body.token) body = { ...body, password: PW };
  const text = raw ?? JSON.stringify(body);
  const req = new Request("https://api.test/api/score", { method: "POST", headers: { "CF-Connecting-IP": ip, Origin: "https://robopy.pages.dev", "Content-Type": "application/json", "Content-Length": String(text.length), ...headers }, body: text });
  const res = await worker.fetch(req, e, {}, now);
  return { status: res.status, body: await res.json(), headers: res.headers };
}

test("the Worker level list equals levels/index.json", () => {
  assert.deepEqual(Object.keys(LEVELS).sort(), JSON.parse(read("levels/index.json")).sort());
});

test("verifySolved: only real wins count, XP computed server side", () => {
  assert.deepEqual(verifySolved({ "01": { actions: LEVELS["01"].solutionActions, hints: 0 } }), { xp: 30, gains: { "01": 30 }, verified: ["01"], rejected: [] });
  const r = verifySolved({
    "01": { actions: LEVELS["01"].solutionActions, hints: 2 },
    "02": { actions: ["move"], hints: 0 }, // does not reach the goal
    "03": { actions: ["fly"], hints: 0 }, // command not allowed
    "99": { actions: [], hints: 0 }, // unknown level
    "__proto__": { actions: [], hints: 0 },
  });
  assert.equal(r.xp, 10);
  assert.deepEqual(r.verified, ["01"]);
  assert.deepEqual(r.rejected.sort(), ["02", "03", "99"]);
  assert.throws(() => verifySolved(null));
  assert.throws(() => verifySolved({ "01": { actions: "move", hints: 0 } }));
  assert.throws(() => verifySolved({ "01": { actions: [], hints: 7 } }));
  assert.throws(() => verifySolved({ "01": { actions: Array(1501).fill("move"), hints: 0 } }));
});

test("first submit creates the player and returns a token once; the DB stores only its hash", async () => {
  const e = env();
  const r = await post(e, { nickname: "Speedy", solved: sols });
  assert.equal(r.status, 200);
  assert.equal(r.body.xp, 180);
  assert.equal(r.body.level, 4);
  assert.equal(r.body.stage, "kid");
  assert.equal(r.body.rank, "silver");
  assert.equal(r.body.position, 1);
  assert.match(r.body.token, /^[0-9a-f]{64}$/);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://robopy.pages.dev");
  const row = e.DB.raw.prepare("SELECT * FROM scores").get();
  assert.notEqual(row.token_hash, r.body.token);
  assert.equal(JSON.stringify(row).includes(r.body.token), false);
  // the table never holds an IP
  assert.equal(JSON.stringify(e.DB.raw.prepare("SELECT * FROM rate_limits").all()).includes("1.1.1.1"), false);
});

test("nobody can overwrite another nickname; nickname is unique case-insensitive", async () => {
  const e = env();
  const a = await post(e, { nickname: "Alice", solved: { "01": sols["01"] } });
  assert.equal((await post(e, { nickname: "alice", solved: sols })).body.error, "bad_token");
  assert.equal((await post(e, { nickname: "ALICE", token: "0".repeat(64), solved: sols })).status, 403);
  const ok = await post(e, { nickname: "Alice", token: a.body.token, solved: sols });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.xp, 180);
  assert.equal(ok.body.token, undefined);
  // a lower score later does not lower the stored one
  assert.equal((await post(e, { nickname: "Alice", token: a.body.token, solved: { "01": { actions: [], hints: 0 } } })).body.xp, 180);
});

async function del(e, body, now = (t0 += 1000), ip = "9.9.9.9") {
  const res = await worker.fetch(new Request("https://api.test/api/score", { method: "DELETE", headers: { "CF-Connecting-IP": ip, "Content-Type": "application/json", "Content-Length": String(JSON.stringify(body).length) }, body: JSON.stringify(body) }), e, {}, now);
  return { status: res.status, body: await res.json() };
}

test("a player can delete their own entry with the token, nobody else can", async () => {
  const e = env();
  const a = await post(e, { nickname: "Kidabc", solved: sols });
  assert.equal((await del(e, { nickname: "Kidabc", token: "0".repeat(64) })).status, 403);
  assert.equal((await del(e, { nickname: "Kidabc" })).status, 400);
  assert.equal((await del(e, { nickname: "NoSuchKid", token: a.body.token })).status, 403);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 1);
  assert.deepEqual((await del(e, { nickname: "kidabc", token: a.body.token })).body, { deleted: true });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 0);
  assert.equal((await post(e, { nickname: "Kidabc", solved: sols })).status, 200); // the name is free again
});

test("retention purge removes entries inactive for 12 months and expired counters only", async () => {
  const e = env();
  const now = 2_000_000_000_000;
  await post(e, { nickname: "OldOne", solved: sols }, { now: now - RETENTION_MS - 1 });
  await post(e, { nickname: "NewOne", solved: sols }, { now: now - RETENTION_MS + 60_000, ip: "4.4.4.4" });
  await purge(e.DB, now);
  assert.deepEqual(e.DB.raw.prepare("SELECT nickname FROM scores").all().map((r) => r.nickname), ["NewOne"]);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE expires < ?").get(now).n, 0);
});

test("cheats and bad input are rejected", async () => {
  const e = env();
  const fake = await post(e, { nickname: "Cheater", solved: { "01": { actions: ["move"], hints: 0 } } });
  assert.deepEqual([fake.status, fake.body.error], [400, "no_verified_levels"]);
  assert.equal((await post(e, { nickname: "Cheater", xp: 99999, solved: { "01": { actions: [], hints: 0 } } })).status, 400);
  assert.equal((await post(e, { nickname: "ShIt", solved: sols })).body.error, "nickname_blocked");
  assert.equal((await post(e, { nickname: "a b", solved: sols })).body.error, "bad_nickname");
  assert.equal((await post(e, null, { raw: "{nope" })).body.error, "bad_request");
  assert.equal((await post(e, null, { raw: " ".repeat(140_000), headers: { "Content-Length": "140000" } })).status, 413);
  // the announced size is checked before the body is read; a missing size is refused too
  assert.equal((await post(e, { nickname: "Cheater", solved: {} }, { headers: { "Content-Length": "999999" } })).status, 413);
  assert.equal((await post(e, null, { raw: "{}", headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 0);
});

test("rate limits: 10 posts per minute per IP, 5 new nicknames per day per IP", async () => {
  const e = env();
  // requests with nothing verified still count against the IP limit
  for (let i = 0; i < 10; i++) assert.equal((await post(e, { nickname: "Bot", solved: {} }, { now: 5_000_000 })).status, 400, `post ${i}`);
  for (let i = 0; i < 5; i++) assert.equal((await post(e, { nickname: "Bot", solved: {} }, { now: 5_000_000 })).status, 429);
  // blocked callers cost no D1 write: the counter stays at the limit
  assert.equal(e.DB.raw.prepare("SELECT count FROM rate_limits WHERE key LIKE 'ip:%'").get().count, 10);
  // malformed requests are rejected before any D1 access and do not use up the limit
  assert.equal((await post(e, { nickname: "x" }, { now: 5_000_000, ip: "7.7.7.7" })).status, 400);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM rate_limits").get().n, 1);
  assert.notEqual((await post(e, { nickname: "Other", solved: sols }, { now: 5_000_000, ip: "2.2.2.2" })).status, 429);
  const e2 = env();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await post(e2, { nickname: `Nick${"abcdefg"[i]}x`, solved: sols }, { now: 9_000_000 + i * 120_000 })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
});

test("IPv6 clients share one limit per /64 prefix", async () => {
  const e = env();
  for (let i = 0; i < 10; i++) await post(e, { nickname: "Bot", solved: {} }, { now: 6_000_000, ip: `2001:db8:1:2:${i}::${i + 1}` });
  assert.equal((await post(e, { nickname: "Bot", solved: {} }, { now: 6_000_000, ip: "2001:0db8:0001:0002:ffff:ffff:ffff:ffff" })).status, 429);
  assert.notEqual((await post(e, { nickname: "Bot", solved: {} }, { now: 6_000_000, ip: "2001:db8:1:3::1" })).status, 429);
});

test("ipKey normalises addresses", () => {
  assert.equal(ipKey("203.0.113.5"), "203.0.113.5");
  assert.equal(ipKey("::ffff:203.0.113.5"), "203.0.113.5");
  assert.equal(ipKey("2001:db8:1:2:3:4:5:6"), "2001:0db8:0001:0002::/64");
  assert.equal(ipKey("2001:DB8::1"), "2001:0db8:0000:0000::/64");
  assert.equal(ipKey("2001:db8:1:2::9%eth0"), "2001:0db8:0001:0002::/64");
  assert.equal(ipKey("::1"), "0000:0000:0000:0000::/64");
  assert.equal(ipKey(null), "unknown");
});

test("leaderboard: sorted, limited, no secrets, CORS only for allowed origins", async () => {
  const e = env();
  await post(e, { nickname: "Low", solved: { "01": { actions: LEVELS["01"].solutionActions, hints: 3 } } }, { ip: "3.3.3.1" });
  await post(e, { nickname: "High", solved: sols }, { ip: "3.3.3.2" });
  const res = await worker.fetch(new Request("https://api.test/api/leaderboard?limit=1", { headers: { Origin: "https://evil.example" } }), e, {});
  const { entries } = await res.json();
  assert.deepEqual(entries, [{ position: 1, nickname: "High", xp: 180, level: 4, stage: "kid", rank: "silver" }]);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
  const all = await (await worker.fetch(new Request("https://api.test/api/leaderboard"), e, {})).text();
  assert.equal(/token|hash/i.test(all), false);
  assert.equal(JSON.parse(all).entries.length, 2);
  assert.equal((await worker.fetch(new Request("https://api.test/nope"), e, {})).status, 404);
});

// ---- accounts: password, login, sessions ----
async function api(e, method, path, body, { ip = "1.1.1.1", now = (t0 += 1000) } = {}) {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const req = new Request(`https://api.test${path}`, { method, headers: { "CF-Connecting-IP": ip, Origin: "https://robopy.pages.dev", "Content-Type": "application/json" }, body: text });
  const res = await worker.fetch(req, e, {}, now);
  return { status: res.status, body: await res.json() };
}
const login = (e, nickname, password, o) => api(e, "POST", "/api/login", { nickname, password }, o);
const one = { "01": sols["01"] };

test("password: PBKDF2 hash with own salt, never stored or returned in plain", async () => {
  const e = env();
  const a = await post(e, { nickname: "Alice", solved: one });
  const b = await post(e, { nickname: "Bobby", solved: one }, { ip: "2.2.2.2" });
  const [ra, rb] = e.DB.raw.prepare("SELECT * FROM scores ORDER BY id").all();
  assert.match(ra.password_hash, /^[0-9a-f]{64}$/);
  assert.match(ra.password_salt, /^[0-9a-f]{32}$/);
  assert.notEqual(ra.password_salt, rb.password_salt);
  assert.notEqual(ra.password_hash, rb.password_hash); // same password, different salt
  assert.equal(ra.password_hash, await pbkdf2(PW, ra.password_salt));
  assert.equal(JSON.stringify(e.DB.raw.prepare("SELECT * FROM scores").all()).includes(PW), false);
  assert.equal(JSON.stringify([a.body, b.body]).includes(PW), false);
  const h = await hashPassword(PW);
  assert.equal(h.hash, await pbkdf2(PW, h.salt));
});

test("password length: 10 to 128 chars, required for new players", async () => {
  const e = env();
  for (const password of ["short", "x".repeat(9), "x".repeat(129), 12345678901, null]) assert.equal((await post(e, { nickname: "Alice", solved: one, password })).body.error, "bad_password", String(password));
  assert.equal((await post(e, { nickname: "Alice", solved: one, password: undefined })).body.error, "bad_password");
  assert.equal((await post(e, { nickname: "Alice", solved: one, password: "qzkvjwmbxe" })).status, 200);
  assert.equal((await post(e, { nickname: "Bobby", solved: one, password: "ab".repeat(64) }, { ip: "2.2.2.2" })).status, 200);
});

test("login: right password gives a session token, wrong and unknown give the same error", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: sols });
  const ok = await login(e, "alice", PW);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.nickname, "Alice");
  assert.equal(ok.body.xp, 180);
  assert.deepEqual(Object.keys(ok.body.solved).sort(), Object.keys(sols).sort());
  assert.match(ok.body.token, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(e.DB.raw.prepare("SELECT * FROM sessions").all()).includes(ok.body.token), false);
  const wrong = await login(e, "Alice", "wrong password!");
  const none = await login(e, "Nobody", "wrong password!");
  assert.equal(wrong.status, 403);
  assert.deepEqual(wrong.body, none.body);
  assert.equal(wrong.body.error, "bad_login");
  assert.equal((await login(e, "Alice", "")).status, 400);
  assert.equal((await login(e, "a b", PW)).status, 400);
  assert.equal((await login(e, "Alice", "x".repeat(129))).status, 400);
});

test("login rate limit: 5 failures per nickname in 10 minutes, then locked even with the right password", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  const now = 20_000_000_000;
  for (let i = 0; i < 5; i++) assert.equal((await login(e, "Alice", "wrong password!", { now: now + i, ip: `9.9.9.${i}` })).status, 403);
  assert.equal((await login(e, "Alice", PW, { now: now + 10, ip: "9.9.9.9" })).status, 429);
  assert.equal((await login(e, "Alice", PW, { now: now + 11 * 60_000, ip: "9.9.9.9" })).status, 200); // next window
});

test("login rate limit: per IP too, successes do not count", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  const now = 30_000_000_000;
  for (let i = 0; i < 5; i++) assert.equal((await login(e, "Alice", PW, { now: now + i * 7000, ip: "8.8.8.8" })).status, 200);
  let last;
  for (let i = 0; i < 20; i++) last = await login(e, `Name${"abcdefghijklmnopqrstuvwxyz"[i]}`, "wrong password!", { now: now + 60_000 + i * 7000, ip: "8.8.8.8" });
  assert.equal(last.status, 403);
  assert.equal((await login(e, "Alice", PW, { now: now + 60_000 + 20 * 7000, ip: "8.8.8.8" })).status, 429);
  assert.equal((await login(e, "Alice", PW, { now: now + 60_000 + 20 * 7000, ip: "8.8.4.4" })).status, 200);
});

test("session token syncs, merges XP across devices and can delete the entry; max 5 sessions", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  const s = (await login(e, "Alice", PW)).body.token;
  const more = await post(e, { nickname: "Alice", token: s, solved: { "02": sols["02"] } });
  assert.equal(more.status, 200);
  assert.equal(more.body.xp, 60);
  assert.deepEqual(Object.keys(more.body.solved).sort(), ["01", "02"]);
  // device with fewer levels never lowers it
  assert.equal((await post(e, { nickname: "Alice", token: s, solved: one })).body.xp, 60);
  for (let i = 0; i < 6; i++) await login(e, "Alice", PW, { ip: `7.7.7.${i}` });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 5);
  const last = (await login(e, "Alice", PW, { ip: "7.7.7.9" })).body.token;
  assert.equal((await post(e, { nickname: "Alice", token: s, solved: one })).status, 403); // oldest session fell out
  assert.deepEqual((await api(e, "DELETE", "/api/score", { nickname: "Alice", token: last })).body, { deleted: true });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  assert.equal((await login(e, "Alice", PW)).status, 403);
});

test("old entries without password cannot log in, but their token can set one", async () => {
  const e = env();
  const a = await post(e, { nickname: "Alice", solved: one });
  e.DB.raw.exec("UPDATE scores SET password_hash = NULL, password_salt = NULL, solved = NULL");
  assert.equal((await login(e, "Alice", PW)).status, 403);
  assert.equal((await post(e, { nickname: "Alice", token: a.body.token, solved: one, password: "short" })).body.error, "bad_password");
  assert.equal((await post(e, { nickname: "Alice", token: a.body.token, solved: one, password: PW })).status, 200);
  assert.equal((await login(e, "Alice", PW)).status, 200);
  // a password cannot be replaced this way once set
  await post(e, { nickname: "Alice", token: a.body.token, solved: one, password: "another password" });
  assert.equal((await login(e, "Alice", PW)).status, 200);
});

test("nicknames: letters only, unique case-insensitive, availability check", async () => {
  const e = env();
  for (const bad of ["Speedy42", "a_b", "a-b", "I1l", "ab", "a b"]) assert.equal((await post(e, { nickname: bad, solved: one })).body.error, "bad_nickname", bad);
  await post(e, { nickname: "Alice", solved: one });
  assert.equal((await api(e, "GET", "/api/nickname?name=ALICE")).body.available, false);
  assert.equal((await api(e, "GET", "/api/nickname?name=ALICE")).body.reason, "nickname_taken");
  assert.equal((await api(e, "GET", "/api/nickname?name=Bobby")).body.available, true);
  assert.equal((await api(e, "GET", "/api/nickname?name=B0bby")).body.reason, "bad_nickname");
  assert.equal((await api(e, "GET", "/api/nickname?name=Fuckyou")).body.reason, "nickname_blocked");
  assert.equal((await api(e, "GET", "/api/nickname")).body.reason, "bad_nickname");
  // look-alikes are different names on purpose
  assert.equal((await post(e, { nickname: "AIice", solved: one }, { ip: "2.2.2.2" })).status, 200);
});

test("purge removes sessions of deleted players", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one }, { now: 1000 });
  await login(e, "Alice", PW, { now: 2000 });
  await purge(e.DB, 2000 + RETENTION_MS + 1);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});

test("passwords are never logged", async () => {
  const seen = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(orig)) console[k] = (...a) => seen.push(a.join(" "));
  try {
    const e = env();
    await post(e, { nickname: "Alice", solved: one });
    await login(e, "Alice", "wrong password!");
    await login(e, "Alice", PW);
  } finally { Object.assign(console, orig); }
  assert.equal(seen.join("\n").includes("password!"), false);
  assert.equal(seen.join("\n").includes(PW), false);
});

// ---- security review round: weak passwords, lockout, session expiry, logout, iterations, body cap ----
import { weakPassword, ITERATIONS } from "../server/src/password.js";

test("weak passwords are refused at sign-up, passphrases are fine", async () => {
  for (const p of ["1234567890", "qwertyuiop", "basketball", "fussball2015", "Dinosaurier123!", "aaaaaaaaaaaa", "0000000000000", "Password1234"]) assert.equal(weakPassword(p), true, p);
  for (const p of ["correct horse battery", "purple-giraffe-lamp", "Zebra7kitchenRocket"]) assert.equal(weakPassword(p), false, p);
  const e = env();
  assert.equal((await post(e, { nickname: "Alice", solved: one, password: "fussball2015" })).body.error, "weak_password");
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 0);
  assert.equal((await post(e, { nickname: "Alice", solved: one, password: "correct horse battery" })).status, 200);
});

test("progressive lockout: 20 failures in 24 h block the nickname for 1 hour", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  const day = 40_000_000_000 - (40_000_000_000 % 86_400_000); // start of a day window
  let t = day + 1000;
  // 4 failures per 10-minute window stay under the short limit: 5 windows = 20 failures
  for (let w = 0; w < 5; w++) {
    for (let i = 0; i < 4; i++) assert.equal((await login(e, "Alice", "wrong password!", { now: t + i, ip: `6.6.${w}.${i}` })).status, 403);
    t += 11 * 60_000;
  }
  const blockedAt = t;
  assert.equal((await login(e, "Alice", PW, { now: blockedAt, ip: "6.6.9.9" })).status, 429); // right password, still blocked
  assert.equal((await login(e, "Alice", PW, { now: blockedAt + 40 * 60_000, ip: "6.6.9.9" })).status, 429);
  assert.equal((await login(e, "Alice", PW, { now: blockedAt + 61 * 60_000, ip: "6.6.9.9" })).status, 200);
});

test("sessions expire after 90 days; logout ends one; purge removes expired ones", async () => {
  const e = env();
  const t = 50_000_000_000;
  await post(e, { nickname: "Alice", solved: one }, { now: t });
  const s1 = (await login(e, "Alice", PW, { now: t + 1000 })).body.token;
  const s2 = (await login(e, "Alice", PW, { now: t + 2000, ip: "2.2.2.2" })).body.token;
  assert.equal((await post(e, { nickname: "Alice", token: s1, solved: one }, { now: t + 89 * 86_400_000 })).status, 200);
  assert.equal((await post(e, { nickname: "Alice", token: s1, solved: one }, { now: t + 91 * 86_400_000 })).status, 403);
  assert.deepEqual((await api(e, "POST", "/api/logout", { token: s2 }, { now: t + 3000 })).body, { loggedOut: true });
  assert.equal((await post(e, { nickname: "Alice", token: s2, solved: one }, { now: t + 4000 })).status, 403);
  assert.equal((await api(e, "POST", "/api/logout", { token: "unknown" }, { now: t + 5000 })).status, 200);
  assert.equal((await api(e, "POST", "/api/logout", {}, { now: t + 6000 })).status, 400);
  await purge(e.DB, t + 91 * 86_400_000);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});

test("password_iter is stored per row; old counts still log in and are upgraded", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  assert.equal(e.DB.raw.prepare("SELECT password_iter FROM scores").get().password_iter, ITERATIONS);
  const salt = "ab".repeat(16);
  e.DB.raw.prepare("UPDATE scores SET password_salt = ?, password_hash = ?, password_iter = 1000").run(salt, await pbkdf2(PW, salt, 1000));
  assert.equal((await login(e, "Alice", "wrong password!")).status, 403);
  assert.equal((await login(e, "Alice", PW)).status, 200);
  const row = e.DB.raw.prepare("SELECT * FROM scores").get();
  assert.equal(row.password_iter, ITERATIONS);
  assert.equal(row.password_hash, await pbkdf2(PW, row.password_salt, ITERATIONS));
  assert.equal((await login(e, "Alice", PW)).status, 200);
});

test("body cap also holds for chunked requests without Content-Length", async () => {
  const e = env();
  const big = new TextEncoder().encode(JSON.stringify({ nickname: "Alice", solved: {}, pad: "x".repeat(140_000) }));
  const stream = new ReadableStream({ start(c) { c.enqueue(big.slice(0, 70_000)); c.enqueue(big.slice(70_000)); c.close(); } });
  const req = new Request("https://api.test/api/score", { method: "POST", headers: { "CF-Connecting-IP": "1.1.1.1", "Content-Type": "application/json" }, body: stream, duplex: "half" });
  assert.equal((await worker.fetch(req, e, {}, 1)).status, 413);
  const small = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"nickname":"Alice","solved":{}}')); c.close(); } });
  const ok = await worker.fetch(new Request("https://api.test/api/score", { method: "POST", headers: { "CF-Connecting-IP": "1.1.1.1", "Content-Type": "application/json" }, body: small, duplex: "half" }), e, {}, 2);
  assert.notEqual(ok.status, 413);
});

test("availability check is limited per client", async () => {
  const e = env();
  const now = 60_000_000_000;
  for (let i = 0; i < 20; i++) assert.equal((await api(e, "GET", "/api/nickname?name=Bobby", undefined, { now: now + i })).status, 200);
  assert.equal((await api(e, "GET", "/api/nickname?name=Bobby", undefined, { now: now + 30 })).status, 429);
});

// ---- delete with nickname + password (no session on this device) ----
const delPw = (e, nickname, password, o) => api(e, "DELETE", "/api/score", { nickname, password }, o);

test("delete with password: removes entry and all sessions, same error as login for wrong/unknown", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  await login(e, "Alice", PW);
  const wrong = await delPw(e, "Alice", "wrong password!");
  const none = await delPw(e, "Nobody", "wrong password!");
  assert.equal(wrong.status, 403);
  assert.deepEqual(wrong.body, { error: "bad_login" });
  assert.deepEqual(none.body, wrong.body);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 1);
  assert.equal((await delPw(e, "Alice", "")).status, 400);
  assert.deepEqual((await delPw(e, "alice", PW)).body, { deleted: true });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 0);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  assert.equal((await login(e, "Alice", PW)).status, 403);
  // name is free again and the player can sign up once more
  assert.equal((await post(e, { nickname: "Alice", solved: one, password: "another good phrase" })).status, 200);
});

test("delete with password shares the login limits (5 failures per nickname, then 429 even with the right password)", async () => {
  const e = env();
  await post(e, { nickname: "Alice", solved: one });
  const now = 70_000_000_000;
  for (let i = 0; i < 3; i++) assert.equal((await delPw(e, "Alice", "wrong password!", { now: now + i, ip: `5.5.5.${i}` })).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await login(e, "Alice", "wrong password!", { now: now + 10 + i, ip: `5.5.6.${i}` })).status, 403);
  assert.equal((await delPw(e, "Alice", PW, { now: now + 20, ip: "5.5.7.7" })).status, 429);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 1);
  assert.equal((await delPw(e, "Alice", PW, { now: now + 11 * 60_000, ip: "5.5.7.7" })).status, 200);
});

test("delete with password: not for old entries without password; token delete still works", async () => {
  const e = env();
  const a = await post(e, { nickname: "Alice", solved: one });
  e.DB.raw.exec("UPDATE scores SET password_hash = NULL, password_salt = NULL");
  assert.equal((await delPw(e, "Alice", PW)).status, 403);
  assert.deepEqual((await api(e, "DELETE", "/api/score", { nickname: "Alice", token: a.body.token })).body, { deleted: true });
});

test("attempts: verifySolved takes 0..1000, missing = 0, formula clamps at 5", () => {
  const a = LEVELS["01"].solutionActions;
  const xp = (attempts) => verifySolved({ "01": { actions: a, hints: 0, ...(attempts === undefined ? {} : { attempts }) } }).xp;
  assert.deepEqual([undefined, 0, 1, 3, 5, 9, 1000].map(xp), [30, 30, 28, 24, 20, 20, 20]);
  for (const bad of [-1, 1001, 1.5, "2", null, NaN]) assert.throws(() => xp(bad), BadRequest, String(bad));
});

test("attempts: API awards reduced XP, merge keeps the best, awarded XP never drops", async () => {
  const e = env();
  const a = LEVELS["01"].solutionActions;
  const r = await post(e, { nickname: "Tries", password: "horse-battery-9", solved: { "01": { actions: a, hints: 0, attempts: 4 } } }, { ip: "5.5.5.1" });
  assert.equal(r.body.xp, 22);
  const again = await post(e, { nickname: "Tries", token: r.body.token, solved: { "01": { actions: a, hints: 0, attempts: 9 } } }, { ip: "5.5.5.1" });
  assert.equal(again.body.xp, 22);
  const better = await post(e, { nickname: "Tries", token: r.body.token, solved: { "01": { actions: a, hints: 0 } } }, { ip: "5.5.5.1" });
  assert.equal(better.body.xp, 30); // older client format (no attempts) counts as 0
  assert.equal((await post(e, { nickname: "Tries", token: r.body.token, solved: { "01": { actions: a, hints: 0, attempts: 2000 } } }, { ip: "5.5.5.1" })).status, 400);
});

test("run-length actions: accepted like the array form, malformed or too long ones rejected", () => {
  const cmds = LEVELS["01"].solutionActions;
  assert.equal(verifySolved({ "01": { actions: encodeActions(cmds), hints: 0 } }).xp, 30);
  for (const bad of ["x", "0m", "m ", "m\n", "99999m", "1501m", "-3m", "3", "mm3"]) assert.throws(() => verifySolved({ "01": { actions: bad, hints: 0 } }), BadRequest, bad);
});

test("XP base per level: 01-06 keep 30, 07-18 give 40, 19+ give 50, penalties stay absolute", async () => {
  const { baseXp, xpForSolve } = await import("../src/pet.js");
  assert.deepEqual(["01", "06", "07", "18", "19", "30"].map(baseXp), [30, 30, 40, 40, 50, 50]);
  assert.deepEqual([[0, 0, 40], [1, 0, 40], [0, 3, 40], [3, 5, 40], [3, 5, 50], [0, 5, 50]].map((a) => xpForSolve(...a)), [40, 30, 34, 5, 10, 40]);
});

test("every level is solvable server side and pays its XP tier", async () => {
  const e = env();
  const all = Object.fromEntries(Object.values(LEVELS).map((l) => [l.id, { actions: l.solutionActions, hints: 0 }]));
  const r = await post(e, { nickname: "Allsolved", solved: all });
  assert.equal(r.status, 200);
  assert.equal(r.body.xp, Object.keys(all).reduce((s, id) => s + baseXp(id), 0));
});
