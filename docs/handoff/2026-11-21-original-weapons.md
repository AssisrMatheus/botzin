# Original weapon integration

The normal match imports all 23 weapon classes and four engineering items from `base/main.cs:633–662`. The rifle, pistol, launcher and backpack mounts use the original DTS sockets and DSQ poses. The firing path and trajectory preview share the same muzzle sampler. Room 888 uses BotG201Shape for the eight G2 items. GluePistol and CyclonePistol have scripts but no equipment registration.

Try `/?match&items=DualCannon,FlakCannon` for a G1 loadout or `/?match&difficulty=g2&map=metalworld_2&items=SubFlakCannon,VulcanGun` for G2. The default asset-pack build stages the registered equipment, the G2 bot and the Vorbis conversion of the guided missile flight loop. All ten development map packs were regenerated.

All 27 registered items fired through the WebAssembly match entry point. The second tray slot produced 10 MachineGun rounds in G1 and 22 VulcanGun rounds in G2. The native simulation passed 372 tests, including the original 10,000-tick replay hash, rollback and allocation checks. Four original flight and muzzle traces and 24 G2 mount samples passed. The effects harness passed restart and cleanup checks on the RTX 3070. A separate G2 match loaded the bot and all three SubFlak models and produced both generations of projectile.

See [weapon presentation](2026-11-21-weapon-presentation.md) for the particle and audio evidence. The task record tracks independent validation and repository-wide checks. [T-484](../tasks/done/T-484-original-weapon-parity.md)

The independent validator passed the normal client, including 201 client checks and 477 native tests across five libraries. The versioned CDN bundle still targets the MVP inventory. Repository-wide lint passed the 58 workspace tasks and then reported the existing broken Markdown table in `docs/modern-rendering/clouds.md` at line 1766.
