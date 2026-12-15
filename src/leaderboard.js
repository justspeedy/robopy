// Leaderboard API client. Never throws: every call resolves to {ok, ...} so the game is never blocked by the network.
import { API_BASE } from "./config.js";
import { encodeActions } from "./engine.js";

export const enabled = () => API_BASE !== "";

async function call(method, path, body, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(API_BASE + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...data } : { ok: false, status: res.status, error: data.error ?? "server_error" };
  } catch {
    return { ok: false, status: 0, error: "network" };
  }
}

export const getBoard = (fetchImpl) => call("GET", "/api/leaderboard?limit=20", null, fetchImpl);

// solved: {levelId: {actions: [cmd], hints}}. The server re-plays every level, so nothing here is trusted.
// actions go over the wire run-length encoded ("4ml2m"): 30 levels stay far below the body limit
const packSolved = (solved) =>
  Object.fromEntries(Object.entries(solved ?? {}).map(([id, s]) => [id, Array.isArray(s?.actions) ? { ...s, actions: encodeActions(s.actions) } : s]));
export const submitScore = (nickname, token, solved, fetchImpl, password) =>
  call("POST", "/api/score", { nickname, ...(token ? { token } : {}), ...(password ? { password } : {}), solved: packSolved(solved) }, fetchImpl);

// New account: nickname + password + the levels solved so far. The password is only ever sent to the API, never stored.
export const createAccount = (nickname, password, solved, fetchImpl) => submitScore(nickname, null, solved, fetchImpl, password);

// Log in on another device: returns a session token (no password is kept) plus XP and solved levels.
export const login = (nickname, password, fetchImpl) => call("POST", "/api/login", { nickname, password }, fetchImpl);

// {ok, available, reason?}: is this nickname free?
export const checkName = (nickname, fetchImpl) => call("GET", `/api/nickname?name=${encodeURIComponent(nickname)}`, null, fetchImpl);

// Ends this device's session on the server (the caller also drops the token locally).
export const logout = (token, fetchImpl) => call("POST", "/api/logout", { token }, fetchImpl);

export const deleteEntry = (nickname, token, fetchImpl) => call("DELETE", "/api/score", { nickname, token }, fetchImpl);

// No session on this device: nickname + password delete the entry (same limits as login). The password is never stored.
export const deleteWithPassword = (nickname, password, fetchImpl) => call("DELETE", "/api/score", { nickname, password }, fetchImpl);

// Maps a server error code to the key of the nickname dialog message.
export function nickErrorKey(error) {
  return { bad_nickname: "nick.chars", nickname_blocked: "nick.blocked", nickname_taken: "nick.taken", no_verified_levels: "nick.noLevel", bad_token: "nick.taken", bad_password: "nick.pwShort", weak_password: "nick.pwWeak", bad_login: "nick.badLogin", rate_limited: "nick.tooMany", bad_request: "nick.badLogin" }[error] ?? "nick.network";
}
