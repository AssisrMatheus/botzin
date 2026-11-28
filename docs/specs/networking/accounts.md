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
(REMEMBER ME). The cookie is set once, at login or registration, and never rewritten: the server's inactivity expiry
ends the session. Requests other than GET
must come from the same origin (`Origin` or `Sec-Fetch-Site`).

The session lives in an HttpOnly cookie rather than a token the page stores: the account routes are served from the
game's own origin (the directory worker forwards `/api/account/*` to the account worker through the `ACCOUNTS`
service binding), so the browser sends the cookie by itself, page scripts can never read it, and the installed PWA
uses it like the page. The account service therefore stays on the game's origin; the game's development server
proxies the routes to `wrangler dev` on port 8789.

Five failed logins for one username make it wait 60 seconds. A wrong username and a wrong password give the same
error.

## Routes

All bodies are JSON. Paths are under `/api/account/`.

| Route           | Body                                             | Answer                                                                                 |
| --------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `GET health`    |                                                  | 200 `{ "ok": true }`                                                                   |
| `GET session`   |                                                  | 200 `{ "username" }` or 401                                                            |
| `POST register` | `{ "username", "key", "remember", "fields" }`    | 201 `{ "username", "revision" }` and the cookie; 409 taken                             |
| `POST login`    | `{ "username", "key", "remember" }`              | 200 `{ "username", "fields", "revision" }` and the cookie; 401; 429 `{ "retryAfter" }` |
| `POST logout`   |                                                  | 204, session deleted, cookie cleared                                                   |
| `GET profile`   |                                                  | 200 `{ "fields", "revision" }` or 401                                                  |
| `PATCH profile` | `{ "set": { field: value }, "remove": [field] }` | 200 `{ "revision" }` or 401                                                            |

`fields` maps a profile field name to its stored string. Errors carry `{ "error": "<code>" }`.

## Profile

The account owns the whole player profile: every field under the browser's `botzin.player.v1.<id>.` storage
namespace, including fields added later. Only device-only fields stay local: `room` (the live seat credential) and
`avatar.recovery` (crash recovery of the avatar save). A field name matches `^[a-z0-9][a-z0-9._-]{0,63}$`; a value is
at most 64 KiB; a profile holds at most 64 fields and 512 KiB.

- **Register** uploads the guest's current fields, so the account starts from what the player has.
- **Log in** replaces every local field with the account's and removes local fields the account lacks, then reloads
  the page.
- **Boot** with a live session pulls the account's fields before anything reads the profile. If the service does not
  answer in time, the game starts with the local copy.
- **Changes** while logged in are sent as PATCH, field by field, last write wins.
- **Log out** ends the session; the local copy stays as a guest profile.

## Covers

- `packages/account/`
- `apps/accounts/`
- `apps/game/src/account/` holds the account client, the boot sync and the write following;
  `profile-sync.test.ts` checks the field rule, login replacement, boot and PATCH batching.
- `apps/game/src/classic-network/player-profile.ts` and `profile-storage.ts` report every profile write.
- `apps/game/src/engine/player-settings.ts` (`settings`) and `apps/game/src/shell/lobby/profile.ts` (`lobby`) keep
  their values in the profile namespace, seeded once from their old device-wide keys.
- `apps/classic-directory/src/worker.ts` forwards `/api/account/*` to the optional `ACCOUNTS` binding;
  `worker.test.ts` checks both cases.
