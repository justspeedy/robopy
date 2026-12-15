// RoboPy leaderboard Worker. Bindings: DB (D1), SALT (secret), ALLOWED_ORIGINS (var).
import { stageId, rankFor, petLevel } from "../../src/pet.js";
import { nicknameError } from "../../src/nickname.js";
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

async function postScore(req, env, now) {
  const db = env.DB;
  // cheap checks first, no D1 access for malformed requests
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const { nickname, token, solved } = body;
  const nickErr = nicknameError(nickname);
  if (nickErr) return reply(req, env, 400, { error: nickErr });
  if (token !== undefined && typeof token !== "string") return reply(req, env, 400, { error: "bad_request" });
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
    if (!token || !same(await sha256(token), row.token_hash)) return reply(req, env, 403, { error: "bad_token" });
    if (!(await allow(db, `nick:${lower}`, HOUR, 30, now))) return tooMany(req, env);
    const xp = Math.max(row.xp, result.xp); // never lower a score
    await db.prepare("UPDATE scores SET xp = ?1, stage = ?2, levels_solved = ?3, updated_at = ?4 WHERE id = ?5").bind(xp, stageId(xp), Math.max(row.levels_solved, result.verified.length), now, row.id).run();
    return reply(req, env, 200, { nickname: row.nickname, xp, level: petLevel(xp), stage: stageId(xp), rank: rankFor(xp), position: await position(db, xp, now), rejected: result.rejected });
  }

  if (result.xp === 0) return reply(req, env, 400, { error: "no_verified_levels" });
  if (!(await allow(db, `new:${ipHash}`, DAY, 5, now))) return tooMany(req, env);
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  try {
    await db.prepare("INSERT INTO scores (nickname, nickname_lower, token_hash, xp, stage, levels_solved, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)")
      .bind(nickname, lower, await sha256(secret), result.xp, stageId(result.xp), result.verified.length, now).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) return reply(req, env, 409, { error: "nickname_taken" });
    throw e;
  }
  return reply(req, env, 200, { nickname, xp: result.xp, level: petLevel(result.xp), stage: stageId(result.xp), rank: rankFor(result.xp), position: await position(db, result.xp, now), token: secret, rejected: result.rejected });
}

// DELETE /api/score {nickname, token}: players remove their own entry (right to deletion).
async function deleteScore(req, env, now) {
  const body = await readJson(req, env);
  if (body instanceof Response) return body;
  const { nickname, token } = body;
  if (typeof nickname !== "string" || typeof token !== "string") return reply(req, env, 400, { error: "bad_request" });
  const ipHash = await clientKey(req, env);
  if (!(await allow(env.DB, `ip:${ipHash}`, MIN, 10, now))) return tooMany(req, env);
  const row = await env.DB.prepare("SELECT id, token_hash FROM scores WHERE nickname_lower = ?1").bind(nickname.toLowerCase()).first();
  if (!row || !same(await sha256(token), row.token_hash)) return reply(req, env, 403, { error: "bad_token" });
  await env.DB.prepare("DELETE FROM scores WHERE id = ?1").bind(row.id).run();
  return reply(req, env, 200, { deleted: true });
}

// Retention: old entries and expired rate-limit rows. Runs from the cron trigger, never per request.
export async function purge(db, now) {
  await db.prepare("DELETE FROM scores WHERE updated_at < ?1").bind(now - RETENTION_MS).run();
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
      if (url.pathname === "/api/score" && req.method === "DELETE") return await deleteScore(req, env, now);
      if (url.pathname === "/api/leaderboard" && req.method === "GET") return await getLeaderboard(req, env, url);
      return reply(req, env, 404, { error: "not_found" });
    } catch (e) {
      console.error("robopy-api", e?.message); // no request data in logs
      return reply(req, env, 500, { error: "server_error" });
    }
  },
};
