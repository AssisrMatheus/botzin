// world_1's Sky and WaterBlock parameters (T-087). Each value is cited to the mission file, a script or the engine
// field table; `world-environment.test.ts` re-reads `work/scripts/decompiled/base/data/missions/world_1.mis` and fails
// when a constant here differs from it, so a citation cannot drift. The classes are stock TGE 1.4 (`Sky`:
// `vendor/tge14/$HWNDPARENT/engine/terrain/sky.cc`, `WaterBlock`: `terrain/waterBlock.cc` and `terrain/fluidRender.cc`);
// Botzin's executable carries the same persistent-field tables (file offset `0x345a08` `SkySolidColor` ... file offset `0x346b3c`
// `UseDepthMask`, file offsets of `work/unpacked/botzin.patch.exe`), so the render code is taken as stock (`HYPOTHESIS`
// for the render functions themselves; the field tables are observed).

/** The mission file the constants below are read from, relative to `work/scripts/decompiled`. */
export const WORLD_1_MISSION = 'base/data/missions/world_1.mis';

/** The `Sky` object (`script:base/data/missions/world_1.mis:18 "new Sky(Sky)"`). */
export const WORLD_1_SKY = {
  /** `script:base/data/missions/world_1.mis:23-25 "cloudHeightPer"`; inert: `sky_day.dml` has no cloud layer (T-231). */
  cloudHeightPer: [0.349971, 0.25, 0.199973] as const,
  /** `script:base/data/missions/world_1.mis:26-28 "cloudSpeed1"` to `"cloudSpeed3"`; inert as above. */
  cloudSpeed: [0.0001, 0.0002, 0.0003] as const,
  /** `script:base/data/missions/world_1.mis:31 "fogColor"`; the sky clears to its 8-bit ceiling (`sky.cc:174`). */
  fogColor: [0.82, 0.82, 0.82] as const,
  /** `script:base/data/missions/world_1.mis:30 "fogDistance"`. */
  fogDistance: 300,
  /**
   * `script:base/data/missions/world_1.mis:35 "fogVolume1"`: visible distance, minimum and maximum height. Its
   * percentage is 0, not 1, because `fogStorm1 = 1` (`script:base/data/missions/world_1.mis:32 "fogStorm1"`) makes the
   * volume a storm volume and `Sky::onAdd` starts those at 0 (`sky.cc:132`); no script calls `stormFog`
   * (`work/scripts/decompiled` has no such call), so it stays 0.
   */
  fogVolumes: [
    {
      maxHeight: 71,
      minHeight: 0,
      percentage: 0,
      visibleDistance: 300
    }
  ],
  /** `script:base/data/missions/world_1.mis:22 "~/data/skies/sky_day.dml"`; the pack converts it to `sky_day.json`. */
  materialList: 'data/skies/sky_day.dml',
  /** `script:base/data/missions/world_1.mis:46 "noRenderBans"` = 0: the fog bans are drawn. */
  noRenderBans: false,
  /** `script:base/data/missions/world_1.mis:45 "renderBottomTexture"` = 0: only five faces are drawn (`sky.cc:887`). */
  renderBottomTexture: false,
  /** `script:base/data/missions/world_1.mis:44 "useSkyTextures"` = 1. */
  useSkyTextures: true,
  /** `script:base/data/missions/world_1.mis:29 "visibleDistance"`. */
  visibleDistance: 500,
  /** `script:base/client/defaults.cs:47 "$pref::visibleDistanceMod"`: scales the sky radius (`sky.cc:1170`). */
  visibleDistanceMod: 1,
  /** `script:base/data/missions/world_1.mis:41 "windVelocity"` xy: the clouds' scroll direction (`Sky::initSkyData`); inert here. */
  wind: [6.10326, 3.42787] as const
} as const;

/**
 * The direction light travels, from the `Sun`'s `azimuth` and `elevation` (stock `terrain/sun.cc:88-99`,
 * `MathUtils::getVectorFromAngles`: north is +y, the azimuth runs clockwise, the elevation upward, and the light travels
 * opposite to the vector toward the sun). Botzin's `Sun` field table registers `azimuth` (offset `0x98`), `elevation`
 * (`0x9c`), `color` (`0x68`) and `ambient` (`0x78`) and no `direction` (`bin:0x612cc0..0x612d4a`, strings `bin:0x746a8c`
 * and `bin:0x746a80`), so the mission's `direction` line is ignored. The terrain's baked lumels agree: they correlate
 * with N.L at 0.90 for azimuth 240 (the best of a 180..280 sweep) and negatively with the mirrored sense
 * (`work/t-093/direction-check.py`).
 */
export const sunDirectionFromAngles = (
  azimuthDegrees: number,
  elevationDegrees: number
): readonly [number, number, number] => {
  const azimuth = (azimuthDegrees * Math.PI) / 180;
  const elevation = (elevationDegrees * Math.PI) / 180;

  return [
    -Math.cos(elevation) * Math.sin(azimuth),
    -Math.cos(elevation) * Math.cos(azimuth),
    -Math.sin(elevation)
  ];
};

/** The `Sun` object, used by the water's specular term (`fluidRender.cc:811`, the sun light's direction). */
export const WORLD_1_SUN = {
  /** `script:base/data/missions/world_1.mis:53 "ambient"`. */
  ambient: [0.3, 0.3, 0.25] as const,
  /** `script:base/data/missions/world_1.mis:50 "azimuth"`. */
  azimuth: 240,
  /** `script:base/data/missions/world_1.mis:52 "color"`. */
  color: [0.7, 0.7, 0.6] as const,
  /** The direction the light travels, Torque axes, from the azimuth and elevation (see `sunDirectionFromAngles`). */
  direction: sunDirectionFromAngles(240, 25),
  /** `script:base/data/missions/world_1.mis:51 "elevation"`. */
  elevation: 25
} as const;

/**
 * The `WaterBlock(River)` (`script:base/data/missions/world_1.mis:865 "new WaterBlock(River)"`). Only the fields the
 * stock class declares are listed (`waterBlock.cc:706-762`). The mission also sets `envMapTexture`, `extent`,
 * `floodFill`, `params0`..`params3`, `seedPoints` and `textureSize` (`script:base/data/missions/world_1.mis:893-901`);
 * none is a persistent field of the engine's `WaterBlock` (Botzin's field table at file offset `0x346a28`-`0x346b3c` has
 * `envMapOverTexture` and `envMapUnderTexture`, not `envMapTexture`), and the same names appear only in the editor's
 * default template (file offset `0x3922e6`), so the engine ignores them and the water has no environment map.
 */
export const WORLD_1_WATER = {
  /** `script:base/data/missions/world_1.mis:887 "DepthGradient"`. */
  depthGradient: 1,
  /** `script:base/data/missions/world_1.mis:883 "DistortGridScale"`. */
  distortGridScale: 0.1,
  /** `script:base/data/missions/world_1.mis:884 "DistortMag"`. */
  distortMagnitude: 0.05,
  /** `script:base/data/missions/world_1.mis:885 "DistortTime"`. */
  distortTime: 0.5,
  /** `script:base/data/missions/world_1.mis:877 "envMapIntensity"`. */
  envMapIntensity: 0.4,
  /** `script:base/data/missions/world_1.mis:881 "FlowAngle"`. */
  flowAngle: 0,
  /** `script:base/data/missions/world_1.mis:882 "FlowRate"`. */
  flowRate: 0,
  /** `script:base/data/missions/world_1.mis:889 "MaxAlpha"`. */
  maxAlpha: 1,
  /** `script:base/data/missions/world_1.mis:888 "MinAlpha"`. */
  minAlpha: 0.03,
  /** `script:base/data/missions/world_1.mis:866 "position"` (terrain space is the world minus 1024). */
  position: [-112, -592, -6.7925] as const,
  /** `script:base/data/missions/world_1.mis:890 "removeWetEdges"`. */
  removeWetEdges: false,
  /** `script:base/data/missions/world_1.mis:868 "scale"`: the block's x and y extent and the height above `position`. */
  scale: [512, 512, 50] as const,
  /** `script:base/data/missions/world_1.mis:886 "ShoreDepth"`. */
  shoreDepth: 20,
  /** `script:base/data/missions/world_1.mis:871 "ShoreTexture"`. */
  shoreTexture: 'data/textures/water2',
  /** `script:base/data/missions/world_1.mis:891 "specularColor"`. */
  specularColor: [1, 1, 1, 1] as const,
  /** `script:base/data/missions/world_1.mis:892 "specularPower"`. */
  specularPower: 6,
  /** `script:base/data/missions/world_1.mis:880 "SurfaceParallax"`; the drift it scales is 0 (`FlowRate` 0). */
  surfaceParallax: 0.5,
  /** `script:base/data/missions/world_1.mis:870 "surfaceTexture"`. */
  surfaceTexture: 'data/textures/water2',
  /** `script:base/data/missions/world_1.mis:879 "TessShore"`: shore texture repeats across the block. */
  tessellationShore: 60,
  /** `script:base/data/missions/world_1.mis:878 "TessSurface"`: surface texture repeats across the block. */
  tessellationSurface: 50,
  /** `script:base/data/missions/world_1.mis:869 "UseDepthMask"`: the multi-texture depth-map path (`fluidRender.cc:139`). */
  useDepthMap: true,
  /** `script:base/data/missions/world_1.mis:875 "waveMagnitude"`: the wave height factor is a quarter of it. */
  waveMagnitude: 1
} as const;

/**
 * The terrain's empty-square runs (`script:base/data/missions/world_1.mis:66 "emptySquares"`): each is
 * `(run << 16) | offset` with the offset a linear index `y * 256 + x` (`terrData.cc:136`). None lies under the water
 * block (checked by `water-depth.test.ts`).
 */
export const WORLD_1_EMPTY_SQUARES = [
  99_744, 443_522, 443_778, 444_034
] as const;

/** `TerrainBlock` squares per side of one block (`terrData.h`, `BlockSquareWidth`). */
export const TERRAIN_BLOCK_SQUARES = 256;

/** `TerrainBlock.position` is -1024 on both axes: the water's fluid space adds 1024 (`waterBlock.cc:523`). */
export const FLUID_SPACE_OFFSET = 1024;

/** `script:base/data/missions/world_1.mis:65 "squareSize"`. */
export const WORLD_1_SQUARE_SIZE = 8;
