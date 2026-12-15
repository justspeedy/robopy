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
