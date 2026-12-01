# Bot feet on the ground

Bots stand with their feet on the floor on slopes and at distance: first a presentation-only drop of the drawn body,
then a two-bone foot solve on every bot, with a lever and a player setting (owner request, 2026-12-01; parent T-531).

## What landed

- **Measure (T-532, `66e1c00d`, `41fcf88f`).** `apps/game/e2e/foot-ground.ts` puts a bot on 27 spots of five maps and
  measures each skinned sole against a ray onto the drawn ground; `frame-compare sheet` writes contact sheets. Flat
  ground and interiors were never the problem (0.012-0.016 m). Slopes floated 0.02-0.19 m at the sole, and the terrain's
  level of detail moved the drawn ground under a distant bot by -0.06 to +0.19 m.
- **The original (T-533).** It draws a `Player` at its box-bottom position, upright, with no offset
  (`bin:0x4a5be0`, `bin:0x4a77b0`; [bot animation](../research/bot-animation.md)), and its box is axis-aligned, so the
  slope gap is its own. Memory reads at 27 spots agree.
- **Ground drop (T-534, `41fcf88f`).** A grounded bot's drawn body moves onto the drawn ground under its nearer sole;
  lever group `groundDrop` ([animation spec](../specs/game/engine/animation.md)).
- **Foot IK (T-535, `5fe07a75`, `5f585a19`, `933a527e`).** Body to the lower foot's ground, an analytic two-bone solve
  per leg, soles tilted to the ground; off in the air, in water and when dead; 28 B per frame per bot.
- **Every bot (T-536, `933a527e`).** The ten registered bots pass on six spots; legs, soles and box come from each rig
  and datablock.
- **Setting (T-537, `2b02b9a0`).** "Foot IK" in both Options menus, default on; off keeps the drop.

## Evidence

- `work/t-531/after-ik/oracle-a3.log`: `foot-ground`, `-far`, `-sunk`, `-both` PASS at 27 of 27 spots (real GPU).
- `work/t-531/roster/oracle.log`: `foot-ground-roster` 10 of 10. `oracle-bot07.log`: Bot07Shape, the port's eleventh choice, passes on the same six spots.
- `work/t-531/sheets/final-<map>.png` (original, off, drop, ik at the original's camera), `roster-<bot>.png`.
- Independent validation: PASS on T-532 to T-537; its mutation (`groundDrop.mode=off`) fails the oracle on slopes.
- Classic rows 3 and 4 (pose against the original) now capture with `groundDrop.mode` off and pass with the same numbers
  as `main`.

## Not done, not checked

- A bot can be drawn up to 0.5 m below its hit box on steep ground (0.86 m for BotG202). Hits use the simulated box.
- `world_1-steep-2` is past the leg's reach: its left foot stays 0.18 m off the ground. The harness's `reach-limited`
  label is conservative: it also names `world_4-steep-3` and `swamp-gentle-2`, where both soles do reach (0.010 m).
- "Grounded" is inferred (alive, not in water, ground within 0.12 m): the snapshot carries no contact flag, so the
  first frames after a jump or a step off a ledge still count as grounded.
- Running on a slope has a weight trace only, no frames; the IK releases a foot in the second half of its stance.
- The offset eases by presentation time and settles at once on a still clock (the presets suite caught a wall-clock
  ease drawing one state two ways). Under the harnesses' manual clock the ease itself is only unit-tested.
- `e2e/run.ts --mode allocation` gave no verdict (INVALID twice: its scenario fired no shots); a narrow profile stands in.
- The lever's absence from a production build was judged from its guard, not from built output.
- Bot02, Bot04 and Bot10 show a constant 1-2 cm heel offset from their rigs' heel sample.
- Failing on `main` before this work: Classic rows 1 and 10, one lint error in `ranked-match.ts`, one design-system
  colour test, and 26 checks of the default e2e suite (page start timeouts, bot control, audio, the trajectory aid, the
  `Meter` console warning); the branch fails 24 of the same and none of its own (`work/t-531/suites/`). The trimmed copies of the original under `work/` crash at startup since 2026-11-21.

## Next

1. A contact flag in the snapshot, so the drop and the IK stop guessing "grounded".
2. Frames of a run on a slope, and a plant threshold that holds the whole stance.
3. Fix the allocation gate's scenario so it fires its shots.
