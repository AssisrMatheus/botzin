# T-502 Start a Classic room alone and keep its controls steady

## Objective

Let the only player in a Classic room play a round and return. Keep the room controls steady while the host changes settings.

## Oracle

Run the Classic menu harness with `--solo` against a development host. A guest creates a room, starts a round, observes its turn clock advance, exits, sees a single result and returns to that room. Settings regression coverage must observe the controls while an update is pending and after it settles. Existing multiplayer checks must still enforce readiness and team balance.

## Attempt log

- The main session added a real-GPU solo round check. The original room failed at a disabled button before the match started.
- On the RTX 3070 the original wind toggle briefly disabled Share. The settings change now keeps unrelated controls enabled. Gemini Neon implemented and Claude Sonnet independently reviewed the host update queue, guest updates, focus, error recovery and readiness ordering. A settings change invalidates every ready vote, so Start immediately reflects that loss of eligibility.
- Gemini Neon implemented the solo launch and return. Claude Sonnet independently verified the one-seat, multiplayer and sandbox paths. The integrated real-GPU harness passed all steps in run `66cad143-16385b4e3d5fafc8/classic-room-solo`.
