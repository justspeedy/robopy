// Leaderboard API client. Never throws: every call resolves to {ok, ...} so the game is never blocked by the network.
import { API_BASE } from "./config.js";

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
export const submitScore = (nickname, token, solved, fetchImpl) =>
  call("POST", "/api/score", { nickname, ...(token ? { token } : {}), solved }, fetchImpl);

export const deleteEntry = (nickname, token, fetchImpl) => call("DELETE", "/api/score", { nickname, token }, fetchImpl);

// Maps a server error code to the key of the nickname dialog message.
export function nickErrorKey(error) {
  return { bad_nickname: "nick.chars", nickname_blocked: "nick.blocked", nickname_taken: "nick.taken", no_verified_levels: "nick.noLevel", bad_token: "nick.taken" }[error] ?? "nick.network";
}
