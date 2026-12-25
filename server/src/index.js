// RoboPy leaderboard Worker. Bindings: DB (D1), SALT (secret), ALLOWED_ORIGINS (var).
import { stageId, rankFor, petLevel } from "../../src/pet.js";
import { nicknameError } from "../../src/nickname.js";
import { hashPassword, pbkdf2, validPassword, weakPassword, ITERATIONS, MAX_PASSWORD } from "./password.js";
import { ipKey } from "./ip.js";
import { verifySolved, BadRequest } from "./verify.js";

const MAX_BODY = 128 * 1024; // 30 levels of run-length actions are far smaller, this also fits the old array format
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const RETENTION_MS = 365 * DAY; // entries not updated for 12 months are purged by the cron

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin");
  const ok = origin && (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).includes(origin);
  return ok
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" }
    : { Vary: "Origin" };
}

const reply = (req, env, status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(req, env), ...extra } });

// Fixed-window counter; true while under the limit. Reads first: a blocked caller costs a cheap read, not a write.
async function allow(db, key, windowMs, limit, now) {
  const window = Math.floor(now / windowMs);
  const seen = await db.prepare("SELECT count FROM rate_limits WHERE key = ?1 AND window = ?2").bind(key, window).first();
  if (seen && seen.count >= limit) return false;
  const row = await db
    .prepare("INSERT INTO rate_limits (key, window, count, expires) VALUES (?1, ?2, 1, ?3) ON CONFLICT (key, window) DO UPDATE SET count = count + 1 RETURNING count")
    .bind(key, window, (window + 1) * windowMs + DAY)
    .first();
  return row.count <= limit;
}

const tooMany = (req, env) => reply(req, env, 429, { error: "rate_limited" }, { "Retry-After": "60" });

async function position(db, xp, updatedAt) {
  const r = await db.prepare("SELECT COUNT(*) + 1 AS pos FROM scores WHERE xp > ?1 OR (xp = ?1 AND updated_at < ?2)").bind(xp, updatedAt).first();
  return r.pos;
}

// Reads the JSON body. Returns the parsed value, or a ready error Response.
async function readJson(req, env) {
  if (!(req.headers.get("Content-Type") ?? "").startsWith("application/json")) return reply(req, env, 415, { error: "bad_request" });
  // check the announced size before reading anything into memory
  const announced = req.headers.get("Content-Length");
  if (announced !== null && !(Number(announced) <= MAX_BODY)) return reply(req, env, 413, { error: "too_large" });
  // read in chunks and stop at the cap, so a chunked request without Content-Length cannot fill memory
  let text = "";
  if (req.body) {
    const reader = req.body.getReader();
    const dec = new TextDecoder();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel();
        return reply(req, env, 413, { error: "too_large" });
      }
      text += dec.decode(value, { stream: true });
    }
    text += dec.decode();
  }
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return reply(req, env, 400, { error: "bad_request" });
  }
}

const clientKey = async (req, env) => sha256(`${env.SALT}|${ipKey(req.headers.get("CF-Connecting-IP"))}`);

const SESSIONS_PER_PLAYER = 5;
const LOGIN_WINDOW = 10 * MIN;
const parseSolved = (txt) => { try { return JSON.parse(txt ?? "{}") ?? {}; } catch { return {}; } };

// Failed-login counters: read cheaply before the expensive hash, count only failures.
const count = async (db, key, window) => (await db.prepare("SELECT count FROM rate_limits WHERE key = ?1 AND window = ?2").bind(key, window).first())?.count ?? 0;
const failStmt = (db, key, size, now) => {
  const window = Math.floor(now / size);
  return db.prepare("INSERT INTO rate_limits (key, window, count, expires) VALUES (?1, ?2, 1, ?3) ON CONFLICT (key, window) DO UPDATE SET count = count + 1").bind(key, window, (window + 1) * size + DAY);
};
const SESSION_MS = 90 * DAY;
const DAY_FAILS = 20; // failures per nickname per 24 h, then a 1 hour block (repeats while guessing goes on)

// A token is valid if it is a login session younger than 90 days (accounts), or the old creation token (entries made before accounts).
async function authed(db, row, token, now) {
  if (typeof token !== "string" || !token) return false;
  const h = await sha256(token);
  if (!row.password_hash && same(h, row.token_hash)) return true;
  return !!(await db.prepare("SELECT 1 AS ok FROM sessions WHERE token_hash = ?1 AND score_id = ?2 AND created_at > ?3").bind(h, row.id, now - SESSION_MS).first());
}

async function newSession(db, scoreId, now, token = hex(crypto.getRandomValues(new Uint8Array(32)))) {
  await db.prepare("INSERT OR REPLACE INTO sessions (token_hash, score_id, created_at) VALUES (?1, ?2, ?3)").bind(await sha256(token), scoreId, now).run();
  await db.prepare("DELETE FROM sessions WHERE score_id = ?1 AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE score_id = ?1 ORDER BY created_at DESC LIMIT ?2)").bind(scoreId, SESSIONS_PER_PLAYER).run();
  return token;
}

const summary = async (db, nickname, xp, updatedAt, solved) => ({
  nickname, xp, level: petLevel(xp), stage: stageId(xp), rank: rankFor(xp), position: await position(db, xp, updatedAt), solved,
});

async function postScore(req, env, now) {
  const db = env.DB;
  // cheap checks first, no D1 access for malformed requests
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const { nickname, token, solved, password } = body;
  const nickErr = nicknameError(nickname);
  if (nickErr) return reply(req, env, 400, { error: nickErr });
  if (token !== undefined && typeof token !== "string") return reply(req, env, 400, { error: "bad_request" });
  if (password !== undefined && !validPassword(password)) return reply(req, env, 400, { error: "bad_password" });
  if (password !== undefined && weakPassword(password)) return reply(req, env, 400, { error: "weak_password" });
  const ipHash = await clientKey(req, env);
  if (!(await allow(db, `ip:${ipHash}`, MIN, 10, now))) return tooMany(req, env);

  let result;
  try {
    result = verifySolved(solved);
  } catch (e) {
    if (e instanceof BadRequest) return reply(req, env, 400, { error: "bad_request" });
    throw e;
  }
  const lower = nickname.toLowerCase();
  const row = await db.prepare("SELECT * FROM scores WHERE nickname_lower = ?1").bind(lower).first();

  if (row) {
    if (!(await authed(db, row, token, now))) return reply(req, env, 403, { error: "bad_token" });
    if (!(await allow(db, `nick:${lower}`, HOUR, 30, now))) return tooMany(req, env);
    // union over all devices: best XP per level, never lower
    const merged = parseSolved(row.solved);
    for (const [id, gain] of Object.entries(result.gains)) merged[id] = Math.max(merged[id] ?? 0, gain);
    const xp = Math.max(row.xp, Object.values(merged).reduce((a, g) => a + g, 0));
    await db.prepare("UPDATE scores SET xp = ?1, stage = ?2, levels_solved = ?3, solved = ?4, updated_at = ?5 WHERE id = ?6").bind(xp, stageId(xp), Math.max(row.levels_solved, Object.keys(merged).length), JSON.stringify(merged), now, row.id).run();
    // an old entry (made before accounts) can add a password once, with its token
    if (password !== undefined && !row.password_hash) {
      const { salt, hash, iter } = await hashPassword(password);
      await db.prepare("UPDATE scores SET password_hash = ?1, password_salt = ?2, password_iter = ?3 WHERE id = ?4").bind(hash, salt, iter, row.id).run();
      await newSession(db, row.id, now, token); // the old token becomes a normal 90-day session
    }
    return reply(req, env, 200, { ...(await summary(db, row.nickname, xp, now, merged)), rejected: result.rejected });
  }

  if (result.xp === 0) return reply(req, env, 400, { error: "no_verified_levels" });
  if (password === undefined) return reply(req, env, 400, { error: "bad_password" });
  if (!(await allow(db, `new:${ipHash}`, DAY, 5, now))) return tooMany(req, env);
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  const { salt, hash, iter } = await hashPassword(password);
  try {
    await db.prepare("INSERT INTO scores (nickname, nickname_lower, token_hash, password_hash, password_salt, password_iter, xp, stage, levels_solved, solved, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)")
      .bind(nickname, lower, await sha256(secret), hash, salt, iter, result.xp, stageId(result.xp), result.verified.length, JSON.stringify(result.gains), now).run();
  } catch (e) {
    // UNIQUE on the lowercase name (a parallel request took it first)
    if (/UNIQUE/i.test(String(e?.message))) return reply(req, env, 409, { error: "nickname_taken" });
    throw e;
  }
  const created = await db.prepare("SELECT id FROM scores WHERE nickname_lower = ?1").bind(lower).first();
  await newSession(db, created.id, now, secret);
  return reply(req, env, 200, { ...(await summary(db, nickname, result.xp, now, result.gains)), token: secret, rejected: result.rejected });
}

// Checks nickname + password with every login protection (per-IP request limit, failure counters, 24 h block, constant work).
// Returns {row} on success or a ready error Response. Shared by login and delete-with-password.
const DUMMY_SALT = "00".repeat(16);
async function credentials(req, env, nickname, password, now) {
  const db = env.DB;
  if (typeof nickname !== "string" || nicknameError(nickname) === "bad_nickname" || typeof password !== "string" || !password || password.length > MAX_PASSWORD) return reply(req, env, 400, { error: "bad_request" });
  const ipHash = await clientKey(req, env);
  if (!(await allow(db, `ip:${ipHash}`, MIN, 10, now))) return tooMany(req, env);
  const lower = nickname.toLowerCase();
  const nickKey = `lfn:${lower}`;
  const ipKeyF = `lfi:${ipHash}`;
  const dayKey = `lfd:${lower}`;
  const blockKey = `lfb:${lower}`;
  if ((await count(db, blockKey, 0)) > now || (await count(db, nickKey, Math.floor(now / LOGIN_WINDOW))) >= 5 || (await count(db, ipKeyF, Math.floor(now / LOGIN_WINDOW))) >= 20) return tooMany(req, env);
  const row = await db.prepare("SELECT * FROM scores WHERE nickname_lower = ?1").bind(lower).first();
  // always hash, so unknown names and wrong passwords cost the same time and give the same answer
  const hash = await pbkdf2(password, row?.password_salt ?? DUMMY_SALT, row?.password_iter ?? ITERATIONS);
  if (!row?.password_hash || !same(hash, row.password_hash)) {
    await db.batch([failStmt(db, nickKey, LOGIN_WINDOW, now), failStmt(db, ipKeyF, LOGIN_WINDOW, now), failStmt(db, dayKey, DAY, now)]);
    if ((await count(db, dayKey, Math.floor(now / DAY))) >= DAY_FAILS) {
      await db.prepare("INSERT INTO rate_limits (key, window, count, expires) VALUES (?1, 0, ?2, ?3) ON CONFLICT (key, window) DO UPDATE SET count = excluded.count, expires = excluded.expires").bind(blockKey, now + HOUR, now + HOUR + DAY).run();
    }
    return reply(req, env, 403, { error: "bad_login" });
  }
  return { row };
}

// POST /api/login {nickname, password} -> a fresh session token for this device (the password is never kept on the device).
async function login(req, env, now) {
  const db = env.DB;
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const c = await credentials(req, env, body.nickname, body.password, now);
  if (c instanceof Response) return c;
  const { row } = c;
  const token = await newSession(db, row.id, now);
  if ((row.password_iter ?? ITERATIONS) !== ITERATIONS) {
    const fresh = await hashPassword(body.password); // cost was raised: upgrade this row now that we have the password
    await db.prepare("UPDATE scores SET password_hash = ?1, password_salt = ?2, password_iter = ?3 WHERE id = ?4").bind(fresh.hash, fresh.salt, fresh.iter, row.id).run();
  }
  await db.prepare("UPDATE scores SET updated_at = ?1 WHERE id = ?2").bind(now, row.id).run();
  return reply(req, env, 200, { ...(await summary(db, row.nickname, row.xp, now, parseSolved(row.solved))), token });
}

// POST /api/logout {token}: ends this device's session. Always 200, so it reveals nothing.
async function logout(req, env, now) {
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  if (typeof body.token !== "string" || !body.token) return reply(req, env, 400, { error: "bad_request" });
  if (!(await allow(env.DB, `ip:${await clientKey(req, env)}`, MIN, 10, now))) return tooMany(req, env);
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(await sha256(body.token)).run();
  return reply(req, env, 200, { loggedOut: true });
}

// GET /api/nickname?name=X -> {available}. Taken names are visible here, but the sign-up call (409 nickname_taken) shows the same, so this adds
// no new leak; it is limited per client so it cannot be used to list all names quickly.
async function nicknameFree(req, env, url, now) {
  const name = url.searchParams.get("name");
  const bad = nicknameError(name);
  if (bad) return reply(req, env, 200, { available: false, reason: bad });
  if (!(await allow(env.DB, `av:${await clientKey(req, env)}`, 10 * MIN, 20, now))) return tooMany(req, env);
  const hit = await env.DB.prepare("SELECT 1 AS x FROM scores WHERE nickname_lower = ?1").bind(name.toLowerCase()).first();
  return reply(req, env, 200, hit ? { available: false, reason: "nickname_taken" } : { available: true });
}

// DELETE /api/score {nickname, token} or {nickname, password}: players remove their own entry (right to deletion).
// With a password the same checks and limits as login apply, and nothing is left behind (sessions go too).
async function deleteScore(req, env, now) {
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const { nickname, token, password } = body;
  let row;
  if (typeof token === "string" && typeof nickname === "string") {
    if (!(await allow(env.DB, `ip:${await clientKey(req, env)}`, MIN, 10, now))) return tooMany(req, env);
    row = await env.DB.prepare("SELECT * FROM scores WHERE nickname_lower = ?1").bind(nickname.toLowerCase()).first();
    if (!row || !(await authed(env.DB, row, token, now))) return reply(req, env, 403, { error: "bad_token" });
  } else {
    const c = await credentials(req, env, nickname, password, now);
    if (c instanceof Response) return c;
    row = c.row;
  }
  await env.DB.prepare("DELETE FROM sessions WHERE score_id = ?1").bind(row.id).run();
  await env.DB.prepare("DELETE FROM scores WHERE id = ?1").bind(row.id).run();
  return reply(req, env, 200, { deleted: true });
}

// Retention: old entries and expired rate-limit rows. Runs from the cron trigger, never per request.
export async function purge(db, now) {
  await db.prepare("DELETE FROM scores WHERE updated_at < ?1").bind(now - RETENTION_MS).run();
  await db.prepare("DELETE FROM sessions WHERE score_id NOT IN (SELECT id FROM scores) OR created_at < ?1").bind(now - SESSION_MS).run();
  await db.prepare("DELETE FROM rate_limits WHERE expires < ?1").bind(now).run();
}

async function getLeaderboard(req, env, url) {
  const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "20", 10) || 20));
  const cache = globalThis.caches?.default;
  const key = new Request(`${url.origin}/api/leaderboard?limit=${limit}`);
  let body = cache ? await (await cache.match(key))?.text() : null;
  if (!body) {
    const { results } = await env.DB.prepare("SELECT nickname, xp, stage FROM scores ORDER BY xp DESC, updated_at ASC LIMIT ?1").bind(limit).all();
    body = JSON.stringify({ entries: results.map((r, i) => ({ position: i + 1, nickname: r.nickname, xp: r.xp, level: petLevel(r.xp), stage: r.stage, rank: rankFor(r.xp) })) });
    if (cache) await cache.put(key, new Response(body, { headers: { "Cache-Control": "public, max-age=30" } }));
  }
  return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30", ...corsHeaders(req, env) } });
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(purge(env.DB, Date.now()));
  },
  async fetch(req, env, ctx, now = Date.now()) {
    try {
      const url = new URL(req.url);
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req, env) });
      if (url.pathname === "/api/score" && req.method === "POST") return await postScore(req, env, now);
      if (url.pathname === "/api/login" && req.method === "POST") return await login(req, env, now);
      if (url.pathname === "/api/logout" && req.method === "POST") return await logout(req, env, now);
      if (url.pathname === "/api/nickname" && req.method === "GET") return await nicknameFree(req, env, url, now);
      if (url.pathname === "/api/score" && req.method === "DELETE") return await deleteScore(req, env, now);
      if (url.pathname === "/api/leaderboard" && req.method === "GET") return await getLeaderboard(req, env, url);
      return reply(req, env, 404, { error: "not_found" });
    } catch (e) {
      console.error("robopy-api", e?.message); // no request data in logs
      return reply(req, env, 500, { error: "server_error" });
    }
  },
};
