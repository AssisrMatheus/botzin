# T-520: CPU seats in rooms and the Add CPU card

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** the directory, transport, classic-menu, game and UI tests for the rules below (`pnpm --filter @botzin/classic-directory test`, `pnpm --filter @botzin/ui test src/menu/room`, `pnpm --filter @botzin/game test` on the touched files, `cargo test -p botzin-classic-menu`), and the storybook coverage test
- **Attempts:** 1/3
- **Depends on:** T-519 for the end-to-end match only (the contract is fixed in the spec)

## Objective

The host adds or removes CPUs in a room, as many per team as it has free slots, everyone sees it, and the launch roster carries it into the match
setup ([`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md) "Rooms", "Room screen"; ADR 0061).

## Done when

- [x] `cpus: { team, difficulty }[]` in the directory snapshot and the transport types; host-only `cpu` operation (add, change, remove by index); any number per team while the team has a free slot (owner, 2026-11-30); capacity and the equal-teams rule count CPUs; a CPU is always ready and gets no launch envelope; CPUs survive a host change; tests for each rule and each refusal
- [x] The client (`apps/game/src/classic-network/client.ts`) exposes add and remove; the launch roster lists CPU seats after the players in team order with `cpu: <difficulty>`; `match-setup.ts` and `resolve.ts` build `ClientSetup` with `cpu` set and leave the loadout to the simulation; net and solo paths give every peer the same client list
- [x] `packages/ui` room roster: the Add CPU card (host only, every team with a free slot, below its players and CPU rows), its Novice / Advanced / Pro menu, the CPU row and its remove control; pure components, tokens, tests, a story for each new component and state (ADR 0038)
- [x] `MenuContainer.tsx` / `RoomVisuals.tsx` wire it; `packages/classic-menu` start rule counts CPUs
- [x] i18n keys in `en.json` and `pt-BR.json` (Add CPU, Novice, Advanced, Pro, CPU row name, remove)
- [x] `docs/specs/networking/classic-directory.md` and the UI spec updated

## Notes / evidence

Contract with T-519: the roster entry `{ cpu: 'novice' | 'advanced' | 'pro', team, name }` becomes a `ClientSetup`
with `cpu: Some(..)`; bot, items and attributes of a CPU seat are whatever the shell sends and are overwritten by the
simulation's roll.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-30, re-analyst (Sonnet)

- **Tried:** the whole Done-when under the owner's many-CPUs-per-team rule. Transport: `RoomCpu`, `CpuDifficulty`, `cpuSeatOrder` (team, then list order, with the list index), `cpuSeatName` (`CPU <n> (<Difficulty>)`). Directory: `cpus` on the room and snapshot, host-only `cpu` operation (add by team, change and remove by index), team and room capacity, listing count, join balancing and the equal-teams rule count CPUs; no envelope for CPUs. Client: `cpu`, `cpuChange`, `cpuRemove`; the match URL roster lists players, then CPU seats with `cpu`, a numbered name and a default kit. `match-setup.ts` emits `cpu` and no attributes for a CPU entry, `isRoster` validates it. UI: `RoomAddCpu` (ui-sdk Menu on an empty-slot card), CPU row and remove control in `RoomTeamRoster`, stories, i18n, `RoomVisuals.tsx`/`MenuContainer.tsx`/`session.ts` wiring (`seats` for the page gets default attributes for CPU seats). Specs updated.
- **Oracle:** `pnpm --filter @botzin/classic-directory test` PASS (22); `pnpm --filter @botzin/ui test src/menu/room` PASS (10); `cargo test -p botzin-classic-menu` PASS (21); `pnpm --filter @botzin/storybook test` PASS (454); game: `RoomVisuals.dom.test.tsx` + `feedback.test.ts` PASS (10), `classic-network`, `match-setup.test.ts`, `_page-params.test.ts` 58 pass and 4 fail; lint and typecheck of transport, classic-directory, ui, storybook, game; `doc-links check` PASS.
- **Output:** the 4 game failures are the "built simulation" tests of `match-setup.test.ts` (`ENOENT packages/sim/dist/botzin_sim.wasm`: the worktree has no built sim; not run). Game lint also reports `import/no-unresolved` for `@botzin/account/botzin_account.wasm?url` (unbuilt account wasm), not from these edits. I copied `botzin_classic_menu.wasm` from the main checkout into this worktree's git-ignored `dist/` and ran `generate` for paraglide, to run the DOM and storybook tests.
- **Learned:** `can_start` in `packages/classic-menu/src/state.rs` reads only the local seat (ready, admin, loadout); it knows no other seat, so CPUs change nothing there and I left the crate untouched. The equal-teams and capacity rules are the directory's, tested in `cpu.test.ts`. `resolve.ts` needed no edit: it hands the roster to `hotSeatSetup`. The net session still treats every roster seat as a peer; "a CPU seat is always confirmed" is T-519's. A created or joined seat's team is random until its `profile` call (existing behaviour; the tests set it).
- **Next:** T-519 must accept `cpu` on `Setup.clients` (the built sim refuses unknown keys) and the net session must skip CPU seats; then run the end-to-end match with one CPU.
