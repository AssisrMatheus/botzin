# Match warm-up stage

T-503 adds a stage to the match's shader warm-up. Under the loading overlay, the match places one row in front of its own
camera: one bot per roster bot definition, every roster weapon mounted with its projectile in flight, each weapon's
explosion, the bot blow-ups, the care package items and the heal and damage feedback. It draws the row through the real
frame path (projected shadows, HUD, stack) and then removes it. The pose, pools, lights, render random state and HUD
feedback are restored. Nothing goes through the sim or `audio.ts`, so no effect sound plays during it. A networked match
now connects to its room in `activate`, after the warm-up. Each peer's rollback session therefore starts only once that
side is ready.

The real-GPU oracle is `cd apps/game && bun e2e/warm-up-measurement.ts stage`. It runs a sandbox match with two bot
definitions and three weapons, fires every weapon and forces a heal, a booby trap, a kill and a destroy through the
debug `sim` commands. It fails on missing coverage or on any pipeline created after ready that the warm-up did not
compile. Run on the RTX 3070: `new_pipelines=0` (before T-503: 56).

Follow-ups after the closing suites. T-504 (`3369ba8e`) fixed a leak the stage exposed. On every roster change the
nameplates replaced their bar and glyph meshes without disposing the old ones, so the restart memory check grew. Classic
row 9 passes again. `21c02844` fixed the presets suite: under the manual clock the stage drew the plates before
`hud.update` had given them a screen size, and their name sheet became a 20916 x 7347 texture past the device limit. The
stage frame now runs in a match frame's order. Two smaller fixes rode along: `d6688c54` (a lint warning from another
change) and `30e05ff0` (formatting).

Suites on `main` after these, not caused by this work (each attributed by a run on the commit before T-503,
`11157340`, or on `953b0c70`):

- Classic rows 1 and 10 fail as they have since 2026-11-24. Row 4 (shape shading, the fire pose too bright) also fails at
  `953b0c70`, so it comes from the detail fade (`260e63ea`).
- e2e's allocation step is INVALID before T-503 too: the real-clock settle sees too few shots (4 of 10 before, 0 to 3
  after).
- mvp step 7 and the restart suite differ only on `live.frames` and `live.listeners`, as before T-503. Restart also
  passed once in full.
- waiting-camera fails on a console warning from ui-sdk: a menu meter has no accessible name. That is DOM menu code.
- restart-planted fails on its planted leak, which is its expected result.
- `trace-capture`, `mutate` and `rollback-snapshot-spike` tests failed on binaries that another checkout
  (`botzin-original-drones`) built into the shared target directory. They pass once rebuilt (touch the test file).

Open: the stage widened the warm-up deadline from 5 s to 8 s. Its time on slow GPUs and on mobile is not measured yet.
Weapons a care package can hand out mid-match are staged only when the roster names them.

Next: measure the warm-up time with `?warmupmetrics` on a phone; profile allocation after the next milestone.
