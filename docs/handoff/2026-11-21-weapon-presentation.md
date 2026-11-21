# Weapon presentation

The match resolves original firing and impact sound profiles, guided flight loops, particle trails in air and water, explosions and debris for all 23 weapon classes. The inventory includes five engineering projectiles, both sub-flak child projectile datablocks and the Decoy Producer firing callback. Teleport effects consume one position per event. The original scripts place events at departure and arrival.

The original evidence is in `originals/scripts/decompiled/base/server/weapons/`, `fx/`, `fxdata.cs` and `audioProfiles.cs`. The assignment oracle lives in `apps/game/src/scenes/match/data/weapon-presentation.test.ts`. The real-GPU validation scene exercised all 30 projectile definitions. The effects browser harness passed its visual, restart and cleanup assertions with an empty console after the screen-space combat HUD supplied its sorting bounds.
