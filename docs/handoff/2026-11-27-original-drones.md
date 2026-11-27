# Original drones

Repair and shield drones now appear in matches. Each bot shows the drones its owner equipped, using the shape and offset from the bot's data. A drone deploys from the bot, eases out to its mount at twice the frame delta, holds within 0.1, and turns to the bot's heading. It fades with the bot and snaps back after a teleport or decoy swap. It loops `ambient`, or `active` on G2 shapes. [Match rules](../research/match-rules.md#equipping-and-displaying-drones) cites the script and binary sources.

**Checks:**

- **Real GPU:** a browser check passed in Classic and Modern, with and without drones, for both generations. Frames are in `work/drone-browser-check/`.
- **Unit suite:** passes.
- **Opus validator:** passed.
- **Classic and e2e:** the failures on the branch, three Classic rows and the e2e timeout, also occur on the commit before the drone work.

**What's next:**

- **Owner decisions:**
  - Classic row 1 needs a golden re-bless.
  - Row 10 compares DPR exactly, and this display reports 2.000000089406967.
- **e2e hangs:** `debug:page`, `dev:page` and `dev:allocation` hang on both trees.

**Uncertain:**

- **Repair drone:** the original's repair drone heals 0 because the script passes the unassigned `$Game::RepairDroneAmount`. By owner decision the port now heals the computed 2 (G1) or 4 (G2) at the end of each turn.
- **Labelled `HYPOTHESIS`:**
  - That `+0x720` is `mFadeVal`.
  - What the global `0x9bd360` does in the drone draw.
  - The sending side of the teleport snap.
- **Derived packs:** a pack in `work/sim/dev` derived before 2026-11-27 has no `droneMounts`. Re-derive it with `sim-derive` from the current content fixture. The main repo's packs are already re-derived.
