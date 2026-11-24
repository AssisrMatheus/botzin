# 0057. The Modern sun direction is a per-map look value

- **Status:** Proposed (re-architect, T-467 round 4, 2026-11-21); needs the independent review and the owner's eye
- **Date:** 2026-11-21

## Context

The missions light their maps with low suns: world_1 at 25 degrees (`world_1.mis:57-58`, azimuth 240), world_4 at 19
(`world_4.mis:56-57`, azimuth 120), iceland at 15 (`iceland.mis:57-58`, azimuth 20) and swamp at 10 (`swamp.mis:55-56`,
elevation 170 from azimuth 180: 10 degrees up on the other side); metalworld_2 at 45 (`metalworld_2.mis:55-56`). The
original baked them into lightmaps and drew no cast shadow beyond the stock blob. Under the Modern real-time model
(ADR 0051, T-453) a low sun leaves most playable slopes facing away from it or in terrain self-shadow: the strict
shadow guard (the mission's sun, bound 0.8) read world_1 0.99 (the ground at the bot's shadow had N.L -0.08), swamp
0.88 and iceland 0.89 at all-highest (`work/t-450/validator-final.md`), and the owner reported "I don't see a shadow on
the bot or the ground cast by clouds, the bot or the environment".

## Decision

Each map's Modern look row (`render-kit/stack/modern-look.ts`, `MAP_LOOKS`) may author a sun azimuth and elevation
(`sunAzimuth`, `sunElevation`, degrees, Torque's `Sun` convention). The scene lighting points the sun along it while
the real-time model lights the frame; the baked (Classic) model always keeps the mission's sun, so all-`classic` is
unchanged (pixel-identical, `work/t-467/r4/proof/classic4/`). The `sky` levers' azimuth and elevation offsets move the
Modern sun by the same amounts they move the mission's. Everything that lights from the sun follows the one direction:
the cascades, the static sun shadow, the sky ambient and probes (they read `sun.position` and rebake on a change), the
liquids' glint, the volumetrics and god rays, the clouds' light (the Modern sky anchors its colours at the Modern sun,
`world.ts` sky host), the Classic sun flare and the projected shadows (`liveSunDirection`). Rows written in round 4:

| Map          | Mission (azimuth, elevation) | Modern        | Why                                                                                                       |
| ------------ | ---------------------------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| world_1      | 240, 25                      | 120, 40       | lights the sink's slope; the bones' and skull's shadows fall across the view                              |
| swamp        | 180, 170 (= 0, 10)           | 0, 28         | the moon stays ahead over the water (its glint and the storm's low light); the bot's shadow reads         |
| world_4      | 120, 19                      | 120, 35       | the mission's bearing raised; the island's casters shadow the rock, the lava side stays in low warm light |
| iceland      | 20, 15                       | -70, 40       | lights the slope and lays the bot's shadow across it                                                      |
| metalworld_2 | 59, 45                       | the mission's | already readable (guard 0.27)                                                                             |

Colour stays the mission's sun colour through the look's gain and saturation (no atmosphere re-tint for the raised sun).

## Why

- **Keep the mission's sun and lower the guard's bound:** rejected; the frames carry no readable shadow and the owner's
  complaint stands.
- **Move the sink poses instead of the sun:** rejected; the playfield in a real match is the whole map, and a low sun
  leaves most of it flat whatever the camera.
- **One raised elevation for every map:** rejected; the azimuth decides which slopes face the sun (iceland passed only
  from -70), and swamp's mood needs its moon ahead of the camera.
- **Time of day in the simulation:** deferred (T-450: sky state in the simulation is out of scope); this is render-only.

## Consequences

- The Modern frame is no longer lit from the mission's direction: a Modern capture compared with the original's frames
  must not judge the sun's direction. Classic is the parity mode.
- `sink` poses other than `sunward` keep the mission's bearing (frames compare across rounds); `sunward` faces the live
  sun.
- Mixed levels: with Clouds above `classic` and Shadow quality `classic` (the baked model), the sky anchors at the
  Modern sun while the light keeps the mission's; the sky's level then differs by `skyLevel` of the two sines
  (`sky-time-math.ts`). Not seen as a defect in round 4; unverified.
