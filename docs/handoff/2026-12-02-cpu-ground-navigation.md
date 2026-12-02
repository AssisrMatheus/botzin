# CPU navigation and spectator HUD

T-539 adds bounded ground navigation to approach, escape and package walks. All difficulties can use a ballistic teleport gun. The CPU checks the placement again before charging at its settled aim.

The original sends `HideInv` when it assigns the camera to a waiting client (`script:base/server/game.cs:864,1040-1062`). Spectators following the action, including local CPU-only audiences, see the active bot's readouts.

The headless oracles live in the CPU behaviours and tournament suites and the inventory and aim container DOM tests.
