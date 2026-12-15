import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { purge, RETENTION_MS } from "../server/src/index.js";
import { ipKey } from "../server/src/ip.js";
import { verifySolved } from "../server/src/verify.js";
import { LEVELS } from "../server/src/levels.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sols = Object.fromEntries(Object.values(LEVELS).map((l) => [l.id, { actions: l.solutionActions, hints: 0 }]));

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
    raw: sql,
  };
}

const env = () => ({ DB: makeDb(), SALT: "test-salt", ALLOWED_ORIGINS: "https://robopy.pages.dev" });
let t0 = 1_800_000_000_000;
async function post(e, body, { ip = "1.1.1.1", now = (t0 += 1000), raw, headers = {} } = {}) {
  const text = raw ?? JSON.stringify(body);
  const req = new Request("https://api.test/api/score", { method: "POST", headers: { "CF-Connecting-IP": ip, Origin: "https://robopy.pages.dev", "Content-Type": "application/json", "Content-Length": String(text.length), ...headers }, body: text });
  const res = await worker.fetch(req, e, {}, now);
  return { status: res.status, body: await res.json(), headers: res.headers };
}

test("the Worker level list equals levels/index.json", () => {
  assert.deepEqual(Object.keys(LEVELS).sort(), JSON.parse(read("levels/index.json")).sort());
});

test("verifySolved: only real wins count, XP computed server side", () => {
  assert.deepEqual(verifySolved({ "01": { actions: LEVELS["01"].solutionActions, hints: 0 } }), { xp: 30, verified: ["01"], rejected: [] });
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
  assert.throws(() => verifySolved({ "01": { actions: Array(501).fill("move"), hints: 0 } }));
});

test("first submit creates the player and returns a token once; the DB stores only its hash", async () => {
  const e = env();
  const r = await post(e, { nickname: "Speedy42", solved: sols });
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
  const a = await post(e, { nickname: "Kid123", solved: sols });
  assert.equal((await del(e, { nickname: "Kid123", token: "0".repeat(64) })).status, 403);
  assert.equal((await del(e, { nickname: "Kid123" })).status, 400);
  assert.equal((await del(e, { nickname: "NoSuchKid", token: a.body.token })).status, 403);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 1);
  assert.deepEqual((await del(e, { nickname: "kid123", token: a.body.token })).body, { deleted: true });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 0);
  assert.equal((await post(e, { nickname: "Kid123", solved: sols })).status, 200); // the name is free again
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
  assert.equal((await post(e, { nickname: "sh1t", solved: sols })).body.error, "nickname_blocked");
  assert.equal((await post(e, { nickname: "a b", solved: sols })).body.error, "bad_nickname");
  assert.equal((await post(e, null, { raw: "{nope" })).body.error, "bad_request");
  assert.equal((await post(e, null, { raw: " ".repeat(70_000), headers: { "Content-Length": "70000" } })).status, 413);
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
  for (let i = 0; i < 6; i++) codes.push((await post(e2, { nickname: `Nick${i}x`, solved: sols }, { now: 9_000_000 + i * 120_000 })).status);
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
