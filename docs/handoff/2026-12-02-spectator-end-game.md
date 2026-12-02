# Spectator End game

> **Status:** Built

- `apps/game/src/shell/Spectator.tsx` provides the match owner context, so the spectator's page watches the bus like a
  player's menu. The shared `MatchResults` card shows when the simulation reaches phase `over`, or when the observer
  end reports the last player gone (`onEnd`). Either order works: the card is shown once, and its rows follow the bus.
- `onEnd` no longer tears the scene down when a match was running; before any match it keeps the old disconnected status.
- A resume handover before the verdict removes the card (a player who reloaded came back).
- Back and a 10 s timer call `replaceLocation` on the clean game link (no leave prompt), as a player's quit does.
- Tests: `apps/game/src/shell/Spectator.dom.test.tsx` (verdict first, leave first, Back).
- Not checked: the card's look in a real spectator page (results styling comes from the menu recipe; centred by
  `.spectator-results`); no browser run.
