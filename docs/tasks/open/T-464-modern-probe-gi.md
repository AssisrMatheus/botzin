# T-464: Modern probe GI and screen-space bounce (T-450 wave C)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/probe-grid.test.ts src/render-kit/stack/features/probe-gi-params.test.ts src/render-kit/stack/features/bake-geometry.test.ts src/render-kit/stack/features/lighting-rebake.test.ts src/render-kit/stack/graphics-settings.test.ts`:
     0 fail (layout counts 12,288 and 49,152 over 512 m; layer heights; sphere ray set; SH projection: a uniform sky
     gives pi L, an upper-hemisphere sky lights up-facing and not down-facing normals; a probe whose rays all miss sees
     the ambient's sky; octahedral round trip; placement and edge fade; level setups High and Ultra, none below; shading
     attributes in the bake copy).
  2. `cd packages/graphics-presets && bun test src`: 0 fail.
  3. `pnpm --filter @botzin/doc-links start check`: `PASS`, 0 broken.
  4. One narrow real-GPU smoke per level, `apps/game/e2e/modern.ts --scenes feature:gi --no-triggers --port 4339
     --perf-frames 240 --size 2560x1440` at
     `--settings '{"giQuality":"high","aoQuality":"high","shadowQuality":"medium","antiAliasing":"high"}'` and the
     same with `"giQuality":"ultra"`, adapter not `swiftshader`, each ending `PASS modern summary`, which includes the
     feature's frame check (`validation/features/gi.ts`, bounds set before the first run): relocation (every probe
     nominally inside the closed test box is off or outside it), determinism (the target copy of the load bake, a second
     one-frame bake and a chunked rebake at `rebake.frameBudgetMs` 0.25 are bitwise equal), colour bleed (near-over-far
     red/green ratio rises by at least 0.02 with probes against `gi.share` 0), no leak (under the overhang below 0.8 of
     open ground, and probes lift it by less than 30 % over the sky ambient alone), no pop (after a `sky.sunIntensity`
     change no frame carries more than 40 % of the change under the slab, the change at least 2 luma levels). The
     worker views the frames.
  5. Per-pass GPU ms per level at 2560x1440 recorded here and in `giQuality.json`'s cites; load bake time recorded.
- **Attempts:** 1/3 (paused)
- **Depends on:** T-458 (static BVH, scheduler, sky ambient), T-460 (`skySH`); absorbs T-321

## Objective

Probe GI for GI quality `high` and `ultra` (global-illumination.md section 3, ADR 0027, ADR 0028 entry 13): the
terrain-following grid, relocation, the bake against the static BVH (sun shadowed, sky from the ambient's anchored SH or
`skySH`, bounces), blended rebakes through T-458's scheduler, the per-fragment gather in every lit opaque material over
the sky ambient; then the screen-space bounce at `ultra` if it fits.

## Done when

- [ ] Oracle 1-5 on one tree

## Notes / evidence

- Absorbs T-321 (`docs/tasks/open/T-321-probe-gi-bake.md`): its oracle items map to oracle 4 here (6, 7, 8 of the GI
  page; 4, 5 of lighting-rebakes); 3 (no per-frame dispatch) holds by construction (the entry runs only on events);
  T-321 can move to done/ with T-464 once validated.
- Storage decision: ADR 0054 (Proposed): SH9 irradiance on both levels, an 8x8 octahedral visibility tile on Ultra,
  the port's own gather, buffers packed to the 8-storage-buffer default limit. The level file keeps `gi.storage`
  `octahedral` for Ultra (renaming needs `packages/graphics-presets/src/settings.test.ts`, outside the write paths);
  `probeSetupOf` reads it as `sh+visibility`.
- r187 facts used: `ComputeNode.js:214` (a void WGSL call as a compute root is emitted as a statement; inside `Fn` it is
  not), `WebGPUBackend.js:97` (`requiredLimits` `{}`: 8 storage buffers per stage), `SSGINode.js:94,363`
  (`resolutionScale` exists in r187, which the GI page says r186 lacked), three-mesh-bvh 0.9.18 `fns.js:115`
  (`side = sign( det )`, normal faces the ray), `getRaycastFirstHitFn.js` (`indices`, `barycoord`).

## Measured so far (smoke1 and the ad-hoc session, 2560x1440 and 1280x720, RTX 3070 `nvidia/ampere`)

- `work/t-464/smoke1.log`: frames drawn, perf snapshot fps 59.9 (vsync), whole-frame GPU 3.12 ms at High (no per-pass
  table yet); check FAIL (relocation, bleed, pop; determinism and leak passed).
- High load: BVH with shading 131,120 triangles, build 84 ms, pack 14 ms; relocation pass about 70 ms (GPU wall, one
  dispatch); load bake 147 ms GPU wall (96 chunks: 2 bounces x 48 blocks of 256 probes x 64 rays); probe memory
  6.0 MB (irradiance 3 x 1.38 MB, scratch 1.38 MB, layout 0.26 MB, rays 0.26 MB).
- Probe values read back: an open probe's up irradiance 0.940 against pi x mission ambient 0.942 (the anchor holds);
  next to the red block the +x irradiance is (0.893, 0.535, 0.449) (bleed is in the probes); under the slab 0.264 up.

## Questions

## Attempt log

### Attempt 1 (re-architect, 2026-11-20): PAUSED by the owner

**Tree state:** `tsc` clean for every file touched (only the pre-existing paraglide errors); unit tests above 0 fail
(`bun test src/render-kit/stack src/scenes/match`: 1398 pass, the 9 fails are the pre-existing paraglide module
errors). Nothing committed.

**Built (new files):** `render-kit/stack/features/probe-grid.ts` (+ test: layout, ray set, SH projection, sky
coefficients, octahedral map, placement, memory), `probe-gi-params.ts` (+ test: `probeSetupOf`, `gi` lever group,
`GI_EFFECT`), `probe-gi-bakes.ts` (buffers, gather WGSL, trace/project per bounce, relocation, Ultra visibility tile,
`skySH` sky kernel, keep/blend), `probe-gi.ts` (controller: build, load bake via `scheduler.runNow(GiLook)`, fade-in,
entry 13, gather node, read/describe/dispose), `scenes/match/validation/features/gi.ts` (feature scene and check),
`docs/adr/0054-probe-gi-storage-and-gather.md`.

**Changed (shared files, small and additive):** `features/ambient.ts` (owns the probes; shading BVH when probes are on;
`getGI` mixes the probe gather over the sky ambient; `setGiTuning`/`giTuning`; describe/dispose/ownedResources),
`features/ambient-params.ts` (`AmbientSetup.probes`, `needsBvh`), `features/bake-geometry.ts` (+ test: per-vertex
`albedo`/`emissive` from material colour, `userData.giAlbedo`/`giEmissive` hooks, texture mean lever),
`features/static-bvh.ts` (shaded attributes, `raycastFirstHit`, `attributes`), `features/lighting-rebake.ts`
(`probe-gi` builtBy T-464), `graphics-levers.ts` (`gi` group), `graphics-settings.test.ts` (GI high is built now),
`validation/features/registry.ts` (`gi`), `packages/graphics-presets/presets/settings/giQuality.json` (`built` adds
high and ultra; cites not yet updated).

**Half-written / debug code to remove before validation:**
- `probe-gi-bakes.ts`: `debugRay` export at the end (TEMP-DEBUG); the relocation kernel's active write encodes
  diagnostic counts into `w` (`1.0 + back + misses * 100.0 + fronts * 10000.0 + round * 0.5`): restore to `1.0` once
  fixed (the gather only tests `w < 0.5`).
- `probe-gi.ts`: `debugRelocate` (TEMP-DEBUG).
- `ambient.ts`: `debugRay` member (TEMP-DEBUG).
- `validation/features/gi.ts`: `globalThis.__gi` (TEMP-DEBUG).

**Open bug (blocking the oracle): relocation does not detect probes inside the closed test box.** The BVH is right:
single debug rays from inside the box (`debugRay`, along the axes and along the probe's own sphere directions) all
return `side` -1 (back face). But the relocation kernel counts back = 1 of 32 for probe 6436 at any ray count (8, 32,
64) and any range (0, 192, 1000), so its loop classifies almost every ray as a miss or a front hit. The diagnostic `w`
encoding (misses, fronts, back) was added to find which, and its run was stopped by the pause. Suspects, in order: the
loop variable `round` shadowing the WGSL builtin; the `$RAY`/`$HIT` struct vars declared inside the inner loop; the
`tagged()` placeholder split mangling the kernel text (print the generated WGSL with the Inspector or by logging the
compute node's code). Consequence today: probes inside closed geometry stay active with zero light and darken their
neighbours (the bleed check read 1.002 against the 0.02 bound partly for this).

**Other findings to act on:**
- Bleed: near the sun-lit face the direct sun dominates; with relocation fixed, re-run. If still under the bound,
  measure on the ground in the slab's shade facing the lit block, or with the T-458 overcast levers
  (`sky.sunIntensity` 0.25, `sky.ambientIntensity` 1.8), and record why the bound moved.
- Pop check: its first sample is taken right after `gi.share` returns to 1 (a stale TAAU frame, 42 -> 17); settle 16
  frames before the first sample. The sun-intensity change barely moved the ground under the slab (17.4 -> 16.9): check
  whether the probe rebake ran (`scheduler.describe().bakesStarted` was 0 at the load describe; re-read after the event).
- Leak passed (ratio 0.12, lift 0.40: the probes are darker than the sky ambient under the slab).
- Determinism passed bitwise (chunked rebake in 96 frames at budget 0.25 against the load bake and a one-frame bake);
  re-run after the relocation fix (an all-zero probe would also compare equal).

**Next steps:** (1) fix relocation, remove the debug code; (2) fix the pop check's first sample; (3) smoke High then
Ultra with oracle 4's commands, view the frames; (4) per-pass GPU ms with `--mixes` (base GI medium, GI high, GI
ultra) and the gather's on-minus-off (`gi.share` 0 against 1), write them here and in `giQuality.json` cites; (5)
SSGI: r187 `SSGINode` has `resolutionScale`, but it needs the previous frame's lit colour from the scene pass and
`rg11b10ufloat-renderable`; decide built or off with the measured reason; (6) docs: global-illumination.md "Probe GI as
built (T-464)" section (anchor already cited by the code: `#probe-gi-as-built-t-464`, so doc-links fails until it
exists) and Covers entries, lighting-rebakes.md entry 13 built, quality-tiers.md GI rows (Ultra storage meaning),
`docs/adr/index.md` row for 0054, T-450 Attempt log entry, T-321 note.

**Unverified:** everything at Ultra (visibility tile and Chebyshev gather never run); the skySH sky path (Clouds
quality above classic); every sink and a match; Classic readback and all-classic graph (the code builds nothing
without `ambientSetupOf`); restart memory and the allocation profile; the 8-storage-buffer count in lit materials at
Ultra with other wave-C features merged.
