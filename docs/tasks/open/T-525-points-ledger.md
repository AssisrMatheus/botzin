# T-525: Points ledger, ranking and progression routes (accounts worker, D1)

- **Goal:** G4, G5
- **Agent:** re-analyst
- **Oracle:** `cargo test -p botzin-accounts` with rusqlite cases: pending insert is idempotent per (match, account);
  commit applies once and clamps at 0; rollback leaves committed points unchanged; ranking orders by committed points
  with ADR 0062 ties; the internal routes refuse calls without the service secret
- **Attempts:** 0/3
- **Depends on:** T-524

## Objective

D1 tables and routes that store each match's awards as pending, then commit or roll them back, and serve committed
points, pending total, patente, level and ranking position (INV-DATA-002 adapter).

## Done when

- [ ] Migration `0003_progression.sql`: `match_awards` (match id, account, bonus, credits, state pending|committed|
      rolled_back, timestamps) and committed totals on `accounts`
- [ ] Internal routes (service binding only): award pending, commit, rollback, seat ticket (for T-527)
- [ ] Public routes: `GET /api/account/progression` (own), `GET /api/account/ranking?offset=` (committed only, live)
- [ ] The client-written profile fields `points`, `level`, `credits` are no longer trusted for gating or ranking

## Questions

## Attempt log

- 2026-11-30, re-analyst, attempt 1: migration `0003_progression.sql`, `src/ledger.rs`, `src/queries/ledger.rs`,
  `src/ticket.rs`, `src/service/progression.rs`. `cargo test -p botzin-accounts`: 27 passed (10 new in
  `service/tests/ledger_flow.rs`). Decisions: internal routes live under `/internal/progression/` (not
  `/api/account/`, which the directory forwards); secret `ACCOUNTS_SERVICE_SECRET`, header `X-Botzin-Service-Secret`;
  added a `decay-index` internal route because T-524's `decay_index` needs a ledger query; `seat-ticket` also accepts
  the player's `Cookie` so the directory need not know the account id; "clamps at 0" in the task text is dropped
  because ADR 0062 says points have no floor; unknown accounts are refused (404) before anything is written; the
  decay window counts pending and committed gains of the identical account set; a pending row never gets cleaned up
  if its validator never answers (a sweep is not built; the progression view would show it as pending forever).
