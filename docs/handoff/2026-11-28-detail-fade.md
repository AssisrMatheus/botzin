# Detail fade

> **Status:** Built (2026-11-28). Owner request: improve terrain and object pop-in with the timed LOD dither fade from
> a gamedev video (`work/popin-tweet/`: the video, its local transcript and frames).

## Done

- `260e63ea`: Modern cross-fades a static, bot or weapon when its DTS detail level changes. The level choice is
  unchanged; the change triggers a 0.25 s fade (lever `detailFade.seconds`) in which the two levels discard
  complementary pixels of a 4x4 Bayer pattern (`render-kit/shapes/detail-fade.ts`,
  [`quality-tiers.md#detail-fade`](../modern-rendering/quality-tiers.md#detail-fade)). New check setting Detail fade
  (`geometry.detailFade`): Classic off with no mask in its shaders, low to ultra on.
- Owner follow-up: the fade is always on, in every preset Classic included, with no setting. The `geometry.detailFade`
  check, its level file, messages and graphics step are removed; every shape material carries the mask.
- `detail-fade.test.ts` pins the instant first choice, the timed shares, the mid-fade reversal, fading to no level and
  the reflection camera's instant path. Game tests 3112 + 138 DOM pass.
- Real-GPU check (nvidia/ampere, `?match&debug&map=world_1&camera=-13,-246,75;-13,-366.1,68;30`, `high`, fade 1 s,
  Geometry detail 1.75 to 2): `alientree_1` goes 32 to 64 with its leaves dithering in mid-fade, clean before and
  after, no shader errors (`work/detail-fade/ztree.png`).

## Uncertain

- Terrain is unchanged: its chunks already geomorph by the original's grow range (`packages/terrain/src/lod.rs`). A
  timed terrain fade would change ported LOD logic and is not started.
- Every shape material discards through the mask, which turns off early depth rejection for shapes.
  Not measured; shapes are few draws.
- No e2e or Classic suite ran. Classic now carries the mask too; a still camera settles, so its frames should match
  unless a capture lands mid-fade.
- The tweet's replies could not be read (X blocks the mirrors); only the video was used.
