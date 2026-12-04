# Optional accounts

> **Status:** Built

An account lets a player keep one profile across browsers. It is optional: a guest plays everything, and the game
works when the account service is down or absent (INV-PLATFORM-004). The service runs on Cloudflare's free plan as a
Rust worker over D1 ([ADR 0060](../../adr/0060-optional-accounts.md)).

## Credentials

- **Username.** 3 to 12 characters: ASCII letters, digits, `_` and `-`. The original's login field holds 12
  (`base/client/ui/loginGui.gui`, `txtLoginNick`, `maxLength = "12"`). Unique without regard to case; stored
  lowercase as the canonical form, shown as typed.
- **Password.** 8 to 128 characters. It never leaves the browser. The browser derives a 32-byte key with Argon2id
  (m = 19456 KiB, t = 2, p = 1) and the salt SHA-256(`"botzin-account-v1:"` + canonical username), and sends that
  key. The worker stores only HMAC-SHA256(pepper, user salt ‖ key) with a random 16-byte user salt, and compares in
  constant time.

## Sessions

The scheme follows Lucia's `auth_session.ts`. A token is `id.secret`: the id is 80 random bits in lowercase base32;
the secret is 32 random bytes in base64url, stored as SHA-256. A session expires after 30 days without use and its
last-use time is refreshed at most once an hour. The cookie `botzin_session` is HttpOnly, Secure, SameSite=Lax,
Path=/api/account, and carries Max-Age (400 days, the longest browsers keep) only when the player keeps the session
(REMEMBER ME). The cookie is set once, at login or e-mail verification, and never rewritten: the server's inactivity expiry
ends the session. Requests other than GET
must come from the same origin (`Origin` or `Sec-Fetch-Site`).

The session lives in an HttpOnly cookie rather than a token the page stores: the account routes are served from the
game's own origin (the directory worker forwards `/api/account/*` to the account worker through the `ACCOUNTS`
service binding), so the browser sends the cookie by itself, page scripts can never read it, and the installed PWA
uses it like the page. The account service therefore stays on the game's origin; the game's development server
proxies the routes to `wrangler dev` on port 8789.

Five failed logins for one username make it wait 60 seconds. A wrong username and a wrong password give the same
error. Failed attempts increment the live throttle row atomically; a late failure cannot reset an active lock.
An expired lock starts a new count. A failure to write or clear the throttle answers 503 `storage_unavailable`.

## Routes

All bodies are JSON. Paths are under `/api/account/`.

| Route           | Body                                                           | Answer                                                                                                         |
| --------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET health`    |                                                                | 200 `{ "ok": true }`                                                                                           |
| `GET session`   |                                                                | 200 `{ "username" }` or 401                                                                                    |
| `POST feedback` | `{ "subject", "text", "settings"?, "levers"?, "screenshot"? }` | 201 `{ "ok": true }`, 400 `invalid_feedback` or 503 `storage_unavailable`                                      |
| `POST register` | see [E-mail verification](#e-mail-verification)                | 202 `{ "username" }`, no cookie; 409 taken                                                                     |
| `POST login`    | `{ "username", "key", "remember", "locale"? }`                 | 200 `{ "username", "fields", "revision" }` and the cookie; 401; 403 `email_unverified`; 429 `{ "retryAfter" }` |
| `POST verify`   | `{ "token" }`                                                  | 200 `{ "username", "fields", "revision" }` and the cookie; 410 `verify_expired`                                |
| `POST logout`   |                                                                | 204, session revoked, cookie cleared; 503 `storage_unavailable`, cookie unchanged                              |
| `GET profile`   |                                                                | 200 `{ "fields", "revision" }` or 401                                                                          |
| `PATCH profile` | `{ "set": { field: value }, "remove": [field] }`               | 200 `{ "revision" }`, 401 or 409 `profile_conflict`                                                            |

`fields` maps a profile field name to its stored string. Service errors carry `{ "error": "<code>" }`.
Bodies are capped at 64 KiB, except `register`, `profile`, `feedback` and `/internal/progression/*` (1 MiB). The worker
checks both the declared length and the streamed byte count before copying a chunk; excess returns 413. The service
also checks its received body, returning `request_too_large`.

Players can submit anonymous feedback without signing in. Both fields must contain non-whitespace text.
The subject accepts 160 Unicode scalar values and the Markdown text accepts 8,000. Administrators can
read reports in the accounts D1 console with `SELECT subject, text, settings, levers, created_at FROM feedback ORDER BY id DESC`.
Each row stores the original text, a generated ID and the server receipt time in Unix seconds. The optional
`settings` and `levers` fields independently accept JSON objects. D1 stores each serialized object in its own
column, or SQL NULL when omitted. The optional `screenshot` accepts a JPEG data URL up to 500 KiB decoded.
The `screenshot` column stores the JPEG bytes as a BLOB, or SQL NULL when omitted.

## Bot protection

Cloudflare Turnstile guards `register`, `login` and `forgot` (never `verify`, whose token is the proof) using the worker secret `TURNSTILE_SECRET_KEY`.
The page reads the public site key from `PUBLIC_BOTZIN_TURNSTILE_SITE_KEY` and Cloudflare's script URL from
`PUBLIC_BOTZIN_TURNSTILE_SCRIPT` at build time. The widget is in Managed
mode and renders with `appearance: "interaction-only"`, so players see it only when Cloudflare asks for an
interaction. The request body carries the token as `turnstile`. The worker verifies it with `siteverify`, passing the
`CF-Connecting-IP` address and the action `botzin-account`. A missing or refused token answers 403
`{ "error": "turnstile_failed" }`. Each token is used once, and the page resets the widget after every attempt.
Only explicit `ENVIRONMENT=development` permits a missing or blank secret to disable verification. Elsewhere a
missing secret or a verification transport failure answers 403 `turnstile_failed`; a page without the site key
loads no widget, but cannot bypass the deployed worker.

## E-mail verification

A new account needs an e-mail address, and nobody logs in to it until its owner opens the link sent to that address
(owner, 2026-12-01). An `email` is at most 254 characters, `local@domain`, with no spaces and with a dot in the
domain. The worker stores it lowercase and never returns it. Several accounts may share one address.

- **Register.** `POST register` `{ "username", "key", "remember", "fields", "email", "locale", "turnstile"? }`. A
  missing or malformed `email` answers 400 `{ "error": "invalid_email" }`. When no e-mail adapter is configured it
  answers 503 `{ "error": "email_unavailable" }` and creates nothing. Otherwise it stores the account and its fields
  unverified, sends the link and answers 202 `{ "username" }` with no cookie and no session. A failed send still
  answers 202; the next login sends the link again.
- **Log in.** The right username and key for an unverified account answer 403 `{ "error": "email_unverified" }`
  with no cookie, and send a new link (in the body's `locale`, `en` when absent) unless one was sent in the last 5
  minutes. A wrong key answers 401 as for any account, so only the account's owner learns that it is unverified.
- **Verify.** `POST verify` `{ "token" }` marks the account verified, spends the token and answers as a login does:
  200 `{ "username", "fields", "revision" }` and the session cookie, kept or not as `remember` said at registration.
  An unknown, spent or expired token answers 410 `{ "error": "verify_expired" }`.
- **Token.** 32 random bytes in base64url, stored as SHA-256 in `email_verifications` beside the registration's
  `remember`. A new link replaces the account's earlier one. A token lasts 24 hours and works once.
  Replacement links are stored only while the intended address is still current and the account is unverified.
- **Link.** `<site>/<en|br>/#verify=<token>`, with `<site>` as for the reset link. The page calls `verify`, then does
  what a login does (replaces the local profile with the account's and reloads). A refused token opens the login
  screen with the expired-link message.
- **Message.** The template `verify-email`, authored and rendered like the reset message, with the placeholders
  `{{username}}`, `{{link}}`, `{{hours}}` and `{{assets}}`.
- **Unverified accounts.** An unverified account holds its username while its link is live. Once the link has
  expired, a registration for that username replaces the account. A completed password reset also verifies the
  account, because it proves the same address.
- **Earlier accounts.** Accounts created before the migration `0004_email_verification.sql` count as verified
  (`email_verified_at` is their creation time), with or without an address.

## Password reset

A reset link goes to the account's e-mail address. A logged-in player sets or clears the address with `PUT email`
`{ "email": string | null }`; that change is not verified. Changing or clearing the address invalidates outstanding reset and verification tokens
in the same SQL write (migration `0005_credential_revocation.sql`).

| Route              | Body                                     | Answer                                                                                                                                   |
| ------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST forgot`      | `{ "username", "locale", "turnstile"? }` | 202 `{}` whether or not the account exists or has an e-mail; 503 `{ "error": "email_unavailable" }` when no e-mail adapter is configured |
| `POST reset/check` | `{ "token" }`                            | 200 `{ "username" }`; 410 `{ "error": "reset_expired" }`                                                                                 |
| `POST reset`       | `{ "token", "key" }`                     | 204: new salt and hash, every session of the account deleted, token spent; 410 `reset_expired`; 503 `storage_unavailable`                |
| `PUT email`        | `{ "email" }`                            | 204, or 401                                                                                                                              |

- **Token.** 32 random bytes in base64url, stored as SHA-256 in `password_resets`. A new request replaces the
  account's earlier token. A token lasts 30 minutes and works once. An account receives at most one e-mail every 5
  minutes, and the worker answers 202 either way. Issuance checks the current recipient in SQL before saving the link.
- **Consumption.** The credential write checks the exact live token hash and expiry; the same SQL operation
  revokes every session and removes all reset and verification tokens. Only one concurrent reset can succeed; an
  expired, already consumed or superseded token cannot change credentials.
- **Link.** `<site>/<en|br>/#reset=<token>`. `<site>` is the var `ACCOUNT_SITE_URL`. When it is unset, the request's
  origin serves only if it is loopback (local development); otherwise `forgot` and `register` answer 503
  `email_unavailable`, because a forged `Host` with a matching `Origin` passes the same-origin check and would put
  another site in a mailed link. The fragment keeps the token out of server logs. The page opens the login screen in reset mode, asks
  `reset/check` for the username (the client key's salt needs it), derives the new key and sends `reset`. The player
  then logs in as usual.
- **Message.** Templates are authored in MJML with EJS copy in `packages/email-templates`, in English and Brazilian
  Portuguese, in the menus' design language (`packages/design-system/DESIGN.md`): the brushed backdrop, the yellow
  mascot pointing at the login panel's steel, the BOTZIN!!! wordmark, an azure display with its rings, and a raised
  silver button (owner, 2026-11-28). The build renders them to
  `apps/accounts/src/email/templates/generated/password-reset.<locale>.{html,txt,subject}`, which are committed, with
  only the placeholders `{{username}}`, `{{link}}`, `{{minutes}}` and `{{assets}}` left in. The worker fills them in,
  HTML-escaped in the HTML.
- **Pictures.** `apps/accounts/build.rs` crops the wordmark, the mascot (its bottom and right edges faded to
  transparent), the backdrop light and the panel steel from the original Portuguese login art; nothing derived from
  the originals is committed. Verification and reset e-mails use the game’s `PUBLIC_ASSETS_BASE_URL`.
  For a base ending in `/assets`, the four public PNGs live in the sibling `/email/<version>/` directory.
  `apps/accounts/email-art-version.txt` pins the hash of their bytes even when the release builds without originals.
  With the CDN unset, the local Worker serves the pictures at `<site>/api/account/email/<version>/<name>.png`.

### E-mail adapters

The worker reaches e-mail through one port, the way a site can treat its CMS as a swappable adapter:

- **Port.** `EmailAdapter` in `apps/accounts/src/email/adapter.rs`, named for what accounts need: `send(message)`.
  The message is the domain type `OutgoingEmail { to, subject, html, text }`. A failed send returns an error, never
  panics. An adapter does not cache, retry or render.
- **Adapters.** One module per provider, under `apps/accounts/src/email/adapters/`. `log` writes the recipient and
  the action link to the worker log, for development and tests. `disabled` refuses every send. `cloudflare` sends through the Worker's `send_email` binding `EMAIL`, from `EMAIL_FROM`
  (`noreply@botzin.assisr.com`, an onboarded Email Sending domain). On the Workers Free plan it reaches only the
  account's verified destination addresses. A new provider, such as Resend, is one new module and one line in the
  source.
- **Source.** `apps/accounts/src/email/source.rs` picks the adapter from the var `EMAIL_ADAPTER`: `log`, `cloudflare`, or `disabled`
  when the var is unset or unknown. The picked adapter decides whether `forgot` answers 503.
- **Service.** The account service renders the template, calls the adapter, and turns its error into a logged
  failure. A failed send still answers 202, so nothing reveals whether the account exists.

## Profile

The account owns the whole player profile: every field under the browser's `botzin.player.v1.<id>.` storage
namespace, including fields added later. Only device-only fields stay local: `room` (the live seat credential) and
`avatar.recovery` (crash recovery of the avatar save). A field name matches `^[a-z0-9][a-z0-9._-]{0,63}$`; a value is
at most 64 KiB; a profile holds at most 64 fields and 512 KiB.

- **Register** uploads the guest's current fields, so the account starts from what the player has. The player stays
  a guest until the verification link logs them in.
- **Log in** replaces every local field with the account's and removes local fields the account lacks, then reloads
  the page.
- **Boot** with a live session pulls the account's fields before anything reads the profile. If the service does not
  answer in time, the game starts with the local copy.
- **Changes** while logged in are sent as PATCH, field by field. The server checks the authenticated account
  snapshot's `profile_revision` in the atomic batch for every field write and removal, then increments that revision.
  If another patch advanced it first, the entire stale patch changes nothing and returns 409 `profile_conflict`.
  No client-supplied revision is required by this route.
- **Log out** revokes the session matching the cookie id and secret hash. A failed revocation returns 503 and
  leaves the cookie in place for retry; only success clears it. The local copy stays as a guest profile.

## Progression

ADR 0062 owns the rules (`packages/progression`); this worker stores them. `match_awards` is the award ledger (one
row per match and account: `bonus`, `credits`, `state` `pending|committed|rolled_back`, the match end time and the
sorted account set of the match, joined by `|`, for historical opponent-set queries). `accounts` carries the committed
totals: `committed_points`, `committed_credits`, `highest_level` (never lowered), `points_reached_at` (end time of
the committed match that last changed the points; first ranking tie-break) and `ranked_matches`. The room gate, the
badge, the level and the ranking read only these. The client-written profile fields `points`, `level` and `credits`
are never read for gating or ranking.

**Lifecycle.** The directory writes a match's awards **pending** at the verdict; a `MatchValidator` re-simulates and
**commits** them with its own values, or **rolls them back**. A pending award is idempotent per (match, account). A
commit applies once: it replaces the pending values, adds them to the totals, recomputes the level with
the same thresholds as `level_for(points, highest_level)` and moves `points_reached_at` only when the points
change; a repeat gets `already_committed`. A committed award is never changed or reverted; a rollback only drops pending rows; a commit
after a rollback gets `rolled_back` and applies nothing. A pending row the commit leaves out is rolled back. The transaction guards
the relative totals update against the live ledger row and only replaces a pending ledger row (or inserts a missing
one). Neither duplicate commits nor a commit racing a rollback can apply a settled
award twice. SQL computes `highest_level` from the live post-award points (thresholds 500 and 2 000; never demote
a valid stored level), so overlapping commits of different matches do not lose a promotion. The route classifies
outcomes from its initial read; concurrent duplicate calls may both answer `committed`, but the delta applies once.

**Internal routes** (`POST`, JSON, camelCase, under `/internal/progression/`, never under `/api/account/` so the
directory's `/api/account/*` forwarding cannot reach them). Each needs the header `X-Botzin-Service-Secret`, equal to
the secret `ACCOUNTS_SERVICE_SECRET`: 401 without or with a wrong value, 503 when the worker has no secret (only
`ENVIRONMENT=development` falls back to a fixed development secret). They skip the browser origin check.

| Route           | Body                                                                                              | Answer                                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `award-pending` | `{ matchId, endedAt, awards: [{ accountId, bonus, credits }] }`                                   | 200 `{ matchId, awards: [{ accountId, bonus, credits, state }] }`, the match's rows after the call; 404 `unknown_account`                                                                                   |
| `commit`        | same body with optional boolean `won` per award, supplied by the validator                        | 200 `{ matchId, results: [{ accountId, outcome }] }`, `outcome` `committed`, `already_committed` or `rolled_back`                                                                                           |
| `rollback`      | `{ matchId }`                                                                                     | 200 `{ matchId, rolledBack }` (pending rows dropped)                                                                                                                                                        |
| `decay-index`   | `{ matchId, endedAt, accountIds }`                                                                | 200 `{ matchId, decayIndex: { accountId: n } }`: earlier pending or committed gains (`bonus > 0`) by the identical account set that ended in the 24 hours before `endedAt`; the match itself is not counted |
| `seat-ticket`   | `{ accountId }` or `{ cookie }` (the player's raw `Cookie` header; the session picks the account) | 200 `{ ticket, expiresAt, accountId, level, patent, rank }`; 401, 404                                                                                                                                       |

`matchId` is 1 to 64 characters of `A-Za-z0-9._-`; `awards` holds 1 to 8 distinct accounts; `credits` is not negative.
Errors are `{ "error": "<code>" }` (`invalid_json`, `invalid_request`, `unknown_account`, `database_error`).

**Seat ticket.** `<payload>.<mac>`, both base64url without padding. `payload` is the JSON
`{ "v": 1, "account", "level", "patent", "rank" (null when unranked), "exp" (unix seconds) }`. `mac` is
`HMAC-SHA256(key, <payload text as sent>)` with `key = HMAC-SHA256(ACCOUNTS_SERVICE_SECRET, "botzin-seat-ticket-v1")`.
It lives 300 seconds. The browser gets its own ticket from the public `GET /api/account/seat-ticket` (session cookie; 401 signed out, 503 without the service secret; `T-527`), because the cookie's `Path=/api/account` keeps it away from the directory. The directory verifies it with the same secret (`apps/accounts/src/ticket.rs`
`verify_seat_ticket` is the reference) and enforces the room gate with `level`; a guest joins as level 1.

**Public routes.** Both answer with `Cache-Control: no-store`.

| Route                                  | Answer                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET progression`                      | 200 `{ points, credits, pendingPoints, pendingCredits, patent, level, rank, total }` (committed totals, the pending sum, `rank` null when unranked, `total` ranked accounts, InfoGui's `rank/total`) or 401                                                                                                                    |
| `GET ranking?offset=N` or `?around=me` | 200 `{ offset, pageSize: 50, total, entries: [{ position, username, points, patent, level, matches, wins, losses }], viewer? }`; committed points only, live; 400 `invalid_offset` or `invalid_around`; `around=me` needs the session (401) and answers the page holding the account (`offset` a multiple of 50) with `viewer` |

The ranking lists accounts with a committed match, by points, then `points_reached_at`, then creation time. Accounts
with equal points share a position (1, 1, 3); a page starting inside a tie repeats it. Points have no floor; the
client shows `max(0, points)`.

`viewer` is `{ index, position, username, points, patent, level, nextPatent }`: `index` is the zero-based row in the full
ranking order (the count of ranked accounts sorting before the viewer, exact inside a tie), `nextPatent` is
`{ patent, points }` for the next badge and where it starts, `null` at the top badge. An account with no committed match
gets the first page and no `viewer`. The [Rank screen](../ui/classic-menu.md#rank) reads it ([ADR 0063](../../adr/0063-rank-screen-virtual-list.md)).

**Client.** `apps/game/src/account/standing.ts` reads `GET progression` at boot, after a match
report and on sign-out (which clears it), and caches the last answer per username in `botzin.account.v1.standing`
so the menu still shows the last known standing when the service is down. The cache only decides how the menu looks:
the menu takes its points and level (`setStanding`), InfoGui shows `max(0, points)` with the pending sum in brackets
and `rank/total` (`InfoGui.gui:311`), and the room buttons grey from that level; the directory enforces the gate from the seat ticket.

## Covers

- `packages/account/`
- `packages/progression/` holds the rules the ledger applies.
- `apps/accounts/`
- `packages/email-templates/` authors the reset e-mail and renders it into `apps/accounts/src/email/templates/generated/`.
- `apps/game/src/account/` holds the account client (`ranking` and `rankingAround` read the ranking), the boot sync and the write following;
  `profile-sync.test.ts` checks the field rule, login replacement, boot and PATCH batching.
- `apps/game/src/classic-network/player-profile.ts` and `profile-storage.ts` report every profile write.
- `apps/game/src/engine/player-settings.ts` (`settings`) and `apps/game/src/shell/lobby/profile.ts` (`lobby`) keep
  their values in the profile namespace, seeded once from their old device-wide keys.
- `apps/classic-directory/src/worker.ts` forwards `/api/account/*` to the optional `ACCOUNTS` binding;
  `worker.test.ts` checks both cases.
