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

Open: the stage widened the warm-up deadline from 5 s to 8 s. Its time on slow GPUs and on mobile is not measured yet.
Weapons a care package can hand out mid-match are staged only when the roster names them.

Next: measure the warm-up time with `?warmupmetrics` on a phone; profile allocation after the next milestone.
