// world_1's scene objects other than statics, foliage, terrain, sky and water (T-110): the ambient dirigible `Movie` and
// the two `outdoorflash` `StaticShape`s. Each value is cited to the mission file or the datablock script;
// `scene-objects.test.ts` re-reads `work/scripts/decompiled/base/data/missions/world_1.mis` and fails when a constant
// differs from it. Evidence for what the original does with them: `docs/research/scene-objects.md`.

/** The mission's `Movie` and the `Actor` and `MoviePivot` inside it (`script:base/data/missions/world_1.mis:1055 "new Movie(dirigible2)"`). */
export const WORLD_1_MOVIE = {
  /** `script:base/data/missions/world_1.mis:1067 "dataBlock"`: `DirigibleActorData`, whose shape is `script:base/server/fxdata.cs:69 "~/data/shapes/scene/dirigible.dts"`. */
  actor: {
    /** `script:base/data/missions/world_1.mis:1071 "cyclic"`: the path loops (`Actor::advanceTime`, `bin:0x473d8e`). */
    cyclic: true,
    /** `script:base/data/missions/world_1.mis:1069 "id"`: the `.mv` record whose slot equals it plays (`Movie::addActor`, `bin:0x499d74`). */
    id: 0,
    /** `script:base/data/missions/world_1.mis:1070 "length"`: ticks of 32 ms in one loop, 38,400 ms. */
    lengthTicks: 1200,
    shape: 'scene/dirigible.dts'
  },
  /** `script:base/data/missions/world_1.mis:1057 "autoPlay"`: `processMissionObjects` calls `Movie::play` (`script:base/server/fxdata.cs:2518 "processMissionObjects"`). */
  autoPlay: true,
  /** `script:base/data/missions/world_1.mis:1056 "fileName"`; the pack decodes it to `data/movies/dirigible2.json`. */
  fileName: 'base/data/movies/dirigible2.mv',
  /** `script:base/data/missions/world_1.mis:1055 "new Movie(dirigible2)"`. */
  name: 'dirigible2',
  /** The `MoviePivot` child (`script:base/data/missions/world_1.mis:1058 "MoviePivot"`): position, then `rotation` as axis and degrees. */
  pivot: {
    /** `script:base/data/missions/world_1.mis:1059 "position"`. */
    position: [-16.4673, -312.932, 50.6788],
    /** `script:base/data/missions/world_1.mis:1060 "rotation"`. */
    rotation: [1, 0, 0, 0],
    /** `script:base/data/missions/world_1.mis:1061 "scale"`. */
    scale: [1, 1, 1]
  }
} as const;

/** One `StaticShape` the mission places. */
export type WorldStaticShape = {
  /** The datablock name; its shape is `script:base/server/fxdata.cs:87 "~/data/shapes/scene/outdoor.dts"`. */
  readonly dataBlock: string;
  /** The mission line of the `new StaticShape()`. */
  readonly line: number;
  readonly position: readonly [number, number, number];
  /** Axis and angle in degrees. */
  readonly rotation: readonly [number, number, number, number];
  readonly scale: readonly [number, number, number];
  readonly shape: string;
};

/**
 * The two `StaticShape`s of the mission, both `outdoorflash` (`script:base/data/missions/world_1.mis:1098 "new StaticShape"`,
 * `script:base/data/missions/world_1.mis:1129 "new StaticShape"`). `StaticShapeData::onAdd` plays the shape's `ambient`
 * sequence on each (`script:base/server/fxdata.cs:2432 "StaticShapeData::onAdd"`).
 */
export const WORLD_1_STATIC_SHAPES = [
  {
    dataBlock: 'outdoorflash',
    line: 1098,
    position: [99.3816, -319.382, 98.0261],
    rotation: [0, 0, -1, 75],
    scale: [1, 1, 1],
    shape: 'scene/outdoor.dts'
  },
  {
    dataBlock: 'outdoorflash',
    line: 1129,
    position: [-165.308, -277.097, 112.581],
    rotation: [0, 0, 1, 100],
    scale: [1, 1, 1],
    shape: 'scene/outdoor.dts'
  }
] as const satisfies readonly WorldStaticShape[];

/** The sequence `StaticShapeData::onAdd` plays on every static shape (`script:base/server/fxdata.cs:2436 "ambient"`). */
export const STATIC_SHAPE_AMBIENT = 'ambient';
