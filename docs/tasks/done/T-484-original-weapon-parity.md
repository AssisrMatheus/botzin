# T-484 Original weapon parity

- **Goal** G2, recovered game modules.
- **Oracle** Compare the registered inventory against the original registerItem rows, launch each image from its authored mount and check projectile motion, collision callbacks and image states against the decompiled scripts and binary. Check the mounted models, shot and impact effects and audio through the normal client. Run the original flight and muzzle traces and an independent validation pass.

## Evidence

The weapon and engineering registrations are in `base/main.cs:633–662`. Their image state machines, volleys, secondary projectiles and placement callbacks are in `base/server/weapons/`. Shared fire and camera handover are in `base/server/weapon.cs`. The native projectile ticks are at `bin:0x4b5a90` and `bin:0x48f330`.

## Attempt log

- 2026-11-21. The main loop recovered the registered weapon content, flak child launches and guided flight. The scoped Codex simulation worker recovered the Bot01 mount poses, launch transforms, volley timing and grenade bounce. The four original flight and muzzle trace checks passed on its worktree.
- 2026-11-21. Antigravity Neon integrated mounted image clips, shape selection and projectile model animation in a scoped worktree. The Codex effects and engineering workers are validating their respective effects and scripted placement callbacks. An asset-pack worker is checking the registered equipment build and the guided missile loop.
- 2026-11-21. The end-to-end WASM loadout oracle initially found eight G2 items filtered out in room 1. The main loop wired room 888 and imported BotG201Shape. All 27 registered items then fired in their matching rooms. The engineering worker validated both equipped phases and neutral mounts for each G2 item. The effects harness passed on the RTX 3070 with the regenerated full registry, an empty console and resource counts returning to baseline after restart.

- 2026-11-21. The independent validator passed the normal game client for all 27 registered items. The validator checked 201 client assertions, 42 model paths, 477 native tests across five libraries and four original traces. Both the normal and rollback runs reached the existing 10,000-tick golden hash. The scripted G2 match on the RTX 3070 showed the first sub-flak burst. Versioned CDN bundles still publish the original MVP inventory.
