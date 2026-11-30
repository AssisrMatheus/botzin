# T-520: CPU seats in rooms and the Add CPU card

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** the directory, transport, classic-menu, game and UI tests for the rules below (`pnpm --filter @botzin/classic-directory test`, `pnpm --filter @botzin/ui test src/menu/room`, `pnpm --filter @botzin/game test` on the touched files, `cargo test -p botzin-classic-menu`), and the storybook coverage test
- **Attempts:** 0/3
- **Depends on:** T-519 for the end-to-end match only (the contract is fixed in the spec)

## Objective

The host adds or removes one CPU per team in a room, everyone sees it, and the launch roster carries it into the match
setup ([`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md) "Rooms", "Room screen"; ADR 0061).

## Done when

- [ ] `cpus: { team, difficulty }[]` in the directory snapshot and the transport types; host-only `cpu` operation (add, change, remove); one per team; capacity and the equal-teams rule count CPUs; a CPU is always ready and gets no launch envelope; CPUs survive a host change; tests for each rule and each refusal
- [ ] The client (`apps/game/src/classic-network/client.ts`) exposes add and remove; the launch roster lists CPU seats after the players in team order with `cpu: <difficulty>`; `match-setup.ts` and `resolve.ts` build `ClientSetup` with `cpu` set and leave the loadout to the simulation; net and solo paths give every peer the same client list
- [ ] `packages/ui` room roster: the Add CPU card (host only, team without a CPU and with a free slot), its Novice / Advanced / Pro menu, the CPU row and its remove control; pure components, tokens, tests, a story for each new component and state (ADR 0038)
- [ ] `MenuContainer.tsx` / `RoomVisuals.tsx` wire it; `packages/classic-menu` start rule counts CPUs
- [ ] i18n keys in `en.json` and `pt-BR.json` (Add CPU, Novice, Advanced, Pro, CPU row name, remove)
- [ ] `docs/specs/networking/classic-directory.md` and the UI spec updated

## Notes / evidence

Contract with T-519: the roster entry `{ cpu: 'novice' | 'advanced' | 'pro', team, name }` becomes a `ClientSetup`
with `cpu: Some(..)`; bot, items and attributes of a CPU seat are whatever the shell sends and are overwritten by the
simulation's roll.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).
