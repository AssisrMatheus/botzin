# T-527: Account identity in rooms and the server-side room gate

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `bun test` in `packages/classic-directory` and `apps/classic-directory`: a member joining with a valid
  seat ticket carries its account id, committed level, patente and ranking in the snapshot; a forged, expired or
  replayed ticket is refused; create and join of a room whose channel is below the ticket's level is refused with
  `level_restricted` whatever the client sends (owner, 2026-11-30: "It cannot be a client-side only block")
- **Attempts:** 0/3
- **Depends on:** T-524, T-525

## Objective

A signed-in player's room seat is bound to the account by a short-lived ticket the accounts worker signs and the
directory verifies; the directory enforces the room gate from that ticket, never from the browser.

## Done when

- [ ] Seat ticket: account id, committed level, patente, ranking, expiry, HMAC by the accounts worker
- [ ] Directory verifies it on create and join and refuses `channel < level` (888 keeps its own rules)
- [ ] Guests join as level 1 with no badge and no awards
- [ ] Snapshot members carry patente and ranking for the room cards

## Questions

## Attempt log
