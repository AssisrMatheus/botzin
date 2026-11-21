# T-485: Original match keyboard and browser shortcuts

- **Goal:** G2
- **Oracle:** Match device and mounted HUD tests, original camera and robot selection parity tests, recording/playback checks and an independent review.
- **Attempts:** 1/3

## Objective

Connect each reachable keyboard action in the shipped game's action maps to the browser match, with portable bindings and persistent rebinding.

## Done when

- [x] A physical key reaches each implemented action through the normal match entry point.
- [x] Robot selection, camera motion, HUD, recording, and playback match the original contexts and press or release edges.
- [x] The scoped shortcut editor records sequences, rejects conflicts, persists changes, and suspends gameplay while open.

## Notes / evidence

See the [controls research](../../research/controls.md). The binary returns true from `isSecureBuild()` at `0x495d60`.

## Attempt log

The main session owns keyboard routing, the HUD, and integration. Codex 6.2 Sol workers traced robot selection, camera code, and demo recording in separate worktrees.

Independent review confirmed spectator focus, camera transitions and modal input ownership. The RTX 3070 browser oracle passed robot switching, Q press and release, F1 isolation and the F3/F4 gallery playback round trip.

The verdict retains the Player control object when appropriate. The Rust suite passed 374 tests. The browser check decoded the downloaded PNG and verified it contains scene pixels.
