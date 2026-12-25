# Pet, rank and leaderboard: spec

Status: implemented. One source of truth for the client, the server and the tests: the pure module `src/pet.js` holds all XP, level, stage and rank math.

## 1. XP rules

- A level gives XP **only the first time it is solved**. Replays give 0 XP.
- XP for the first solve = `max(5, base - 10 * hints - 2 * min(failedRuns, 5))`, in `xpForSolve(hints, failedRuns = 0, base = 30)`. `base` comes from the level id (`baseXp(id)` in `src/pet.js`, computed on the server too): levels 01-06 give 30, 07-18 give 40, 19 and up give 50. Penalties stay absolute, the floor stays 5. The table below shows the base-30 levels. (`src/pet.js`, shared by client and server). `hints` = hints opened for that level at the first solve (0 to 3). `failedRuns` = Runs of that level that ended without reaching the goal (wall bump, stopped short, Python error) before the first win. A first-try win has 0 failed runs and keeps full XP. The attempt penalty is at most 10 XP (5 failed runs or more); the floor stays 5.
- Total XP = sum over solved levels. XP never decreases. The leaderboard sorts by total XP.

| Hints used | XP for the level |
|---|---|
| 0 | 30 |
| 1 | 20 |
| 2 | 10 |
| 3 | 5 (floor, so even a level solved with all hints still counts) |

With failed runs subtract 2 per failed run (max 10): 0 hints gives 30 / 28 / 26 / 24 / 22 / 20 for 0 to 5+ failed runs; 1 hint gives 20 down to 10; 2 hints give 10 down to 5 (floor); 3 hints always 5.

Max XP for a clean first try on all 30 levels is 6×30 + 12×40 + 12×50 = 1260. The table above is the 30-XP levels (01-06). A no-hint solve with 5 or more failed runs gives base − 10, so 20, 30 or 40 depending on the tier.

## 2. Pet levels, stages and rank badges

**Pet level.** XP needed to go from level `n` to `n+1` = `30 + 15 * (n - 1)`. Every level-up costs more than the one before. The pet starts at level 1 with 0 XP.
Total XP needed to reach level `L` = `15 * (L - 1) * (L + 2) / 2` (always a whole number). No hard cap: the formula just keeps going, the UI shows "Lv N".

| Pet level | XP to next level | Total XP to reach it | Clean levels (30 XP each; at 20 XP per level multiply by 1.5) |
|---|---|---|---|
| 1 | 30 | 0 | 0 |
| 2 | 45 | 30 | 1 |
| 3 | 60 | 75 | 2.5 |
| 4 | 75 | 135 | 4.5 |
| 5 | 90 | 210 | 7 |
| 6 | 105 | 300 | 10 |
| 7 | 120 | 405 | 13.5 |
| 8 | 135 | 525 | 17.5 |
| 9 | 150 | 660 | 22 |
| 10 | 165 | 810 | 27 |
| 11 | 180 | 975 | 32.5 |
| 12 | 195 | 1155 | 38.5 |
| 13 | 210 | 1350 | 45 |
| 14 | 225 | 1560 | 52 |
| 15 | 240 | 1785 | 59.5 |

**Stage (look) and rank badge** switch at pet levels. The badge belongs to the stage.

| Stage | From pet level | Total XP | Rank badge | Reached by |
|---|---|---|---|---|
| egg | 1 | 0 | none | start |
| baby | 2 | 30 | bronze | first level solved cleanly |
| kid | 4 | 135 | silver | all 6 current levels clean (180 XP) |
| teen | 5 | 210 | gold | 7 clean levels |
| legend | 7 | 405 | diamond | 13.5 of 15 clean levels, so about all of them (max is 450 XP) |
| master | 11 | 975 | master | long-term goal: reachable with the 30-level game (see level XP tiers); art by the Web Designer, `src/pet-art.js` |

Check: a player with 15 levels and hint and attempt penalties of at most 45 XP in total (for example four levels with one hint) still reaches legend; with 3 hints on a few levels it gets hard, which is the point.

Events: **level-up** fires when the pet level rises after a win; **evolution** fires when the stage changes (always together with a level-up). Both play inside `celebrate()` (with reduced motion: text only).

## 3. Client state

Stored inside the existing `robopy.progress` object in localStorage:

```json
{ "xp": 50, "nickname": "Speedy", "token": "<secret session token, from server>", "xpAwarded": { "01": 30, "02": 20 } }
```

The password is never stored on the device (only in the input field while the player types it). `xpAwarded` makes "first solve only" work and is the list the client submits. The game works fully without the API: leaderboard calls are fire-and-forget, errors only show a small note.

## 4. API contract (Cloudflare Worker + D1)

Base URL is set in `src/config.js` (`API_BASE`, empty string = leaderboard off). JSON only, UTF-8, max body 128 KB. CORS allows only the configured origins.

### POST /api/score

Request:

```json
{
  "nickname": "Speedy",
  "password": "only when creating the account (10 to 128 characters)",
  "token": "not on creation, required afterwards (session token)",
  "solved": { "01": { "actions": ["move", "move", "turn_left"], "hints": 1 } }
}
```

- `actions`: either a list of command names or the compact run-length string the game sends (`m` = move, `l` = turn_left, a count in front repeats: `"4ml2m"`). At most 1500 actions per level (`MAX_ACTIONS` in `src/engine.js`), only commands the level allows; a malformed string gives 400.
- The Worker re-simulates every list with the same `src/engine.js` against the level JSON. Only verified wins count.
- XP is computed on the server from verified levels the `hints` value (0 to 3) and the `attempts` value (integer 0 to 1000, missing = 0 for older clients; counted at most 5 in the formula). The client XP is never sent or trusted. `hints` and `attempts` cannot be verified (a cheater can claim 0), which is accepted. The client counts failed runs per level in `localStorage` (`progress.attempts`, survives a reload, removed once the level is solved) and sends it as `attempts` inside each `solved` entry, e.g. `{ "actions": [...], "hints": 1, "attempts": 2 }`. XP already awarded never changes: the merge keeps the best XP per level.
- New nickname: needs a `password` (10 to 128 characters, else 400 `bad_password`). Passwords that are too common are refused with 400 `weak_password`: a bundled list of about 10,000 common passwords (SecLists 10k + German kid words, `server/src/common-passwords.js`, ~70 KB), also when digits or symbols are added at the end (`fussball2015!`), plus all-digit and one-repeated-character passwords. Passphrases such as three random words pass. The Worker hashes it with PBKDF2-SHA256 (WebCrypto, 100000 iterations, 16 random salt bytes per player) and stores `password_hash`, `password_salt` and `password_iter`. The iteration count is stored per row: raise `ITERATIONS` in `server/src/password.js` later and old rows still log in, and are re-hashed at their next login. It returns a fresh random token **once**; only its SHA-256 hash is stored.
- Existing nickname: a session token must match (the creation token is a session too, valid 90 days), otherwise 403. XP is merged across devices: best XP per level, total never lower (`solved` column, JSON `{levelId: xp}`).
- Old entries made before accounts have no password: they cannot log in, but their token may set one once by sending `password`.

Responses:

| Status | Body |
|---|---|
| 200 | `{ "nickname", "xp", "level", "stage", "rank", "position", "solved": {"01": 30}, "token" (only on creation), "rejected": ["03"] }` |
| 400 | `{ "error": "bad_request" \| "bad_nickname" \| "bad_password" \| "nickname_blocked" \| "no_verified_levels" }` |
| 403 | `{ "error": "bad_token" }` |
| 409 | `{ "error": "nickname_taken" }` |
| 413 | `{ "error": "too_large" }` |
| 429 | `{ "error": "rate_limited" }` with `Retry-After` |

`rejected` lists level ids whose action list did not win (not counted).

### POST /api/login

Body `{ "nickname", "password" }`. Returns 200 `{ nickname, token, xp, level, stage, rank, position, solved }` with a **fresh session token** for this device (only its SHA-256 is stored; at most 5 sessions per player, the oldest falls out; a session is valid for 90 days from login, then the player logs in again). The client then sets `xp = max(local, server)`, merges the solved levels and syncs its own solved levels back.

- Wrong password, unknown nickname and old entries without password all give the same answer: 403 `{ "error": "bad_login" }` after the same PBKDF2 work (no user enumeration by answer or timing). The hash is compared in constant time.
- Limits: 5 failed tries per nickname per 10 minutes, 20 failed tries per client per 10 minutes, and 20 failed tries per nickname per 24 hours which blocks that nickname's login for 1 hour (repeats while guessing goes on). While limited: 429, even with the right password. Plus 10 requests per minute per client. A failed login costs one batched D1 write for the three counters (plus the block marker when it triggers). Successful logins do not count as failures. Known tradeoff: someone can lock a nickname's login for 10 minutes by guessing wrongly on purpose; the game keeps working with the session token already on the device.
- Passwords are never logged and never sent anywhere except this endpoint and the create call.

### POST /api/logout

Body `{ "token" }`. Deletes that session. Always 200 `{ "loggedOut": true }` (unknown tokens too, so it reveals nothing). The game has a "Log out" button in the ranking; the token is also dropped locally. A session that expired (or was ended) shows up as 403 `bad_token` on sync; the client then forgets it and the player logs in again.

### GET /api/nickname?name=Speedy

Returns `{ "available": true }` or `{ "available": false, "reason": "nickname_taken" | "bad_nickname" | "nickname_blocked" }`. The game asks when the player leaves the nickname field, before the password. Honest note: this does reveal whether a name exists, also for names that are not in the top 50 of the public leaderboard. Sign-up (409 `nickname_taken`) reveals exactly the same, so the endpoint adds no new leak; it is limited to 20 requests per 10 minutes per client so the name list cannot be enumerated quickly. The names are pseudonyms, letters only, no personal data.

### DELETE /api/score

Body `{ "nickname", "token" }` (session token) **or** `{ "nickname", "password" }` for a player with no valid session on the device. The password variant runs exactly the login checks (10 requests per minute per client, failure counters, 24 h block, same PBKDF2 work for unknown names, same 403 `bad_login`, 429 when limited), so it is no cheaper to guess passwords here than at login. Deletes the player's own entry and all sessions for good (200 `{ "deleted": true }`). Wrong or missing token: 403. The game offers this as "Delete my entry" on the main screen (link under the pet card), at any time: with a valid session one confirmation, otherwise nickname + password (also if the session expired or the player is logged out). Afterwards the local nickname and token are cleared, pet and XP stay on the device, and the player can sign up again. The nickname is free again afterwards.

### GET /api/leaderboard?limit=20

`limit` 1 to 50, default 20. Sorted by total XP descending, ties by earlier `updated_at`. `level` is the pet level, computed from XP.

```json
{ "entries": [ { "position": 1, "nickname": "Speedy", "xp": 150, "level": 5, "stage": "teen", "rank": "gold" } ] }
```

Cached for 30 seconds. No tokens, hashes or IPs are ever returned.

## 5. Nickname rules

3 to 16 characters, **letters only** (A-Z, a-z): no digits, `_` or `-`. Unique case-insensitive (the `nickname_lower` UNIQUE column, taken name = 409 `nickname_taken`). Look-alike names such as `Alice` and `AIice` are different names on purpose. A simple German + English profanity filter plus reserved names (admin, robopy, ...) are blocked. The filter is basic on purpose: it lowers risk, it does not remove it.

## 6. Anti-cheat and abuse limits

- Server re-simulation of every action list (see above), server-side XP.
- Passwords: PBKDF2-SHA256, 100000 iterations, per-player salt, constant-time compare, login lockout (see POST /api/login).
- Per-player secret token (256-bit random), only its hash is stored, compared in constant time.
- Rate limit in D1: 10 write requests per minute and 5 new nicknames per day per client (IPv6 grouped by /64 prefix, hashed); 30 POSTs per hour per nickname. Malformed requests are refused before any database access, and a blocked caller costs a read, not a write. Body limit 128 KB: checked from `Content-Length` when sent, and enforced by a capped reader that stops at the limit (also for chunked requests without the header), JSON content type required.
- Retention: a daily cron trigger deletes entries that were not updated for 12 months and expired rate-limit rows.
- Level list on the server is generated from `levels/index.json`; a test fails if they differ.

## 7. Privacy

No email, no name. Stored per player: nickname, password hash + salt (never the password), XP, stage, solved levels, token hashes, timestamps. IPs are never stored in plain: only `SHA-256(salt + ip)` in short-lived rate limit rows (deleted after 2 days). The UI shows a short note in DE, EN, and ES before the first submit: players choose a nickname that is shown publicly, should not use their real name,, can delete their entry themselves at any time ("Delete my entry" on the main screen, with a session or with nickname + password), that there is **no password recovery**, and that entries inactive for 12 months are deleted automatically.

## 8. Nickname protection and recovery

- Squatting: a new nickname is only created together with at least one verified level (no empty claims), at most 5 new nicknames per day per client, and every entry that is not updated for 12 months is purged automatically, so abandoned names come back.
- Another device: log in with nickname + password. **There is no password recovery** (no email, nothing to verify against). A player who loses the password starts over with a new nickname; the dialog says so in DE, EN, and ES. The old entry disappears after 12 months of inactivity, or the project owner can remove it on request: the player asks the owner of the project, who checks the nickname and runs

```bash
wrangler d1 execute robopy --remote --command "DELETE FROM scores WHERE nickname_lower = 'the_nickname_lowercase'"
```

  The player then claims the nickname again with a new password. Nobody else can do this for them, because only the project owner has the Cloudflare access.
- Recommended at the edge (Cloudflare dashboard, not in code): a rate limiting rule on `/api/score` in front of the Worker, for example 30 requests per minute per IP.

## 9. Deploy: D1 migration

Existing database (made before accounts): run once, in this order, `wrangler d1 execute robopy --remote --file=server/migrations/001_accounts.sql` (adds `password_hash`, `password_salt`, `solved`, the `sessions` table) and `--file=server/migrations/002_security.sql` (adds `password_iter`). New database: `server/schema.sql` already contains everything.

## 10. Token storage

The session token lives in `localStorage` (`robopy.progress`). That is a deliberate tradeoff: the game stays logged in after closing the tab. The page has no user-controlled HTML (nicknames are rendered with `textContent`, no third-party scripts), so the main way to lose a token is a shared browser. Mitigations: tokens expire after 90 days, "Log out" ends the session on the server, the password is never stored.
