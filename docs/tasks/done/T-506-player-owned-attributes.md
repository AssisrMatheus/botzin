# T-506: Player-owned attributes with a fixed, server-validated budget

- **Goal:** G1
- **Agent:** re-analyst (three workers: sim, menu, room directory and client), re-architect validator
- **Oracle:** `cargo test -p botzin-game-schema attribute_allocations`, the sim and classic-menu crate tests, and
  `pnpm --filter @botzin/classic-directory test` pass, including the tests that refuse cheating allocations
  (one attribute at 400, sums of 399 and 401, values 49 and 201, non-integers, missing or extra keys)
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Owner request (2026-11-28): the attributes (ST, DX, IQ, HT) stop depending on the selected bot. The bot becomes a
visual choice, and the player sets the attributes on the Avatar screen. The room directory must refuse any allocation
that is out of range or does not add up to the fixed total, so a player cannot give themselves extra points. Rules:
[Player attributes](../../specs/game/player-attributes.md).

## Done when

- [x] The simulation reads each client's own allocation only; the bot's content attributes no longer change a modifier.
- [x] The simulation refuses a setup with an invalid allocation; a setup without one uses the default.
- [x] The Avatar screen sets the allocation from a 200-point pool above a floor of 50 (400 total, 200 cap), switching
      bots changes no attribute, and the player cannot leave with points unplaced.
- [x] The saved profile stores the allocation; old saves migrate and tampered saves are refused or reset.
- [x] The room directory requires a valid allocation on join and profile updates and carries it in snapshots; the
      client sends it and the match setup passes it to the simulation.

## Notes / evidence

- Before: `%client.ST = %client.BaseST + %botType.ST` (`script:base/server/clientConnection.cs:189`), ported in
  `packages/sim/src/damage.rs` and `aim.rs`; the port sent `baseAttributes` 0, so only the bot's values counted. The
  menu added XP bonuses on top of the bot's base (`avatarMenuGui.gui:890-913`, `:989-1018`).
- G1 bots all sum to 400 (`packages/classic-menu/src/catalog.rs`), G2 bots to 460; the budget uses 400.
- Bot payload and item generation stay bot-specific; this task covers the attributes only.

## Questions

## Attempt log

### Validation 1 (re-architect, 2026-11-28): FAIL (one defect, menu save)

- **Oracle re-run, all PASS:** `cargo test -p botzin-game-schema attribute_allocations` 1/1; `cargo test -p botzin-sim`
  435 unit + integration non-ignored, 0 failed; `cargo test -p botzin-classic-menu` 19/19; `@botzin/classic-menu test`
  19 Rust + 18 Bun; `@botzin/transport test` 20/20; `@botzin/classic-directory test` 16/16; apps/game bun set
  (match-setup, classic-network, resolve, _page-params, feedback) 150/150. `doc-links check` PASS, 0 broken.
- **Defect (FAIL, profile data loss):** `MenuContainer.tsx:232` saves the profile after every successful action, so
  lowering one attribute on the Avatar screen writes a version 2 save with `st: 99` (sum 399). `SavedProfile`
  validation (`profile.rs`, `(SAVE_VERSION, Some(a)) if a.is_valid_allocation()`) refuses that save whole on the
  next load, so a reload mid-edit resets items, credits, gold, bot and level to a fresh profile (the old save only
  moves to `avatar.recovery`). Reproduced with the built WASM: OpenAvatar, AvatarChangeAttr(ST, down) -> exportProfile
  -> importProfile on a new menu returns false. Fix: never persist an allocation with unplaced points (export the
  last complete allocation, or skip the save while `xpRemaining > 0`); add a test that exports mid-edit and imports.
- **Anti-cheat (PASS):** `isAttributes` refuses every listed cheat; probes through `@botzin/codec/msgpack` also refuse
  a `__proto__` key (5 own keys), a Map, a BigInt. Getters and inherited `attributes` pass but cannot come off the wire.
  Create, join and `profile` all go through `isRoomProfile`; stored rooms without attributes read the default in
  snapshots; the sim refuses an invalid allocation at the single setup funnel (`setup.rs:304` via `start_match_named`,
  and `ffi.rs:365`).
- **Golden (PASS):** only `damage.rs:41` and `aim.rs:64` read `base_attributes`; Bot01Shape is 100 each
  (`catalog.rs:572-575`), so every modifier was `(0+100)/100` and is now `100/100`, both exactly 1.0. The hash change
  is the hashed `baseAttributes` field alone.
- **Minor:** `OfflineContainer.tsx:13-15` the `botDef` JSDoc now sits above `attributes`, leaving `botDef` without
  one. `match-setup.ts` and `resolve.ts` cite the spec but are not in its `## Covers`.

### Validation 2 (re-architect, 2026-11-28): PASS (narrow: the Validation 1 fixes)

- **Menu save mid-edit (PASS):** repro on the rebuilt `dist/botzin_classic_menu.wasm` (built after `state.rs` and
  `profile.rs`): OpenAvatar, AvatarChangeAttr(ST, down), exportProfile saves `100/100/100/100`, importProfile on a new
  menu returns true; then raising DX (0 unplaced) saves `99/101/100/100`, import true. `bonus_stats` is mutated only
  by decrement (never reaches 0 unplaced), increment (copies to `placed_stats` at 0 unplaced, `state.rs:1147-1150`),
  import (`profile.rs:84-89`, both set) and the initial state (`state.rs:313-314`, both default); the bot switch no
  longer touches it (`stat_base` is the constant floor). No path leaves a stale `placed_stats`.
  `cargo test -p botzin-classic-menu` 20/20 incl. `a_save_mid_edit_keeps_the_last_complete_allocation`;
  `@botzin/classic-menu test` Rust 20 + 19, Bun 4/4.
- **Trace fixture and mapping (PASS, honest replacement):** the two cites now `excluded: "replaced"` are exactly the
  original's attribute sources (`clientConnection.cs:74` base 0, `:189` base + bot) that the owner's rule replaces;
  the spec states the departure with that cite (`player-attributes.md` lines 9-14) and keeps `:194-196` (the modifier
  formulas) mapped. Fixture 100 each on Bot01Shape (100 each) gives every modifier 1.0 as before, so the trace
  oracles are not weakened. `cargo test -p botzin-game-schema` 19/19 (`mapping_totals_are_pinned` 234 / Replaced 11);
  `cargo test -p botzin-sim --test collision_golden --test jump_speed_golden --test move_delay_golden
--test movement_walk_fall -- --ignored` 4/4, `work/` traces symlinked.
- **Minor (PASS):** `OfflineContainer.tsx` `attributes` and `botDef` each carry their own JSDoc; `match-setup.ts` and
  `resolve.ts` are in the spec's `## Covers`; `directory.ts` cites `player-attributes.md#validation`.
  `doc-links check`: PASS, 7842 citations, 542 Covers entries, 0 broken.
