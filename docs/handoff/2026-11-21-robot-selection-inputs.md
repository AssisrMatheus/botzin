# Robot selection inputs, 2026-11-21

> **Status:** Built

The simulation retains the distinction between a client's selected robot and the camera's focus. See the
[waiting camera research](../research/waiting-player.md#2-control) for the source trace.

## Integration

- Send Tab as `equipSlot: 255` and the digit keys 1 through 0 as slots 0 through 9. The existing fixed input block,
  message codec and rollback path carry those one-shot commands. The shell owns key press and FOV behavior
  (`script:base/client/default.bind.cs:54-59,597,620-629`, `script:base/client/inventory.cs:1-6`).
- The sim exposes the target through the existing `camera.follow`. Until the first turn, network peers receive their
  own spawn target. The camera rig should use an orbit during the Pending phase
  (`script:base/server/game.cs:523-540`).
- During Get Ready and the active turn, switching the acting client's controlled robot also updates the spectators'
  target. A waiting client's Tab selects its own robot for its next turn. Once the camera has control at the end of the
  turn, Tab retains the existing focus (`script:base/server/game.cs:227-228,340-354,984-1062`).
- The embedded script trees agree on the commands. The community patch's two loose scripts replace host and join
  behavior ([script inventory](../research/scripts.md#scripts-outside-the-160-q4-answered-2026-10-30-re-architect)).
  The secure build gates the editor's observer toggle (`script:base/server/editor.cs:56-76`). The match scripts
  provide server-selected spectator targets.

## Remaining work

- The parent owns browser input and camera mode integration. Hot-seat uses the turn-order seed client for the shared
  spawn camera.
- Equip uses the Starting and Active phases to identify a Player control object. The original's match verdict
  leaves the last control object assigned (`script:base/server/game.cs:1305-1319`). Equip during that verdict window
  remains gated by the port's Over phase.
