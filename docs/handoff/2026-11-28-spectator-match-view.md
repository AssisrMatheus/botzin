# Spectator match view

Owner request: a live spectator's match should look and behave like a player's, plus a free camera.

Outside the free camera, the spectator attaches the player's own `controls` view-only (`spectator-view.ts` `attach`'s
`player` port). `createSpectatorDriver` calls `matchRig.routeLook` once per presented tick with `controls.sample()`
and discards the result, so mouse orbit around a projectile and the Q, Z, E and R camera keys work. A spectator has no
local client, so `waitingClient` is false and the rig already gives it the turn player's chase, projectile and
care-package views. The HUD shows the bottom bar (power, aim, weapons) from `snapshot.hud`, which names the active bot.
Escape opens the match menu (`ShortcutOverlay` with `spectator`: no hint, no F1). The top-right key list
(`SpectatorKeys`) and its messages are gone.

Free camera (C): `createMatchRig.frame` now runs the match camera every frame and then lets the free camera override it,
except in `item` mode (a care package). Leaving cuts back to the live match camera. Flying is slower (24 units/s); E or
Space rise, Q or Shift sink, the boost is gone, and the mouse turns under pointer lock (a drag as the fallback).
Digit1..0 orbit team 1's bots and Shift+Digit1..0 team 2's (entity `team`, ascending id) until Escape. A capture-phase
listener swallows that Escape so the menu stays shut. In the free camera the bottom bar is hidden and the chat drops by
its height (`hud-layout.ts` `BAR_DROP`).

Checks: unit and dom tests in `spectator-view.dom.test.tsx`, `camera-rig.test.ts`, `net/spectator-session.test.ts`,
`MatchHud.dom.test.tsx` and `SideFills.dom.test.tsx`. `e2e/classic-menu.ts` `watchRound` now expects the bar, the Escape
menu and C toggling the bar. That e2e was not run this session, and nobody has looked at the result in a real browser.

Uncertain: team order within a team (ascending entity id) and the orbit's start pitch (-0.35 rad, `HYPOTHESIS`) were
chosen, not taken from the original. While the pointer is locked, Chrome spends the first Escape on unlocking, so ending
an orbit can take two presses.
