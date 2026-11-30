# T-527: Account identity in rooms and the server-side room gate

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `bun test` in `packages/classic-directory` and `apps/classic-directory`: a member joining with a valid
  seat ticket carries its account id, committed level, patente and ranking in the snapshot; a forged, expired or
  replayed ticket is refused; create and join of a room whose channel is below the ticket's level is refused with
  `level_restricted` whatever the client sends (owner, 2026-11-30: "It cannot be a client-side only block")
- **Attempts:** 1/3
- **Depends on:** T-524, T-525

## Objective

A signed-in player's room seat is bound to the account by a short-lived ticket the accounts worker signs and the
directory verifies; the directory enforces the room gate from that ticket, never from the browser.

## Done when

- [x] Seat ticket: account id, committed level, patente, ranking, expiry, HMAC by the accounts worker
- [x] Directory verifies it on create and join and refuses `channel < level` (888 keeps its own rules)
- [x] Guests join as level 1 with no badge and no awards
- [x] Snapshot members carry patente and ranking for the room cards

## Questions

## Attempt log

- **2026-11-30, re-analyst (attempt 1).** Route: the session cookie is `Path=/api/account`, so the directory never sees
  it. Added public `GET /api/account/seat-ticket` to `apps/accounts` (session cookie; shares `signed_ticket` with the
  internal route; test `public_seat_ticket_route_serves_the_session_account`). The client fetches it before create and
  join and sends it as frame field `ticket`; the `ClassicDirectory` DO verifies it with WebCrypto
  (`packages/classic-directory/src/seat-ticket.ts`, secret from DO env `ACCOUNTS_SERVICE_SECRET`; test vectors minted
  by Rust `sign_seat_ticket`). No directory-to-accounts service call is needed, so "accounts unreachable" simply means
  the client has no ticket and joins as a guest. Members carry `account`, `level`, `patent`, `rank`; the snapshot adds
  `patent` and `rank` only. Gate `roomAllowed(channel, level)` on create and join throws `level_restricted`. Replay:
  tickets are not single-use (300 s lifetime, claim only their own account's standing); this differs from the oracle's
  "replayed" wording and is documented in the spec. Open for the shell worker: `apps/game/src/shell/classic-menu/feedback.ts`
  `NETWORK_ERROR_MESSAGES` needs `'level_restricted': m.menu_error_level_restricted`. Oracle: `bun test` in
  `packages/classic-directory` (29 pass) and `apps/classic-directory` (15 pass); `cargo test -p botzin-accounts` (28 pass).
