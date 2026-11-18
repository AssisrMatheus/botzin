// world_1's `fxFoliageReplicator` datablock (T-097). Each value is cited to the mission file;
// `world-foliage.test.ts` re-reads `work/scripts/decompiled/base/data/missions/world_1.mis` and fails when a constant
// differs from it. The class is stock TGE 1.4 (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxFoliageReplicator.cc`);
// Botzin's executable carries its name and the same persistent-field table (file offsets of
// `work/bin/botzin.patch.exe`: `fxFoliageReplicator` 3328842, `FoliageRetries` 3328632, `AllowedTerrainSlope` 3328000,
// `AllowWaterSurface` 3328024, `CullResolution` 3328400). Placement is recovered at `bin:0x4f2800` and
// `bin:0x5aacb0`; see `docs/research/statics-foliage.md` for the original-memory comparison.

/** The one replicator of world_1 (`script:base/data/missions/world_1.mis:316 "new fxFoliageReplicator(Foliage)"`). */
export const WORLD_1_FOLIAGE = {
  /** `script:base/data/missions/world_1.mis:366 "AllowedTerrainSlope"`, degrees. */
  allowedTerrainSlope: 90,
  /** `script:base/data/missions/world_1.mis:362 "AllowOnInteriors"`. */
  allowOnInteriors: false,
  /** `script:base/data/missions/world_1.mis:363 "AllowOnStatics"`. */
  allowOnStatics: false,
  /** `script:base/data/missions/world_1.mis:361 "AllowOnTerrain"`. */
  allowOnTerrain: true,
  /** `script:base/data/missions/world_1.mis:364 "AllowOnWater"`. */
  allowOnWater: false,
  /** `script:base/data/missions/world_1.mis:365 "AllowWaterSurface"`. */
  allowWaterSurface: false,
  /** `script:base/data/missions/world_1.mis:348 "AlphaCutoff"`. */
  alphaCutoff: 0.2,
  /** `script:base/data/missions/world_1.mis:346 "FadeInRegion"`. */
  fadeInRegion: 10,
  /** `script:base/data/missions/world_1.mis:347 "FadeOutRegion"`. */
  fadeOutRegion: 1,
  /** `script:base/data/missions/world_1.mis:338 "FixAspectRatio"`. */
  fixAspectRatio: true,
  /** `script:base/data/missions/world_1.mis:339 "FixSizeToMax"`. */
  fixSizeToMax: false,
  /** `script:base/data/missions/world_1.mis:328 "FoliageCount"`. */
  foliageCount: 800,
  /** `script:base/data/missions/world_1.mis:327 "FoliageFile"`; the pack converts it to `foliage3.webp`. */
  foliageFile: 'data/textures/foliage3',
  /** `script:base/data/missions/world_1.mis:329 "FoliageRetries"`. */
  foliageRetries: 100,
  /** `script:base/data/missions/world_1.mis:349 "GroundAlpha"`. */
  groundAlpha: 1,
  /** `script:base/data/missions/world_1.mis:322 "HideFoliage"`. */
  hideFoliage: false,
  /** `script:base/data/missions/world_1.mis:330 "InnerRadiusX"`. */
  innerRadiusX: 0,
  /** `script:base/data/missions/world_1.mis:331 "InnerRadiusY"`. */
  innerRadiusY: 0,
  /** `script:base/data/missions/world_1.mis:356 "LightOn"`. */
  lightOn: false,
  /** `script:base/data/missions/world_1.mis:337 "MaxHeight"`. */
  maxHeight: 2,
  /** `script:base/data/missions/world_1.mis:335 "MaxWidth"`. */
  maxWidth: 0.7,
  /** `script:base/data/missions/world_1.mis:336 "MinHeight"`. */
  minHeight: 0.4,
  /** `script:base/data/missions/world_1.mis:334 "MinWidth"`. */
  minWidth: 0.4,
  /** `script:base/data/missions/world_1.mis:340 "OffsetZ"`. */
  offsetZ: 0,
  /** `script:base/data/missions/world_1.mis:332 "OuterRadiusX"`. */
  outerRadiusX: 150,
  /** `script:base/data/missions/world_1.mis:333 "OuterRadiusY"`. */
  outerRadiusY: 150,
  /** `script:base/data/missions/world_1.mis:317 "position"` (Torque axes). */
  position: [-41.8608, -282.535, 69.4858] as const,
  /** `script:base/data/missions/world_1.mis:341 "RandomFlip"`. */
  randomFlip: true,
  /** `script:base/data/missions/world_1.mis:318 "rotation"`: axis and angle in degrees (no rotation). */
  rotation: [1, 0, 0, 0] as const,
  /** `script:base/data/missions/world_1.mis:326 "Seed"`. */
  seed: 1376312289,
  /** `script:base/data/missions/world_1.mis:350 "SwayOn"`. */
  swayOn: false,
  /** `script:base/data/missions/world_1.mis:342 "UseCulling"`. */
  useCulling: true,
  /** `script:base/data/missions/world_1.mis:345 "ViewClosest"`. */
  viewClosest: 1,
  /** `script:base/data/missions/world_1.mis:344 "ViewDistance"`. */
  viewDistance: 50
} as const;
