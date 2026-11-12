# T-245: The sky's fog bans blend on encoded 8-bit values, as the original's framebuffer does

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's ban draw is cited in the binary (Botzin's `Sky::renderObject` / ban render and
  `calcBans`, blend state and vertex alphas; stock `sky.cc:942` for comparison only); (2) a unit test pins named ban pixels
  from `work/t-229/Islands/frames/south-sea.png` (sky texel, fog colour `Islands.mis:30`, alpha) to the encoded blend within
  1-2 bytes and misses a linear one; (3) `frame-compare cells` on T-232's frames (masks and commands in
  `work/t-232/score/`, `docs/tasks/open/T-232-map-islands.md` attempt 2) gives 0 failing cells in `east-far` and
  `south-sea` and only the non-band cells in `west-water`; (4) Classic 10/10; any world_1 or iceland frame that moves is
  viewed and reported to the orchestrator before a re-bless (owner review), and T-197's iceland cell scores do not get worse.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Port the original's ban blend domain: the port blends the sky's fog bans into the linear half-float scene target
(`sky.ts:187-215`, ADR 0015), the original blends encoded bytes (`glBlendFunc`, 8-bit back buffer), which shows on Islands'
saturated blue fog over a cream sky as dR +13..+23 across the horizon band (T-232 attempt 2, "Failure A").

## Done when

- [ ] Ban draw and blend state cited from the binary
- [ ] Encoded-domain ban blend in the port (precedent: `mission-area-wall.ts` T-207, `decals.ts` T-209: frame read,
      encode, mix, decode), allocation-free, with its lever
- [ ] Pixel unit test (encoded passes, linear misses)
- [ ] T-232 band cells 0; Classic 10/10; moved frames viewed and reported

## Notes / evidence

- T-232 attempt 2: south-sea x 900, original red at y 330/346/358 = 202/158/124 is the 8-bit blend of sky red ~254 and
  fog red 51 at alpha 0.256/0.473/0.64; the port's 225/194/165 is the same alphas blended in linear light.
- The worker's option 1 (fold the ban alpha into the sky-box shader) rests on a `HYPOTHESIS` that the ban strip lies on
  the box; check against `sky-state.ts` and the binary first. Option 2 is a frame-read blend like T-207's.
- T-200 matched iceland and world_1 because their fog colour is close to the sky behind the band.

## Questions

## Attempt log
