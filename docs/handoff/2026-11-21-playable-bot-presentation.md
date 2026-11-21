# Playable bot roster, 2026-11-21

The match supports all ten bot classes registered by the original shop. Supply one class for both
clients or two in client order, for example `?match&roster=Bot04Shape,Bot12Shape` or
`?match&difficulty=g2&roster=BotG201Shape,BotG202Shape`. With `bots=2`, each client's two
bodies share its selected class, including after mission restart. The
[registration table](../research/bot-roster.md) gives names, classes and source locations.

The content importer reads the selected shape's constructor, motion tracks and mount transforms.
The simulation uses its movement timing, attributes and animated mounts. The renderer loads the
matching model and skin, with its own gesture order, footsteps, shadow bounds and water coverage.
Each versioned bot bundle includes a match model, a lobby preview and ten audio dependencies.
The port also makes Bot07 playable at the owner’s request. Select `?match&roster=Bot07Shape` in a G1 room.

Five mixed-class matches on an RTX 3070 exercised all ten models, four bodies per match. The G2
destruction check observed 34 pieces for G201, another 25 for G202, and zero after a restart.
Original-data checks cover 266 constructor aliases, 40 movement trigger tracks, ten lobby sequences
and all ten muzzle poses. The mixed-seat simulation test compares 300 confirmed hashes across
rollback and checks the four classes after a restart on native and WASM.

Independent review identified the G2 final bounce and the use of copied heights. The corrected
debris uses the authored 60-second lifetime and five-second variance, and settles flat on its last
bounce. Water spray and footstep coverage read the selected player's imported box height. A second
review passed both corrections. [Destruction evidence](../research/death-effects.md).

The native suites also passed all 133 original-data checks for the importer, asset pack and simulation.
The game client passed 2,652 tests with one skip. All 56 repository typecheck tasks and 58 workspace
lint tasks passed. Root Markdown lint stopped at the existing table in `docs/modern-rendering/clouds.md`
line 1766. When validating replays across worktrees sharing the Cargo target, the validator build script
now reads the simulation module relative to the active package so each roster build embeds its own SHA-256.
