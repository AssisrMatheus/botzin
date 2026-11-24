# T-496: Room discovery and match handoff

- **Goal:** G2–G4
- **Agent:** re-analyst
- **Oracle:** Two independent clients discover and join a room, agree on settings and start the same versioned encrypted match.
- **Attempts:** 1/3
- **Depends on:** T-494

## Objective

Room discovery and match handoff for the original-menu milestone.

## Done when

- [ ] Two independent clients discover and join a room, agree on settings and start the same versioned encrypted match.

## Attempt log

Opened 2026-11-24.

A new tab, including a duplicate created with an opener, must have a distinct identity. The browser can copy sessionStorage into a new tab. Guard inherited membership independently of the saved display name and test this case.

### 2026-11-24 — Directory, match handoff and mixed roster

Two separate Chromium profiles on the RTX 3070 discovered and joined a password-protected room, exchanged encrypted reliable and unreliable frames, and confirmed rollback ticks in their assigned slots. The host used Bot01 with GrenadeLauncher and the guest used Bot02 with AssaultRifle and SingleCannon. Both kept their settings and returned to the same room. Fresh ready votes produced a shared second round ID. Local relay record `db260842-8855dcba27354057/classic-directory-browsers`; direct P2P record `db260842-a142437c84bd3f35/classic-directory-p2p` under `work/runs/`. A real opener-created tab inherited the session store and received a distinct membership key.

The server checks host authority, admission, settings and ready votes. A successful host kick clears the host vote, frees the guest slot and expires the guest membership. Each peer derives the round key locally. The directory and the shell expose room and channel chat. [Directory contract](../../specs/networking/classic-directory.md).

Selective integration of the ten original registered bot definitions, rig import, per-model rendering and per-client equipment preserves the current sandbox, first-person aim and muzzle changes. The generated fixture matched the original-data importer across 7,985 values. The native simulation passed 391 tests. All ten local map packs were regenerated. Four catalog items lack simulation definitions and the browser identifies the selected class before accepting a ready vote: RepairDrone, ShieldDrone, RepairDroneG2 and ShieldDroneG2. [Source roster](../../research/bot-roster.md).

Wrangler built the Worker and its Durable Object binding. A local workerd instance stored a room, listed it, admitted a second member, committed concurrent ready votes, issued a shared round ID and closed the room. Public deployment and independent milestone validation remain with the orchestrator.

### 2026-11-24 — Direct match boot with debug tracking

The debug listener tracker attempted to index its WeakMap with an undefined receiver when Trystero registered its window unload listener. The exception interrupted room construction before membership initialization. A unit test reproduced the exception, then passed with the wrapper forwarding bare listener calls to the window. Two independent RTX 3070 Chromium sessions confirmed rollback with ShieldDrone equipped and negotiated a fresh round through both transports. The current registry includes the passive drone definitions missing from the first attempt. Run records under `work/runs/` are `db260842-c55d95d520b5d946/classic-directory-direct-fix` and `db260842-70063c7136368ec8/classic-directory-direct-relay-fix`.
