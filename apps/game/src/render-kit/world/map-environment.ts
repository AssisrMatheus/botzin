// The map's environment as the renderer reads it (T-193): the mission's `Sky`, `Sun`, `fxSunLight`, `WaterBlock` and
// `fxFoliageReplicator` from the content pack's `environments.<map>` (the fields as `content-import` copied them from
// the `.mis`, T-190) and the terrain placement from `maps.<map>`. Selecting a map is the port's `$Game::Mission.file`
// (`script:base/server/gamelobby.cs:371 "loadMission($Game::Mission.file"`). The `WORLD_1_*` constants stay as the
// cited reference: `map-environment.test.ts` checks that world_1's environment read here equals them field for field,
// and re-reads `world_1.mis` and `iceland.mis` so every value read here is traced to its mission line.
//
// Shell only (INV-STRUCTURE-005): it turns mission text into the numbers the renderer draws with; no rule reads it.
import type { FlareChannelInput, FlareInput } from '@botzin/movie/movie-wasm';

import type { SkyFogVolume } from '../stack/sky-state.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { countFogVolumes } from '../stack/world-fog-volumes.ts';
import snowAtlases from './snow-atlases.json' with { type: 'json' };
import { sunDirectionFromAngles } from './world-environment.ts';
import { WORLD_1_FOLIAGE } from './world-foliage.ts';

/** `$pref::visibleDistanceMod` (`script:base/client/defaults.cs:47`): scales the sky radius (`sky.cc:1170`). */
export const VISIBLE_DISTANCE_MOD = 1;

/** Every field of an `fxFoliageReplicator`, shaped like `WORLD_1_FOLIAGE`. */
export type FoliageReplicator = {
  readonly [K in keyof typeof WORLD_1_FOLIAGE]: Widen<
    (typeof WORLD_1_FOLIAGE)[K]
  >;
};
/** One mission object as `content-import` writes it (`MissionObject`, `packages/game-schema/src/content.rs`). */
export type MissionObjectData = {
  readonly children: readonly MissionObjectData[];
  readonly class: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly name: null | string;
};

/** An RGB triple, 0 to 1. */
type Rgb = readonly [number, number, number];

/** A Torque vector. */
type Vec3 = readonly [number, number, number];

/** Widens a literal type to its primitive, and literal tuples to plain number tuples. */
type Widen<T> = T extends boolean
  ? boolean
  : T extends number
    ? number
    : T extends string
      ? string
      : T extends readonly number[]
        ? { readonly [K in keyof T]: number }
        : T;

/** Indicates that the content has no usable environment for the map. */
export class MapEnvironmentError extends Error {
  readonly code = 'map-environment' as const;
  readonly name = 'MapEnvironmentError';
}

/** A field reader over one object: case-insensitive keys (Torque field names are), with the keys it could not read. */
const reader = (object: MissionObjectData) => {
  const fields = new Map(
    Object.entries(object.fields).map(([key, value]) => [
      key.toLowerCase(),
      value
    ])
  );
  const missing: string[] = [];

  /** The raw text of a field, or `undefined` (recorded as missing). */
  const text = (key: string) => {
    const value = fields.get(key.toLowerCase());

    if (value === undefined) {
      missing.push(key);
    }

    return value;
  };

  /** The space-separated numbers of a field; a field with fewer than `count` numbers is missing. */
  const numbers = (key: string, count: number) => {
    const values = (text(key) ?? '')
      .trim()
      .split(/\s+/)
      .slice(0, count)
      .map(Number);

    if (values.length < count || values.some((value) => Number.isNaN(value))) {
      missing.push(key);
    }

    return values;
  };

  return {
    /** Stock `dAtob` (`platformWin32/winStrings.cc:250`): `true`, or a number that is not 0. */
    flag: (key: string) => {
      const value = text(key) ?? '0';

      return (
        value.toLowerCase() === 'true' || (Number.parseFloat(value) || 0) !== 0
      );
    },
    missing,
    /** A number field. */
    number: (key: string) => numbers(key, 1)[0] ?? Number.NaN,
    /** A flag that may be absent (false, never missing). */
    optionalFlag: (key: string) => {
      const value = fields.get(key.toLowerCase()) ?? '0';

      return (
        value.toLowerCase() === 'true' || (Number.parseFloat(value) || 0) !== 0
      );
    },
    /** The numbers of a field that may be absent (`undefined`, never missing). */
    optionalNumbers: (key: string) =>
      fields.get(key.toLowerCase())?.trim().split(/\s+/).map(Number),
    /** A field that may be absent (`TypeFilename` fields default to the empty string): `''` when it is, never missing. */
    optionalPath: (key: string) =>
      (fields.get(key.toLowerCase()) ?? '').replace(/^~\//, ''),
    /** A `~/data/...` path as the pack names it: `data/...`. */
    path: (key: string) => (text(key) ?? '').replace(/^~\//, ''),
    /** The first three numbers of a colour field (its alpha is not read). */
    rgb: (key: string) => numbers(key, 3) as unknown as Rgb,
    /** A text field as written. */
    text: (key: string) => text(key) ?? '',
    /** A three-number field. */
    vec3: (key: string) => numbers(key, 3) as unknown as Vec3,
    /** A four-number field. */
    vec4: (key: string) =>
      numbers(key, 4) as unknown as readonly [number, number, number, number]
  };
};

/** The reader's result, or the error naming the object and the fields it lacks. */
const finish = <T>(read: ReturnType<typeof reader>, what: string, value: T) =>
  read.missing.length === 0
    ? value
    : new MapEnvironmentError(
        `${what}: missing or unreadable ${read.missing.join(', ')}`
      );

/**
 * The fog volumes of a `Sky`, as `Sky::onAdd` counts them (`bin:0x60be60`, stock `sky.cc:126`): from `fogVolume1` until
 * a volume whose visible distance is -1 or 0, at most three, so a zero-thickness volume (`300 150 150`) counts. A volume
 * whose `fogStormN` is set starts at percentage 0 (`sky.cc:132`; no script calls `stormFog`). The `fogVolumeColorN`
 * fields are not read: nothing the original draws reads a volume's colour (`world-fog-volumes.ts`,
 * `FOG_VOLUME_COLOUR_USED`).
 */
const readFogVolumes = (
  read: ReturnType<typeof reader>
): MapEnvironmentError | readonly SkyFogVolume[] => {
  // Volume 1 is required; volumes 2 and 3 default to the engine's "none" (-1) when absent.
  read.text('fogVolume1');
  const fields = [1, 2, 3].map((number) =>
    read.optionalNumbers(`fogVolume${String(number)}`)
  );
  const count = countFogVolumes(fields.map((values) => values?.[0] ?? -1));
  const volumes: SkyFogVolume[] = [];

  for (let index = 0; index < count; index += 1) {
    const [visibleDistance, minHeight, maxHeight] = fields[index] ?? [];

    if (
      visibleDistance === undefined ||
      minHeight === undefined ||
      maxHeight === undefined ||
      [visibleDistance, minHeight, maxHeight].some(Number.isNaN)
    ) {
      return new MapEnvironmentError(
        `Sky: fogVolume${String(index + 1)} needs three numbers`
      );
    }

    volumes.push({
      maxHeight,
      minHeight,
      percentage: read.optionalFlag(`fogStorm${String(index + 1)}`) ? 0 : 1,
      visibleDistance
    });
  }

  return volumes;
};

/** The `Sky` (`new Sky(Sky)`, every mission's `Sky` object): its fog volumes are read as the engine does. */
export const readSky = (object: MissionObjectData) => {
  const read = reader(object);
  const fogVolumes = readFogVolumes(read);

  if (fogVolumes instanceof Error) {
    return fogVolumes;
  }

  // The cloud layers' fields (T-231), each optional as in the engine, whose constructor sets the defaults: height 0, speed
  // `0.0001 * (1 + i)` (`sky.cc:79-80`) and wind (1, 0, 0) (`sky.cc:58`).
  const cloudHeightPer: readonly number[] = [0, 1, 2].map(
    (index) =>
      read.optionalNumbers(`cloudHeightPer["${String(index)}"]`)?.[0] ?? 0
  );
  const cloudSpeed: readonly number[] = [1, 2, 3].map(
    (number) =>
      read.optionalNumbers(`cloudSpeed${String(number)}`)?.[0] ??
      0.0001 * number
  );
  const [windX = 1, windY = 0] = read.optionalNumbers('windVelocity') ?? [];

  return finish(read, 'Sky', {
    cloudHeightPer,
    cloudSpeed,
    fogColor: read.rgb('fogColor'),
    fogDistance: read.number('fogDistance'),
    fogVolumes,
    materialList: read.path('materialList'),
    noRenderBans: read.flag('noRenderBans'),
    renderBottomTexture: read.flag('renderBottomTexture'),
    useSkyTextures: read.flag('useSkyTextures'),
    visibleDistance: read.number('visibleDistance'),
    visibleDistanceMod: VISIBLE_DISTANCE_MOD,
    /** `windVelocity` xy: `Sky::initSkyData` (`bin:0x6108a0`) normalises it into the clouds' scroll direction. */
    wind: [windX, windY] as const
  });
};

/** The `Sun` (`new Sun()`, world_1.mis:49, iceland.mis:49): the engine reads azimuth and elevation, not `direction`. */
const readSun = (object: MissionObjectData) => {
  const read = reader(object);
  const azimuth = read.number('azimuth');
  const elevation = read.number('elevation');

  return finish(read, 'Sun', {
    ambient: read.rgb('ambient'),
    azimuth,
    color: read.rgb('color'),
    direction: sunDirectionFromAngles(azimuth, elevation),
    elevation
  });
};

/** One `WaterBlock` (world_1.mis:865 `River`, iceland.mis:473 `ocean`): the stock fields (`waterBlock.cc:706-762`). */
const readWater = (object: MissionObjectData) => {
  const read = reader(object);

  return finish(read, 'WaterBlock', {
    depthGradient: read.number('DepthGradient'),
    distortGridScale: read.number('DistortGridScale'),
    distortMagnitude: read.number('DistortMag'),
    distortTime: read.number('DistortTime'),
    envMapIntensity: read.number('envMapIntensity'),
    /** `envMapOverTexture` (`waterBlock.cc:719`), `''` when the block names none (a null handle, `water-liquid.ts`). */
    envMapOverTexture: read.optionalPath('envMapOverTexture'),
    /** `envMapUnderTexture`: the environment map while the eye is submerged; `''` when none. */
    envMapUnderTexture: read.optionalPath('envMapUnderTexture'),
    flowAngle: read.number('FlowAngle'),
    flowRate: read.number('FlowRate'),
    /** `liquidType` (`waterBlock.cc:724`), the enum's name as the mission writes it. */
    liquidType: read.text('liquidType'),
    maxAlpha: read.number('MaxAlpha'),
    minAlpha: read.number('MinAlpha'),
    /** The object's name (`River`, `Magma_2`), for the mesh. */
    name: object.name ?? '',
    position: read.vec3('position'),
    removeWetEdges: read.flag('removeWetEdges'),
    scale: read.vec3('scale'),
    shoreDepth: read.number('ShoreDepth'),
    shoreTexture: read.path('ShoreTexture'),
    specularColor: read.vec4('specularColor'),
    /** `specularMaskTex` (`waterBlock.cc:720`), `''` when the block names none (world_1, iceland: a null handle). */
    specularMaskTexture: read.optionalPath('specularMaskTex'),
    specularPower: read.number('specularPower'),
    /** `surfaceOpacity` (`waterBlock.cc:731`): the alpha of the two surface passes when `UseDepthMask` is 0. */
    surfaceOpacity: read.number('surfaceOpacity'),
    surfaceParallax: read.number('SurfaceParallax'),
    surfaceTexture: read.path('surfaceTexture'),
    tessellationShore: read.number('TessShore'),
    tessellationSurface: read.number('TessSurface'),
    useDepthMap: read.flag('UseDepthMask'),
    waveMagnitude: read.number('waveMagnitude')
  });
};

/** One animated channel of an `fxSunLight`; the colour channel's range is `MinColour`/`MaxColour`, so its own is 0..1. */
const flareChannel = (
  read: ReturnType<typeof reader>,
  name: string,
  keys: string,
  range = true
): FlareChannelInput => ({
  animate: read.flag(`Anim${name}`),
  cycleSeconds: read.number(`${name}Time`),
  interpolate: read.flag(`Lerp${name}`),
  keys: read.text(keys),
  max: range ? read.number(`Max${name}`) : 1,
  min: range ? read.number(`Min${name}`) : 0
});

/** The `fxSunLight` (world_1.mis:808, iceland.mis:416): the flare's bitmap and the Rust rule's inputs. */
const readFlare = (object: MissionObjectData) => {
  const read = reader(object);
  const input = {
    azimuth: flareChannel(read, 'Azimuth', 'AzimuthKeys'),
    blueKeys: read.text('BlueKeys'),
    brightness: flareChannel(read, 'Brightness', 'BrightnessKeys'),
    brightnessStatic: read.number('Brightness'),
    colour: flareChannel(read, 'Colour', 'RedKeys', false),
    colourStatic: read.rgb('Colour'),
    elevation: flareChannel(read, 'Elevation', 'ElevationKeys'),
    fadeTime: read.number('FadeTime'),
    flareSize: read.number('FlareSize'),
    greenKeys: read.text('GreenKeys'),
    linkFlareSize: read.flag('LinkFlareSize'),
    lockToRealSun: read.flag('LockToRealSun'),
    maxColour: read.rgb('MaxColour'),
    minColour: read.rgb('MinColour'),
    rotation: flareChannel(read, 'Rotation', 'RotationKeys'),
    singleColourKeys: read.flag('SingleColourKeys'),
    size: flareChannel(read, 'Size', 'SizeKeys'),
    sunAzimuth: read.number('SunAzimuth'),
    sunElevation: read.number('SunElevation')
  } satisfies FlareInput;

  return finish(read, 'fxSunLight', {
    // `LocalFlareBitmap` (`~/data/lighting/corona`); the port draws the local flare only, as for world_1.
    bitmap: read.path('LocalFlareBitmap').replace(/^data\//, ''),
    blendMode: read.number('BlendMode'),
    enabled: read.flag('Enable'),
    flareThirdPerson: read.flag('FlareTP'),
    input
  });
};

/**
 * The `fxFoliageReplicator` (world_1.mis:316; iceland has none, `iceland.mis:374` is an empty `SimGroup(Foliage)`). Each
 * field of `WORLD_1_FOLIAGE` is the mission field of the same name (Torque field names ignore case), typed as there.
 */
const readFoliage = (object: MissionObjectData) => {
  const read = reader(object);
  const entries = Object.entries(WORLD_1_FOLIAGE).map(([key, sample]) => {
    if (typeof sample === 'boolean') return [key, read.flag(key)];
    if (typeof sample === 'number') return [key, read.number(key)];
    if (typeof sample === 'string') return [key, read.path(key)];

    return [key, sample.length === 3 ? read.vec3(key) : read.vec4(key)];
  });

  return finish(
    read,
    'fxFoliageReplicator',
    Object.fromEntries(entries) as FoliageReplicator
  );
};

/**
 * The mission's `Movie` with its `MoviePivot` and `Actor` (`script:base/data/missions/world_1.mis:1055-1073`,
 * `script:base/data/missions/iceland.mis:659-676`). The `Actor`'s own `position` and `rotation` are not read:
 * `Actor::advanceTime` overwrites them with pivot times key at the first tick (`bin:0x473b6c`, `scene-objects.md`).
 */
const readMovie = (object: MissionObjectData) => {
  const pivotObject = object.children.find(
    (child) => child.class === 'MoviePivot'
  );
  const actors = object.children.filter((child) => child.class === 'Actor');
  const [actorObject] = actors;

  if (pivotObject === undefined || actorObject === undefined) {
    return new MapEnvironmentError(
      `Movie ${object.name ?? ''}: no MoviePivot or no Actor`
    );
  }
  if (actors.length !== 1) {
    return new MapEnvironmentError(
      `Movie ${object.name ?? ''}: ${String(actors.length)} actors; the port plays one`
    );
  }

  const read = reader(object);
  const pivot = reader(pivotObject);
  const actor = reader(actorObject);
  const value = {
    actor: {
      /** `cyclic`: the path loops (`Actor::advanceTime`, `bin:0x473d8e`). */
      cyclic: actor.flag('cyclic'),
      /** `dataBlock`: an `ActorData` whose `shapeFile` is the shape drawn (`script:base/server/fxdata.cs:68`). */
      dataBlock: actor.text('dataBlock'),
      /** `id`: the `.mv` record whose slot equals it plays (`Movie::addActor`, `bin:0x499d74`). */
      id: actor.number('id'),
      /** `length`: ticks of 32 ms in one loop. */
      lengthTicks: actor.number('length'),
      name: actorObject.name ?? ''
    },
    /** `autoPlay`: `processMissionObjects` calls `Movie::play` (`script:base/server/fxdata.cs:2529`). */
    autoPlay: read.flag('autoPlay'),
    fileName: read.text('fileName'),
    name: object.name ?? '',
    pivot: {
      position: pivot.vec3('position'),
      /** Axis and angle in degrees. */
      rotation: pivot.vec4('rotation'),
      scale: pivot.vec3('scale')
    }
  };

  const missing = [
    ...read.missing,
    ...pivot.missing.map((key) => `MoviePivot.${key}`),
    ...actor.missing.map((key) => `Actor.${key}`)
  ];

  return missing.length === 0
    ? value
    : new MapEnvironmentError(
        `Movie ${value.name}: missing or unreadable ${missing.join(', ')}`
      );
};

/** One mission `StaticShape` (`world_1.mis:1098`, `:1129`; `iceland.mis:702`, `:733`): datablock and transform. */
const readStaticShape = (
  object: MissionObjectData,
  datablocks: readonly MissionObjectData[]
) => {
  const read = reader(object);

  const dataBlock = read.text('dataBlock');
  const shape = datablocks.find(
    (block) => block.class === 'StaticShapeData' && block.name === dataBlock
  )?.fields.shapeFile;

  return finish(read, 'StaticShape', {
    dataBlock,
    position: read.vec3('position'),
    /** Axis and angle in degrees. */
    rotation: read.vec4('rotation'),
    scale: read.vec3('scale'),
    ...(typeof shape === 'string' ? { shape } : {})
  });
};

/** The record at `key` of an object, or `undefined`. */
const recordAt = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;

/** Whether a value has the shape of a content `MissionObject`. */
const isMissionObject = (value: unknown): value is MissionObjectData =>
  typeof value === 'object' &&
  value !== null &&
  typeof recordAt(value, 'class') === 'string' &&
  typeof recordAt(value, 'fields') === 'object' &&
  Array.isArray(recordAt(value, 'children'));

/**
 * The terrain placement of `maps.<map>` (the sim reads the same block, `TerrainWorld::from_content`) and the
 * `TerrainBlock.detailTexture` of `environments.<map>.terrainDetailTexture` (T-224: the importer copies the field as
 * the mission writes it, `~/data/terrains/detail1`, and leaves it out when the mission sets none, `swamp.mis`). An
 * absent field is an absent detail texture and no detail pass: stock `TerrainBlock` starts the name `NULL`
 * (`terrain/terrData.cc:62`) and binds a handle only for a non-empty name (`:854`); `HYPOTHESIS` that Botzin's
 * patched engine keeps that (T-235).
 */
const readTerrain = (map: unknown, environment: unknown, mapId: string) => {
  const detail = recordAt(environment, 'terrainDetailTexture');
  const terrain = recordAt(map, 'terrain');
  const terrainFile = recordAt(map, 'terrainFile');
  if (
    terrain === undefined &&
    terrainFile === undefined &&
    detail === undefined
  )
    return undefined;

  const position = recordAt(terrain, 'position');
  const squareSize = recordAt(terrain, 'squareSize');
  const emptySquares = recordAt(terrain, 'emptySquares');

  if (
    typeof terrainFile !== 'string' ||
    !/^\w+\.ter$/.test(terrainFile) ||
    !Array.isArray(position) ||
    typeof position[0] !== 'number' ||
    typeof position[1] !== 'number' ||
    typeof squareSize !== 'number' ||
    !Array.isArray(emptySquares) ||
    !emptySquares.every((run) => typeof run === 'number')
  ) {
    return new MapEnvironmentError(
      `maps.${mapId} has no usable terrain placement`
    );
  }

  if (
    detail !== undefined &&
    (typeof detail !== 'string' || !detail.startsWith('~/'))
  ) {
    return new MapEnvironmentError(
      `environments.${mapId} has an unusable terrainDetailTexture`
    );
  }

  return {
    /** The pack path of the detail texture (`data/terrains/detail1`); `undefined` when the mission sets none. */
    detailTexture: detail?.slice(2),
    emptySquares: emptySquares as readonly number[],
    position: [position[0], position[1]] as const,
    squareSize,
    /** `TerrainBlock.terrainFile`, the `.ter` the dev server serves under its stem. */
    terrainFile
  };
};

/**
 * A field's text, matched without case, or `undefined` when the object does not write it (the engine then keeps the
 * value its constructor set).
 */
const fieldText = (object: MissionObjectData | undefined, key: string) => {
  const lower = key.toLowerCase();

  return Object.entries(object?.fields ?? {}).find(
    ([name]) => name.toLowerCase() === lower
  )?.[1];
};

/** A number field, or the stock default when it is absent or unreadable. */
const numberOr = (
  object: MissionObjectData | undefined,
  key: string,
  fallback: number
) => {
  const value = Number.parseFloat(fieldText(object, key) ?? '');

  return Number.isFinite(value) ? value : fallback;
};

/** A bool field read as stock `dAtob` (`true`, or a number that is not 0), or the stock default when it is absent. */
const flagOr = (
  object: MissionObjectData | undefined,
  key: string,
  fallback: boolean
) => {
  const value = fieldText(object, key);

  return value === undefined
    ? fallback
    : value.toLowerCase() === 'true' || (Number.parseFloat(value) || 0) !== 0;
};

/**
 * One `Precipitation` and its `PrecipitationData` (T-196), in the engine's units: speeds are per 32 ms tick, sizes in
 * world units. Absent fields keep the stock constructor's values (`precipitation.cc:31-43` for the datablock,
 * `:115-139` for the object); the field tables are stock in Botzin's binary (`bin:0x50c350`, 14 `addField` calls with
 * the stock names, types and order). `windEffect` is the sky's `windEffectPrecipitation` (`Sky + 0xeeb`, registered at
 * `bin:0x60b4d9`), which `Precipitation::getWindVelocity` (`bin:0x50c8f0`) tests before it returns the sky's wind
 * negated.
 */
const readPrecipitation = (
  object: MissionObjectData,
  datablock: MissionObjectData | undefined,
  sky: MissionObjectData
) => {
  const dropTexture = (fieldText(datablock, 'dropTexture') ?? '').replace(
    /^~\//,
    ''
  );

  return {
    boxHeight: numberOr(object, 'boxHeight', 100),
    boxWidth: numberOr(object, 'boxWidth', 200),
    doCollision: flagOr(object, 'doCollision', true),
    dropSize: numberOr(datablock, 'dropSize', 0.5),
    /** `dropTexture` as the pack names it (`~/data/environment/rain` is `data/environment/rain`). */
    dropTexture,
    maxMass: numberOr(object, 'maxMass', 0.85),
    maxSpeed: numberOr(object, 'maxSpeed', 2),
    maxTurbulence: numberOr(object, 'maxTurbulence', 0.1),
    minMass: numberOr(object, 'minMass', 0.75),
    minSpeed: numberOr(object, 'minSpeed', 1.5),
    name: object.name ?? 'unnamed',
    numDrops: Math.trunc(numberOr(object, 'numDrops', 5000)),
    rotateWithCamVel: flagOr(object, 'rotateWithCamVel', true),
    snow: snowAtlases.includes(dropTexture),
    turbulenceSpeed: numberOr(object, 'turbulenceSpeed', 0.2),
    useTrueBillboards: flagOr(datablock, 'useTrueBillboards', true),
    useTurbulence: flagOr(object, 'useTurbulence', false),
    windEffect: flagOr(sky, 'windEffectPrecipitation', false)
  };
};

/**
 * One `Lightning` and the `LightningData` it names (T-203). Absent fields keep the stock constructor's values
 * (`bin:0x501260`, `lightning.cc:297-305`); the field tables are stock in Botzin's binary (`bin:0x501150`: the names,
 * types and offsets). `thunderSounds` lists the datablock's `thunderSounds[i]` profile names in index order
 * (`LightningData::preload` counts the non-empty ones, `lightning.cc:249`). Rotation is not read: the engine uses the
 * position and the scale alone (`processEvent`, `bin:0x505480`).
 */
const readLightning = (
  object: MissionObjectData,
  datablock: MissionObjectData | undefined
) => {
  const read = reader(object);
  /** A three-number field that may be absent: its numbers, or `fallback`. */
  const vector = (key: string, fallback: Vec3) => {
    const values = read.optionalNumbers(key);

    return values !== undefined &&
      values.length >= 3 &&
      values.every((value) => Number.isFinite(value))
      ? ([values[0] ?? 0, values[1] ?? 0, values[2] ?? 0] as const)
      : fallback;
  };
  /** A four-number colour field that may be absent: its numbers, or `fallback`. */
  const colour = (
    key: string,
    fallback: readonly [number, number, number, number]
  ) => {
    const values = read.optionalNumbers(key);

    return values !== undefined &&
      values.length >= 4 &&
      values.every((value) => Number.isFinite(value))
      ? ([
          values[0] ?? 0,
          values[1] ?? 0,
          values[2] ?? 0,
          values[3] ?? 0
        ] as const)
      : fallback;
  };
  const sounds = Object.entries(datablock?.fields ?? {})
    .map(([key, value]) => ({
      index: /^thunderSounds\["?(\d+)"?\]$/i.exec(key)?.[1],
      value
    }))
    .filter((entry) => entry.index !== undefined && entry.value !== '')
    .sort((a, b) => Number(a.index) - Number(b.index))
    .map((entry) => entry.value);

  return {
    boltStartRadius: numberOr(object, 'boltStartRadius', 20),
    chanceToHitTarget: numberOr(object, 'chanceToHitTarget', 0.5),
    color: colour('color', [1, 1, 1, 1]),
    fadeColor: colour('fadeColor', [0.1, 0.1, 1, 1]),
    name: object.name ?? 'unnamed',
    position: vector('position', [0, 0, 0]),
    scale: vector('scale', [512, 512, 300]),
    strikeRadius: numberOr(object, 'strikeRadius', 20),
    strikesPerMinute: Math.max(
      0,
      Math.trunc(numberOr(object, 'strikesPerMinute', 12))
    ),
    /** `strikeTextures[0]` as the pack names it (`data/environment/lightning.dml`), `''` when none. */
    strikeTexture: (fieldText(datablock, 'strikeTextures["0"]') ?? '').replace(
      /^~\//,
      ''
    ),
    strikeWidth: numberOr(object, 'strikeWidth', 2.5),
    thunderSounds: sounds,
    useFog: flagOr(object, 'useFog', true)
  };
};

/** Every `WaterBlock` among the objects, in file order, or the error naming the first one that cannot be read. */
const readWaterBlocks = (list: readonly MissionObjectData[]) => {
  const waters = list
    .filter((object) => object.class === 'WaterBlock')
    .map((object) => readWater(object));
  const bad = waters.find((water) => water instanceof Error);

  if (bad !== undefined) return bad;

  return waters.filter(
    (water): water is Exclude<typeof water, Error> => !(water instanceof Error)
  );
};

/**
 * The `WaterBlock`s of a map alone, for what needs only the water (the sky may be one `readSky` refuses, T-204).
 * `readMapEnvironment` returns the same blocks as `waters`.
 */
export const readMapWaters = (content: unknown, mapId: string) => {
  const objects = recordAt(
    recordAt(recordAt(content, 'environments'), mapId),
    'objects'
  );

  return Array.isArray(objects)
    ? readWaterBlocks(objects.filter(isMissionObject))
    : new MapEnvironmentError(`the content has no environment named ${mapId}`);
};

/**
 * Reads a map's environment from the content pack, or the error that names what is missing. The movie and the static
 * shapes are read for the scene objects (T-194); the precipitation for `precipitation.ts` (T-196).
 */
export const readMapEnvironment = (content: unknown, mapId: string) => {
  const map = recordAt(recordAt(content, 'maps'), mapId);
  const environment = recordAt(recordAt(content, 'environments'), mapId);
  const objects = recordAt(environment, 'objects');
  const datablocks = recordAt(environment, 'datablocks');

  if (map === undefined || !Array.isArray(objects)) {
    return new MapEnvironmentError(
      `the content has no map or environment named ${mapId}`
    );
  }

  const list = objects.filter(isMissionObject);
  /** The first object of a class, if any. */
  const first = (className: string) =>
    list.find((object) => object.class === className);
  const skyObject = first('Sky');
  const sunObject = first('Sun');

  if (skyObject === undefined || sunObject === undefined) {
    return new MapEnvironmentError(
      `environments.${mapId} lacks a Sky or a Sun`
    );
  }

  const flareObject = first('fxSunLight');
  const foliageObject = first('fxFoliageReplicator');
  const sky = readSky(skyObject);
  if (sky instanceof Error) return sky;
  const sun = readSun(sunObject);
  if (sun instanceof Error) return sun;
  // Every `WaterBlock` is read (a map has none, one or several: T-224) and drawn (T-226); `water` is the first.
  const readWaters = readWaterBlocks(list);
  if (readWaters instanceof Error) return readWaters;
  const flare = flareObject === undefined ? undefined : readFlare(flareObject);
  if (flare instanceof Error) return flare;
  const foliage =
    foliageObject === undefined ? undefined : readFoliage(foliageObject);
  if (foliage instanceof Error) return foliage;
  const terrain = readTerrain(map, environment, mapId);
  if (terrain instanceof Error) return terrain;
  if (terrain === undefined && readWaters.length > 0)
    return new MapEnvironmentError(`maps.${mapId} has water without terrain`);

  // Every `Movie` is read (`world_3` has two whales, T-236); `movie` is the first, as before.
  const movies = list
    .filter((object) => object.class === 'Movie')
    .map((object) => readMovie(object));
  const badMovie = movies.find((candidate) => candidate instanceof Error);
  if (badMovie !== undefined) return badMovie;
  const readMovies = movies.filter(
    (candidate): candidate is Exclude<typeof candidate, Error> =>
      !(candidate instanceof Error)
  );
  const [movie] = readMovies;
  const definitions = Array.isArray(datablocks)
    ? datablocks.filter(isMissionObject)
    : [];
  const staticShapes = list
    .filter((object) => object.class === 'StaticShape')
    .map((object) => readStaticShape(object, definitions));
  const badShape = staticShapes.find((shape) => shape instanceof Error);
  if (badShape !== undefined) return badShape;

  return {
    flare,
    foliage,
    /**
     * The mission's `Lightning` objects with the `LightningData` they name (`LightningStorm` on swamp and deadcolony,
     * `swamp.mis:1430`, `script:base/server/environment.cs:41`) and the rule `lightning.ts` draws (T-203); none on a map
     * without one.
     */
    lightning: list
      .filter((object) => object.class === 'Lightning')
      .map((object) => {
        const datablock = definitions.find(
          (block) => block.name === object.fields.dataBlock
        );

        return readLightning(object, datablock);
      }),
    mapId,
    /** The mission's `Movie` (the blimp), read for the scene objects (T-194, `match-scene-objects.ts`). */
    movie,
    /** Every `Movie` of the mission in file order (`movie` is the first): `world_3` plays two whales (T-236). */
    movies: readMovies,
    /**
     * The mission's `Precipitation` objects with the `PrecipitationData` they name (`HeavyRain` on iceland,
     * `iceland.mis:640`, `script:base/server/environment.cs:1`) and the rule `precipitation.ts` draws (T-196).
     */
    precipitation: list
      .filter((object) => object.class === 'Precipitation')
      .map((object) => {
        const datablock = definitions.find(
          (block) => block.name === object.fields.dataBlock
        );

        return {
          datablock,
          object,
          rule: readPrecipitation(object, datablock, skyObject)
        };
      }),
    sky,
    /** The mission's `StaticShape`s (both maps: two `outdoorflash`), Torque transforms (T-194). */
    staticShapes: staticShapes.filter(
      (shape): shape is Exclude<typeof shape, Error> =>
        !(shape instanceof Error)
    ),
    sun,
    terrain,
    /** The first `WaterBlock`, or `undefined` on a map with none (`deadcolony`, `world_2`). */
    water: readWaters[0],
    /** Every `WaterBlock` in file order. */
    waters: readWaters
  };
};

/** The `fxSunLight` part. */
export type FlareDesc = NonNullable<MapEnvironment['flare']>;
/** One `Lightning` with its datablock's thunder profiles (T-203). */
export type LightningDesc = ReturnType<typeof readLightning>;
/** A map's environment: the success value of {@link readMapEnvironment}. */
export type MapEnvironment = Exclude<
  ReturnType<typeof readMapEnvironment>,
  Error
>;
/** The placement and materials of a mission's terrain block. */
export type MapTerrain = NonNullable<MapEnvironment['terrain']>;
/** The `Movie` part, with its `MoviePivot` and `Actor`. */
export type MovieDesc = NonNullable<MapEnvironment['movie']>;
/** One `Precipitation` with its datablock's fields and the sky's wind flag (T-196). */
export type PrecipitationDesc = ReturnType<typeof readPrecipitation>;
/** The `Sky` part, which the fog, the sky box and the nameplates read. */
export type SkyDesc = MapEnvironment['sky'];
/** One `StaticShape`. */
export type StaticShapeDesc = MapEnvironment['staticShapes'][number];
/** The `Sun` part, which the lighting, the water's specular and the flare read. */
export type SunDesc = MapEnvironment['sun'];
/** The `WaterBlock` part. */
export type WaterDesc = NonNullable<MapEnvironment['water']>;

/** The `.ter` route of a map's terrain (`/__dev/world_1.ter`; the dev server allows the maps it knows). */
export const terrainRoute = (environment: Pick<MapEnvironment, 'terrain'>) =>
  environment.terrain === undefined
    ? undefined
    : `/${environment.terrain.terrainFile}`;

/** The converted sky manifest in the same pack directory as the material list. */
export const skyPackPath = (sky: Pick<SkyDesc, 'materialList'>) =>
  sky.materialList.replace(/\.dml$/i, '.json');

/** The asset-pack manifest of the sky's material list: `data/skies/sky_day.dml` is served as `sky_day.json`. */
export const skyManifestRoute = (sky: Pick<SkyDesc, 'materialList'>) =>
  `/environment/${(sky.materialList.split('/').pop() ?? '').replace(/\.dml$/i, '')}.json`;

/**
 * The pack path of a terrain material from the `.ter` header (`base/data/terrains/stone`, `base/data/textures/snow`):
 * the directory comes from the header, so iceland's `textures/` materials resolve where the pack wrote them (T-192).
 */
export const terrainMaterialPath = (material: string) =>
  `${material.replace(/^(?:base|~)\//, '')}.webp`;

/** The `/__dev/` URL of a pack texture: `data/terrains/*` under `/textures/` as before, other pack dirs by their path. */
export const packTextureUrl = (selected: string) =>
  selected.startsWith('data/terrains/')
    ? gameFileUrl(`textures/${selected.split('/').pop() ?? selected}`)
    : gameFileUrl(selected);
