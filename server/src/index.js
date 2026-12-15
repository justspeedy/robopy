// RoboPy leaderboard Worker. Bindings: DB (D1), SALT (secret), ALLOWED_ORIGINS (var).
import { stageId, rankFor, petLevel } from "../../src/pet.js";
import { nicknameError } from "../../src/nickname.js";
import { hashPassword, pbkdf2, validPassword, MAX_PASSWORD } from "./password.js";
import { ipKey } from "./ip.js";
import { verifySolved, BadRequest } from "./verify.js";

const MAX_BODY = 64 * 1024;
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
  const length = Number(req.headers.get("Content-Length"));
  if (!(length >= 0) || length > MAX_BODY) return reply(req, env, 413, { error: "too_large" });
  const text = await req.text();
  if (text.length > MAX_BODY) return reply(req, env, 413, { error: "too_large" });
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
async function failures(db, key, now) {
  const r = await db.prepare("SELECT count FROM rate_limits WHERE key = ?1 AND window = ?2").bind(key, Math.floor(now / LOGIN_WINDOW)).first();
  return r?.count ?? 0;
}
async function addFailure(db, key, now) {
  const window = Math.floor(now / LOGIN_WINDOW);
  await db.prepare("INSERT INTO rate_limits (key, window, count, expires) VALUES (?1, ?2, 1, ?3) ON CONFLICT (key, window) DO UPDATE SET count = count + 1").bind(key, window, (window + 1) * LOGIN_WINDOW + DAY).run();
}

// A token is valid if it is the creation token or one of the player's login sessions.
async function authed(db, row, token) {
  if (typeof token !== "string" || !token) return false;
  const h = await sha256(token);
  if (same(h, row.token_hash)) return true;
  return !!(await db.prepare("SELECT 1 AS ok FROM sessions WHERE token_hash = ?1 AND score_id = ?2").bind(h, row.id).first());
}

async function newSession(db, scoreId, now) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare("INSERT INTO sessions (token_hash, score_id, created_at) VALUES (?1, ?2, ?3)").bind(await sha256(token), scoreId, now).run();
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
    if (!(await authed(db, row, token))) return reply(req, env, 403, { error: "bad_token" });
    if (!(await allow(db, `nick:${lower}`, HOUR, 30, now))) return tooMany(req, env);
    // union over all devices: best XP per level, never lower
    const merged = parseSolved(row.solved);
    for (const [id, gain] of Object.entries(result.gains)) merged[id] = Math.max(merged[id] ?? 0, gain);
    const xp = Math.max(row.xp, Object.values(merged).reduce((a, g) => a + g, 0));
    await db.prepare("UPDATE scores SET xp = ?1, stage = ?2, levels_solved = ?3, solved = ?4, updated_at = ?5 WHERE id = ?6").bind(xp, stageId(xp), Math.max(row.levels_solved, Object.keys(merged).length), JSON.stringify(merged), now, row.id).run();
    // an old entry (made before accounts) can add a password once, with its token
    if (password !== undefined && !row.password_hash) {
      const { salt, hash } = await hashPassword(password);
      await db.prepare("UPDATE scores SET password_hash = ?1, password_salt = ?2 WHERE id = ?3").bind(hash, salt, row.id).run();
    }
    return reply(req, env, 200, { ...(await summary(db, row.nickname, xp, now, merged)), rejected: result.rejected });
  }

  if (result.xp === 0) return reply(req, env, 400, { error: "no_verified_levels" });
  if (password === undefined) return reply(req, env, 400, { error: "bad_password" });
  if (!(await allow(db, `new:${ipHash}`, DAY, 5, now))) return tooMany(req, env);
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  const { salt, hash } = await hashPassword(password);
  try {
    await db.prepare("INSERT INTO scores (nickname, nickname_lower, token_hash, password_hash, password_salt, xp, stage, levels_solved, solved, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)")
      .bind(nickname, lower, await sha256(secret), hash, salt, result.xp, stageId(result.xp), result.verified.length, JSON.stringify(result.gains), now).run();
  } catch (e) {
    // UNIQUE on the lowercase name (a parallel request took it first)
    if (/UNIQUE/i.test(String(e?.message))) return reply(req, env, 409, { error: "nickname_taken" });
    throw e;
  }
  return reply(req, env, 200, { ...(await summary(db, nickname, result.xp, now, result.gains)), token: secret, rejected: result.rejected });
}

// POST /api/login {nickname, password} -> a fresh session token for this device (the password is never kept on the device).
const DUMMY_SALT = "00".repeat(16);
async function login(req, env, now) {
  const db = env.DB;
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const { nickname, password } = body;
  if (typeof nickname !== "string" || nicknameError(nickname) === "bad_nickname" || typeof password !== "string" || !password || password.length > MAX_PASSWORD) return reply(req, env, 400, { error: "bad_request" });
  const ipHash = await clientKey(req, env);
  if (!(await allow(db, `ip:${ipHash}`, MIN, 10, now))) return tooMany(req, env);
  const lower = nickname.toLowerCase();
  const nickKey = `lfn:${lower}`;
  const ipKeyF = `lfi:${ipHash}`;
  if ((await failures(db, nickKey, now)) >= 5 || (await failures(db, ipKeyF, now)) >= 20) return tooMany(req, env);
  const row = await db.prepare("SELECT * FROM scores WHERE nickname_lower = ?1").bind(lower).first();
  // always hash, so unknown names and wrong passwords cost the same time and give the same answer
  const hash = await pbkdf2(password, row?.password_salt ?? DUMMY_SALT);
  if (!row?.password_hash || !same(hash, row.password_hash)) {
    await addFailure(db, nickKey, now);
    await addFailure(db, ipKeyF, now);
    return reply(req, env, 403, { error: "bad_login" });
  }
  const token = await newSession(db, row.id, now);
  await db.prepare("UPDATE scores SET updated_at = ?1 WHERE id = ?2").bind(now, row.id).run();
  return reply(req, env, 200, { ...(await summary(db, row.nickname, row.xp, now, parseSolved(row.solved))), token });
}

// GET /api/nickname?name=X -> {available}. Names are public on the leaderboard anyway.
async function nicknameFree(req, env, url, now) {
  const name = url.searchParams.get("name");
  const bad = nicknameError(name);
  if (bad) return reply(req, env, 200, { available: false, reason: bad });
  if (!(await allow(env.DB, `av:${await clientKey(req, env)}`, MIN, 30, now))) return tooMany(req, env);
  const hit = await env.DB.prepare("SELECT 1 AS x FROM scores WHERE nickname_lower = ?1").bind(name.toLowerCase()).first();
  return reply(req, env, 200, hit ? { available: false, reason: "nickname_taken" } : { available: true });
}

// DELETE /api/score {nickname, token}: players remove their own entry (right to deletion).
async function deleteScore(req, env, now) {
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const { nickname, token } = body;
  if (typeof nickname !== "string" || typeof token !== "string") return reply(req, env, 400, { error: "bad_request" });
  const ipHash = await clientKey(req, env);
  if (!(await allow(env.DB, `ip:${ipHash}`, MIN, 10, now))) return tooMany(req, env);
  const row = await env.DB.prepare("SELECT * FROM scores WHERE nickname_lower = ?1").bind(nickname.toLowerCase()).first();
  if (!row || !(await authed(env.DB, row, token))) return reply(req, env, 403, { error: "bad_token" });
  await env.DB.prepare("DELETE FROM sessions WHERE score_id = ?1").bind(row.id).run();
  await env.DB.prepare("DELETE FROM scores WHERE id = ?1").bind(row.id).run();
  return reply(req, env, 200, { deleted: true });
}

// Retention: old entries and expired rate-limit rows. Runs from the cron trigger, never per request.
export async function purge(db, now) {
  await db.prepare("DELETE FROM scores WHERE updated_at < ?1").bind(now - RETENTION_MS).run();
  await db.prepare("DELETE FROM sessions WHERE score_id NOT IN (SELECT id FROM scores)").run();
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
