# Pet, rank and leaderboard: spec

Status: draft for implementation. One source of truth for the client, the server and the tests: the pure module `src/pet.js` holds all XP, level, stage and rank math.

## 1. XP rules

- A level gives XP **only the first time it is solved**. Replays give 0 XP.
- XP for the first solve = `max(5, 30 - 10 * hints)`, where `hints` = hints opened for that level at the moment of the first solve (0 to 3).
- Total XP = sum over solved levels. XP never decreases. The leaderboard sorts by total XP.

| Hints used | XP for the level |
|---|---|
| 0 | 30 |
| 1 | 20 |
| 2 | 10 |
| 3 | 5 (floor, so even a level solved with all hints still counts) |

Max XP: 180 with the current 6 levels, 450 with 15 levels (all without hints).

## 2. Pet levels, stages and rank badges

**Pet level.** XP needed to go from level `n` to `n+1` = `30 + 15 * (n - 1)`. Every level-up costs more than the one before. The pet starts at level 1 with 0 XP.
Total XP needed to reach level `L` = `15 * (L - 1) * (L + 2) / 2` (always a whole number). No hard cap: the formula just keeps going, the UI shows "Lv N".

| Pet level | XP to next level | Total XP to reach it | Clean levels (30 XP each) |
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

Check: a player with 15 levels and hint penalties of at most 45 XP in total (for example four levels with one hint) still reaches legend; with 3 hints on a few levels it gets hard, which is the point.

Events: **level-up** fires when the pet level rises after a win; **evolution** fires when the stage changes (always together with a level-up). Both play inside `celebrate()` (with reduced motion: text only).

## 3. Client state

Stored inside the existing `robopy.progress` object in localStorage:

```json
{ "xp": 50, "nickname": "Speedy42", "token": "<secret, from server>", "xpAwarded": { "01": 30, "02": 20 } }
```

`xpAwarded` makes "first solve only" work and is the list the client submits. The game works fully without the API: leaderboard calls are fire-and-forget, errors only show a small note.

## 4. API contract (Cloudflare Worker + D1)

Base URL is set in `src/config.js` (`API_BASE`, empty string = leaderboard off). JSON only, UTF-8, max body 64 KB. CORS allows only the configured origins.

### POST /api/score

Request:

```json
{
  "nickname": "Speedy42",
  "token": "optional on the first submit, required afterwards",
  "solved": { "01": { "actions": ["move", "move", "turn_left"], "hints": 1 } }
}
```

- `actions`: only command names, at most 500 per level, only commands the level allows.
- The Worker re-simulates every list with the same `src/engine.js` against the level JSON. Only verified wins count.
- XP is computed on the server from verified levels and the `hints` value (0 to 3, clamped). The client XP is never sent or trusted. `hints` cannot be verified (a cheater can claim 0 hints), which is accepted.
- New nickname: the Worker creates the player and returns a fresh random token **once**. Only its SHA-256 hash is stored.
- Existing nickname: the token must match the stored hash, otherwise 403. Stored XP = max(old, new).

Responses:

| Status | Body |
|---|---|
| 200 | `{ "nickname", "xp", "level", "stage", "rank", "position", "token" (only on creation), "rejected": ["03"] }` |
| 400 | `{ "error": "bad_request" \| "bad_nickname" \| "nickname_blocked" \| "no_verified_levels" }` |
| 403 | `{ "error": "bad_token" }` |
| 409 | `{ "error": "nickname_taken" }` |
| 413 | `{ "error": "too_large" }` |
| 429 | `{ "error": "rate_limited" }` with `Retry-After` |

`rejected` lists level ids whose action list did not win (not counted).

### DELETE /api/score

Body `{ "nickname", "token" }`. Deletes the player's own entry for good (200 `{ "deleted": true }`). Wrong or missing token: 403. The game offers this as "Delete my entry". The nickname is free again afterwards.

### GET /api/leaderboard?limit=20

`limit` 1 to 50, default 20. Sorted by total XP descending, ties by earlier `updated_at`. `level` is the pet level, computed from XP.

```json
{ "entries": [ { "position": 1, "nickname": "Speedy42", "xp": 150, "level": 5, "stage": "teen", "rank": "gold" } ] }
```

Cached for 30 seconds. No tokens, hashes or IPs are ever returned.

## 5. Nickname rules

3 to 16 characters, only letters (A-Z, a-z), digits, `_` and `-`. Unique case-insensitive. A simple German + English profanity filter (leetspeak normalised, so `sh1t` is caught) plus reserved names (admin, robopy, ...) are blocked. The filter is basic on purpose: it lowers risk, it does not remove it.

## 6. Anti-cheat and abuse limits

- Server re-simulation of every action list (see above), server-side XP.
- Per-player secret token (256-bit random), only its hash is stored, compared in constant time.
- Rate limit in D1: 10 write requests per minute and 5 new nicknames per day per client (IPv6 grouped by /64 prefix, hashed); 30 POSTs per hour per nickname. Malformed requests are refused before any database access, and a blocked caller costs a read, not a write. Body limit 64 KB checked from `Content-Length` before reading, JSON content type required.
- Retention: a daily cron trigger deletes entries that were not updated for 12 months and expired rate-limit rows.
- Level list on the server is generated from `levels/index.json`; a test fails if they differ.

## 7. Privacy

No email, no login, no name. Stored per player: nickname, XP, stage, token hash, timestamps. IPs are never stored in plain: only `SHA-256(salt + ip)` in short-lived rate limit rows (deleted after 2 days). The UI shows a short note in DE and EN before the first submit: players choose a nickname that is shown publicly, should not use their real name,, can delete their entry themselves at any time ("Delete my entry" in the game), and that entries inactive for 12 months are deleted automatically.

## 8. Nickname protection and recovery

- Squatting: a new nickname is only created together with at least one verified level (no empty claims), at most 5 new nicknames per day per client, and every entry that is not updated for 12 months is purged automatically, so abandoned names come back.
- Lost token (player cleared the browser or switched device): the old entry cannot be taken over, that is intended. Recovery is manual: the player asks the owner of the project, who checks the nickname and runs

```bash
wrangler d1 execute robopy --remote --command "DELETE FROM scores WHERE nickname_lower = 'the_nickname_lowercase'"
```

  The player then claims the nickname again and gets a new token. Nobody else can do this for them, because only the project owner has the Cloudflare access.
- Recommended at the edge (Cloudflare dashboard, not in code): a rate limiting rule on `/api/score` in front of the Worker, for example 30 requests per minute per IP.
