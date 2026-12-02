# T-539: CPU ground navigation and spectator readouts

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** CPU behaviour and tournament tests, including the fixed match digest, and the Classic inventory and aim container tests.
- **Attempts:** 1/3
- **Depends on:** T-521

## Objective

Let every CPU difficulty take a safe detour or reposition with a loaded teleport gun. Show the active bot's tray and aim to spectators following the action.

## Done when

- A short gap has a supported detour. A continuous barrier has no route and the executor brakes before it.
- A Novice can consider a useful teleport with ammunition. Charging requires a safe placement.
- Waiting players keep their ordinary HUD. Spectators can read the active bot's tray and aim.

## Attempt log

- Main loop implemented bounded ground search, execution checks and teleport placement prediction. Claude Sonnet worked on HUD visibility. The owner clarified that only spectators should see another seat's tray and aim.
- Independent review caught two test fixtures with an invalid room timer. The corrected 21-second fixtures pass all 25 CPU behaviour tests, including the detour, brake and Novice teleport cases.

### Validation (2026-12-02, Claude Sonnet) — PASS

The independent validator ran the CPU suite (61 passed, one tuning probe ignored) and the aim and inventory DOM tests (11 passed). It confirmed that planning and execution validate support, that the teleport callback and pre-charge check share placement logic, and that waiting players keep the original readout gates.
