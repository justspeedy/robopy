# Pet, rank and leaderboard: spec

Status: draft for implementation. One source of truth for the client (`src/pet.js`) and the server (`server/`).

## 1. XP rules

- A level gives XP **only the first time it is solved**. Replays give 0 XP.
- XP for the first solve = `max(40, 100 - 20 * hints)`, where `hints` = hints opened for that level at the moment of the first solve (0 to 3).
- Total XP = sum over solved levels. XP never decreases.

| Hints used | XP for the level |
|---|---|
| 0 | 100 |
| 1 | 80 |
| 2 | 60 |
| 3 | 40 (floor) |

Max XP with the current 6 levels: 600. With 15 levels: 1500.

## 2. Pet stages and rank badges

One table: the stage follows total XP, the rank badge belongs to the stage.

| Stage | Total XP from | Rank badge | Roughly |
|---|---|---|---|
| egg | 0 | none | start |
| baby | 100 | bronze | first level solved |
| kid | 300 | silver | 3 levels |
| teen | 600 | gold | 6 levels without hints |
| legend | 1000 | diamond | needs levels 7+ |

Evolution event: the stage changes when XP crosses a threshold. A level-up event fires on every win that gives XP > 0. Both play inside `celebrate()` (no events with reduced motion, only text).

## 3. Client state

Stored inside the existing `robopy.progress` object in localStorage:

```json
{ "xp": 180, "nickname": "Speedy42", "token": "<secret, from server>", "xpAwarded": { "01": 100, "02": 80 } }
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
| 200 | `{ "nickname", "xp", "stage", "rank", "position", "token" (only on creation), "rejected": ["03"] }` |
| 400 | `{ "error": "bad_request" \| "bad_nickname" \| "nickname_blocked" }` |
| 403 | `{ "error": "bad_token" }` |
| 409 | `{ "error": "nickname_taken" }` |
| 413 | `{ "error": "too_large" }` |
| 429 | `{ "error": "rate_limited" }` with `Retry-After` |

`rejected` lists level ids whose action list did not win (not counted).

### GET /api/leaderboard?limit=20

`limit` 1 to 50, default 20. Sorted by XP descending, ties by earlier `updated_at`.

```json
{ "entries": [ { "position": 1, "nickname": "Speedy42", "xp": 540, "stage": "teen", "rank": "silver" } ] }
```

Cached for 30 seconds. No tokens, hashes or IPs are ever returned.

## 5. Nickname rules

3 to 16 characters, only letters (A-Z, a-z), digits, `_` and `-`. Unique case-insensitive. A simple German + English profanity filter (leetspeak normalised, so `sh1t` is caught) plus reserved names (admin, robopy, ...) are blocked. The filter is basic on purpose: it lowers risk, it does not remove it.

## 6. Anti-cheat and abuse limits

- Server re-simulation of every action list (see above), server-side XP.
- Per-player secret token (256-bit random), only its hash is stored, compared in constant time.
- Rate limit in D1: 10 POSTs per minute and 5 new nicknames per day per IP hash; 30 POSTs per hour per nickname.
- Level list on the server is generated from `levels/index.json`; a test fails if they differ.

## 7. Privacy

No email, no login, no name. Stored per player: nickname, XP, stage, token hash, timestamps. IPs are never stored in plain: only `SHA-256(salt + ip)` in short-lived rate limit rows (deleted after 2 days). The UI shows a short note in DE and EN before the first submit: players choose a nickname that is shown publicly, should not use their real name, and can ask for deletion.
