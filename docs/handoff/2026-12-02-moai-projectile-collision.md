# Moai projectile collision, 2026-12-02

> **Status:** Partial

Investigated whether world_1 projectiles pass through the tiki stone (`scene/moai.dts`). No game code changed.

## Evidence

The mission places five moai (`originals/scripts/decompiled/base/data/missions/world_1.mis:747–806`). The original
projectile cast uses mask `0x801400d` (`bin:0x4b5f45`), which includes the moai TSStatic type; `TSStatic::onAdd`
loads its `Collision-1` detail into both collision and ray arrays. The binary and DTS evidence is already recorded
in [physics](../research/physics.md#what-is-stock-and-what-was-checked-in-botzinpatchexe).
A segment entering that collision hull should hit. The visible mesh and collision hull need not coincide;
a segment starting inside the hull reports no entering hit (same research section).

## Runtime limitation

Three launches of the existing `work/t-229/game` working copy through GE-Proton10-34 failed during startup at
`0x56343f`, before a match loaded. Software OpenGL and correcting the capture display did not resolve it. No shot
or runtime collision result was obtained. Do not cite these runs as parity evidence.

Scratch harness and logs: `work/moai-check/run.py`, `work/moai-check/run/`. The harness was adapted from
`work/t-229/run.py` to load world_1 and call `containerRayCast` through each moai with the projectile mask.
It never reached those calls. The executable SHA-256 was
`18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`.
Launches held `work/.proton.lock` and ran in `botzin.slice`; cleanup stopped the launched game, debugger and Xvfb.

## Next

Repair the original working copy's graphics startup before retrying the live check. Compare a specific reported
pass-through trajectory against the original hull; this investigation does not establish a port regression.
