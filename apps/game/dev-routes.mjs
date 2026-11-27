// The files the dev server serves under `/__dev/` (`astro.config.mjs`), as one allow-list both the dev server and the
// static release stager (`stage-release.mjs`) read, so a staged release holds exactly the bytes the dev server answers
// for the same route. Every route is an allow-list entry rather than a path join; segments are `\\w` only, so no route
// leaves the directories below. Original and converted files stay out of git (INV-ORIGINALS-005).
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
import { existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

import { createDevShapeManifest } from './src/engine/assets/dev-shape-manifest.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TERRAIN_WASM = `${ROOT}packages/terrain/dist/botzin_terrain.wasm`;
// The map a match without `?map=` plays (`DEFAULT_MAP_ID`): the manifest's `match` and `terrain` checks look for its `.ter`.
const MISSION = `${ROOT}work/assets/data/missions/world_1.ter`;
// T-224: every mission's `.ter` is served by its stem, whatever the stem (the `MissionList` entries; a file the install
// does not hold is a 404), not from a list of maps.
const MISSION_DIR = `${ROOT}work/assets/data/missions`;
const MAP_PREVIEW_URL = /^\/mission-preview\/(\w+)\.png$/;
const TERRAIN_FILE_URL = /^\/(\w+)\.ter$/;
// spec: docs/specs/game/shell.md#simulation-loop
const SIM_DOCUMENT_URL =
  /^\/sim\/dev\/(\w+)\/(content\.json|terrain\.ter|shapes\.blob)$/;
const SIM_WASM = `${ROOT}packages/sim/dist/botzin_sim.wasm`;
const CONTENT = `${ROOT}packages/game-schema/fixtures/content.mvp.json`;
const BOT_MODEL = `${ROOT}work/converted/data/shapes/player/bot01/player.ktx2.glb`;
const WIND_ARROW_MODEL = `${ROOT}work/converted/data/shapes/markers/windarrow.glb`;
const KTX_MANIFEST = `${ROOT}work/converted/ktx2-manifest.json`;
const STATIC_MODELS = `${ROOT}work/converted/data/shapes/scene`;
const STATIC_SHAPES = `${ROOT}work/assets/data/shapes/scene`;
const SHAPES = `${ROOT}work/assets/data/shapes`;
const CONVERTED_SHAPES = `${ROOT}work/converted/data/shapes`;
// T-224: a static's collision `.dts` is `/shapes/<path>.dts` and its scene shape `/<path>.ktx2.glb`, where `<path>` is the
// mission's `shapeName` below `~/data/shapes/` without a leading `scene/` (`woodbridge`, `Rubble/ChunkOBars/chunkobars`):
// found under `scene/` first, then under `data/shapes/`. Segments are `\w` only, so no route leaves those directories.
const STATIC_SHAPE_URL = /^\/shapes\/(\w+(?:\/\w+)*)\.dts$/;
// T-145: `itempack_g2` is the shape of the field items (`BoobyTrap`, `DoubleDamage`, `HealthPack`).
// T-110: the dirigible actor and the `outdoorflash` static shape are scene objects beside the statics.
const STATIC_URL = /^\/(\w+(?:\/\w+)*)\.ktx2\.glb$/;
// T-264: an `InteriorInstance`'s files: `/interiors/<path>.dif` is the install's original (the shell's shape blob, for the
// simulation's collision, T-228) and `/interiors/<path>.glb` the converted model (`asset-pack`, `dif-to-gltf`), both below
// `data/interiors/`. `<path>` is the content's `interior` key without its extension (`buildings/platform/platform`).
const INTERIOR_SOURCES = `${ROOT}work/assets/data/interiors`;
const INTERIOR_MODELS = `${ROOT}work/converted/data/interiors`;
const INTERIOR_URL = /^\/interiors\/(\w+(?:\/\w+)*)\.(glb|dif)$/;
/**
 * Finds a file below `root` by a relative path whose case may differ from the disk's: the content writes a replicator's shape
 * as the mission does (`Rocks/Rock1/rock1.dts`) and the install's folder is `rocks`, which the original's file system ignores.
 * Segments are `\w` only (the routes' patterns), so no path leaves `root`.
 * @param {string} root the directory
 * @param {string} relative the `/`-separated path below it
 * @returns {string | undefined} the path as the disk spells it, when it exists
 */
const findIgnoringCase = (root, relative) => {
  let current = root;

  for (const segment of relative.split('/')) {
    if (!existsSync(current)) {
      return undefined;
    }

    const lower = segment.toLowerCase();
    const found = readdirSync(current).find(
      (name) => name.toLowerCase() === lower
    );

    if (found === undefined) {
      return undefined;
    }

    current = `${current}/${found}`;
  }

  return current;
};
/**
 * The first of `roots` that holds `relative`, ignoring case.
 * @param {string[]} roots the directories, in order
 * @param {string} relative the `/`-separated path below one of them
 * @returns {string | undefined} the path, when one root holds it
 */
const findInRoots = (roots, relative) =>
  roots
    .map((root) => findIgnoringCase(root, relative))
    .find((path) => path !== undefined);
// T-110: the Rust movie module and the decoded `dirigible2.mv` (`asset-headers movie`).
const MOVIE_WASM = `${ROOT}packages/movie/dist/botzin_movie.wasm`;
const MOVIE_JSON = `${ROOT}work/converted/data/movies/dirigible2.json`;
// T-194: each map's movie (`Movie.fileName`, `dirigible2.mv`), decoded the same way; any decoded movie is served by its name.
const MOVIE_DIR = `${ROOT}work/converted/data/movies`;
const MOVIE_JSON_URL = /^\/movies\/(\w+)\.json$/;
// T-115: the Arial 14 GUI font converted by `gft-convert` (`work/converted/client/ui/cache`).
// T-141: the HUD's fonts too (`playGui.gui` profiles: Ozone 14/24/38, Pixel Ex New 10/19, 04B_03 8).
// T-163: `FFF Galaxy Bold` 12 is `GuiBotzin04TextProfile`'s font (`MountedName`).
const GUI_FONT_URL =
  /^\/gui-font\/((?:Arial_14|Arial_16|Tahoma_14|Ozone_(?:14|24|38)|Pixel_Ex_New_(?:10|19)|04B_03_8|FFF_Galaxy_Bold_12|Impact_28)(?:\.\d)?\.(?:json|png))$/;
// T-141: the HUD's original images (`work/converted/client/ui/hud`, copied from the install; local only).
// T-176: `lagIcon` and the weapons' `_ch` crosshair bitmaps; `Arial_16` (chat log) and `Tahoma_14` (broadcast line) fonts.
// T-161: `hudfill` and `playerlistHudBorderArray` are the player list's.
// T-413: the match HUD's DOM elements draw no bitmaps (owner, T-403): `top`, `bottom`, `powerbar`, `equilibrioprogress`,
// `hudfill`, `playerlistHudBorderArray` and the weapons' `_n`/`_d` slot pictures left the route with the components that
// loaded them; the canvas radar and compass, the lag icon and the crosshairs keep theirs.
const HUD_IMAGE_URL =
  /^\/hud\/((?:radar_base|compass|reticle|reticleSpot|lagIcon)\.png|weapons\/[a-z0-9]+_ch\.png)$/;
// T-168 and T-343: the centre print and combat number FNF fonts and their RGBA sheets, from the install copy.
const PRINT_FONT_URL =
  /^\/gui-font\/((?:(?:Impact_Bold_Italic_80|Pixel_EX(?:_Green)?_20)\.fnf|(?:Impact_Bold_Italic_8000[0-8]|Pixel_EX(?:_Green)?_20000)\.png))$/;
const PRINT_FONT_DIR = `${ROOT}work/assets/client/ui/cache`;
const TRAJECTORY_IMAGES = ['reticle.png', 'reticleSpot.png'];
const HUD_IMAGE_DIR = `${ROOT}work/converted/client/ui/hud`;
const GUI_FONT_DIR = `${ROOT}work/converted/client/ui/cache`;
const WEAPON_MODELS = `${ROOT}work/converted/data/shapes/weapons`;
// T-150: SingleCannon's `projectile` and `debris` shapes sit beside its `weapon` shape; SubFlakCannon adds `subprojectile`.
const WEAPON_URL =
  /^\/weapons\/(\w+)\/(weapon|projectile|subprojectile|debris|wall)\.ktx2\.glb$/;
// T-150, T-183: the particle textures of the effects, `shockwave.dts` and the booby trap's `sphere.dts` (no KTX2 copy exists) (`work/converted/data/shapes/particles`).
const PARTICLE_DIR = `${ROOT}work/converted/data/shapes/particles`;
// T-224: any file of that directory by name (the datablocks of every map name their own particle textures).
const PARTICLE_URL = /^\/particles\/(\w+(?:\.ktx2)?\.(?:glb|webp))$/;
// Weapon particle and debris paths preserve the directory named by the datablock.
const WEAPON_FX_PNG =
  /^\/weapon-fx\/((?:fx\/exp_particles|shapes\/particles)\/\w+\.png)$/;
const WEAPON_FX_SHAPE =
  /^\/weapon-fx\/((?:shapes\/weapons\/\w+\/debris|fx\/exp_debris\/invisible)\.glb)$/;
// T-185: the bots' footprint decals (player.cs:541-555).
const PLAYER_DIR = `${ROOT}work/converted/data/shapes/player`;
const PLAYER_MODEL_URL =
  /^\/player\/(bot(?:\d{2}|g2_\d{2}))\/player\.ktx2\.glb$/u;
const PLAYER_PREVIEW_URL =
  /^\/player\/(bot(?:\d{2}|g2_\d{2}))\/player_view\.ktx2\.glb$/u;
const PLAYER_URL = /^\/player\/(footprint(?:_g2_0[12])?\.webp)$/;
const SOUNDS = [
  `${ROOT}work/converted/data/sound`,
  `${ROOT}work/assets/data/sound`,
  `${ROOT}originals/game/base/data/sound`
];
// T-224: any folder of `data/sound` (a mission's `AudioProfile`s name `environment/`, `bgm/`, `levels/` and others).
const SOUND_URL = /^\/sound\/(\w+(?:\/\w+)*\.(?:ogg|wav))$/;
const ENVIRONMENT = {
  // T-110: the sun flare's `corona` and the dirigible smoke's `smoke2`.
  '/environment/corona.webp': `${ROOT}work/converted/data/lighting/corona.webp`,
  // T-097: world_1's `fxFoliageReplicator` texture.
  '/environment/foliage3.webp': `${ROOT}work/converted/data/textures/foliage3.webp`,
  '/environment/sky_01.webp': `${ROOT}work/converted/data/skies/sky_01.webp`,
  '/environment/sky_02.webp': `${ROOT}work/converted/data/skies/sky_02.webp`,
  '/environment/sky_03.webp': `${ROOT}work/converted/data/skies/sky_03.webp`,
  '/environment/sky_04.webp': `${ROOT}work/converted/data/skies/sky_04.webp`,
  '/environment/sky_05.webp': `${ROOT}work/converted/data/skies/sky_05.webp`,
  '/environment/sky_day.json': `${ROOT}work/converted/data/skies/sky_day.json`,
  '/environment/smoke2.webp': `${ROOT}work/converted/data/shapes/particles/smoke2.webp`,
  '/environment/water2.webp': `${ROOT}work/converted/data/textures/water2.webp`
};
// T-224: the sky manifests (`<sky>.json`, the converted `.dml`), their faces and the textures an environment object names
// (`/environment/<name>.(json|webp|ktx2)`, the file's base name as the manifest and the mission write it) are found by name
// in the directories the pack puts them in, so a new mission's sky, rain or lightning needs no entry here. A sky's faces may
// sit in a folder of `data/skies/` (`deadcolony/`), so those are searched too.
const ENVIRONMENT_DIRS = [
  `${ROOT}work/converted/data/skies`,
  `${ROOT}work/converted/data/lighting`,
  `${ROOT}work/converted/data/textures`,
  `${ROOT}work/converted/data/shapes/particles`,
  `${ROOT}work/converted/data/environment`
];
const ENVIRONMENT_URL = /^\/environment\/(\w+\.(?:json|webp|ktx2))$/;
/**
 * Finds an environment file by name in the pack.
 * @param {string} name the file name, `sky_iceland.json`
 * @returns {string | undefined} the path, when the pack holds the file
 */
const findEnvironmentFile = (name) =>
  ENVIRONMENT_DIRS.flatMap((dir) =>
    existsSync(dir)
      ? [
          dir,
          ...readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => `${dir}/${entry.name}`)
        ]
      : []
  )
    .map((dir) => `${dir}/${name}`)
    .find((path) => existsSync(path));
/**
 * The maps whose baked terrain light the pack holds (`<map>_light.webp`, `asset-pack lighting`).
 * @returns {string[]} the map stems
 */
const lightmapStems = () =>
  existsSync(TEXTURES)
    ? readdirSync(TEXTURES).flatMap((name) => {
        const stem = /^(\w+)_light\.webp$/.exec(name)?.[1];

        return stem === undefined ? [] : [stem];
      })
    : [];
// T-193: terrain materials the `.ter` header names under `base/data/textures/` (iceland's `snow`, `snow_rock`,
// `icecrack`), which the pack writes to `data/textures/` (T-192).
const DATA_TEXTURES = `${ROOT}work/converted/data/textures`;
const DATA_TEXTURE_URL = /^\/data\/textures\/(\w+)\.(ktx2|webp)$/;
// T-164: named match scenarios, `apps/game/scenarios/<name>.json` (`?scenario=<name>`, dev server only).
const SCENARIO_DIR = `${ROOT}apps/game/scenarios`;
const SCENARIO_URL = /^\/scenarios\/([\w-]+)\.json$/;
const TEXTURES = `${ROOT}work/converted/data/terrains`;
const TEXTURE_URL = /^\/textures\/(\w+)\.(ktx2|webp|png|bin)$/;
// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
const devShapeManifest = createDevShapeManifest({
  bot: BOT_MODEL,
  converted: CONVERTED_SHAPES,
  particles: PARTICLE_DIR,
  scene: STATIC_MODELS,
  weapons: WEAPON_MODELS,
  windArrow: WIND_ARROW_MODEL
});

/** The routes served from one fixed file each. */
const FILES = {
  '/bot01.ktx2.glb': BOT_MODEL,
  '/content.json': CONTENT,
  '/ktx2-manifest.json': KTX_MANIFEST,
  '/menu-art/br/lobby/icons.png': `${ROOT}work/converted/client/ui/menu-art/br/lobby/icons.png`,
  '/menu-art/en/lobby/icons.png': `${ROOT}work/converted/client/ui/menu-art/en/lobby/icons.png`,
  '/menu-layout.json': `${ROOT}work/converted/client/ui/menu-layout.json`,
  '/menu-text-br.json': `${ROOT}work/converted/client/ui/menu-text-br.json`,
  '/menu-text-en.json': `${ROOT}work/converted/client/ui/menu-text-en.json`,
  '/movie.wasm': MOVIE_WASM,
  '/sim.wasm': SIM_WASM,
  '/terrain.wasm': TERRAIN_WASM,
  // T-157: the wind arrow's shape (`dts-to-gltf convert work/assets/data/shapes/markers/windarrow.dts`).
  '/windarrow.glb': WIND_ARROW_MODEL,
  ...ENVIRONMENT,
  ...Object.fromEntries(
    Object.entries(ENVIRONMENT)
      .filter(([key]) => key.endsWith('.webp'))
      .map(([key, path]) => [
        key.replace('.webp', '.ktx2'),
        path.replace('.webp', '.ktx2')
      ])
  )
};

/**
 * The file the dev server serves for a `/__dev` route, or undefined for a route outside the allow-list. The file may be
 * missing on disk; the caller checks.
 * @param {string} pathname the route below `/__dev`, with its leading slash (`/bot01.ktx2.glb`)
 * @returns {string | undefined} the file's path
 */
export const resolveDevRoute = (pathname) => {
  const texture = TEXTURE_URL.exec(pathname);
  const dataTexture = DATA_TEXTURE_URL.exec(pathname);
  const preview = MAP_PREVIEW_URL.exec(pathname)?.[1];
  const terrainFile = TERRAIN_FILE_URL.exec(pathname)?.[1];
  const simDocument = SIM_DOCUMENT_URL.exec(pathname);
  const staticModel = STATIC_URL.exec(pathname)?.[1];
  const staticShape = STATIC_SHAPE_URL.exec(pathname)?.[1];
  const interior = INTERIOR_URL.exec(pathname);
  const environmentName = ENVIRONMENT_URL.exec(pathname)?.[1];
  const weapon = WEAPON_URL.exec(pathname);
  const particle = PARTICLE_URL.exec(pathname)?.[1];
  const effectTexture = WEAPON_FX_PNG.exec(pathname)?.[1];
  const effectShape = WEAPON_FX_SHAPE.exec(pathname)?.[1];
  const playerModel = PLAYER_MODEL_URL.exec(pathname)?.[1];
  const playerPreview = PLAYER_PREVIEW_URL.exec(pathname)?.[1];
  const playerImage = PLAYER_URL.exec(pathname)?.[1];
  const guiFont = GUI_FONT_URL.exec(pathname)?.[1];
  const printFont = PRINT_FONT_URL.exec(pathname)?.[1];
  const hudImage = HUD_IMAGE_URL.exec(pathname)?.[1];
  // The menu's private illustration inputs share the language overlay order of the original.
  const menuImage =
    /^\/menu-art\/(en|br)\/((?:\w+\/)*(?:bg_\w+|b(?:07|08|09|10)_[nhdi]|bot\w+|level_\d+|t[vb]01_n|ready|\d+(?:_big)?)\.png)$/u.exec(
      pathname
    );
  // T-495: original mission preview banners (`missionList.cs`: `base/data/missions/<stem>.png`).
  const missionImage = /^\/menu-missions\/(\w+(?:_sl)?)\.png$/u.exec(
    pathname
  )?.[1];
  const sound = SOUND_URL.exec(pathname);
  const scenario = SCENARIO_URL.exec(pathname)?.[1];
  const movie = MOVIE_JSON_URL.exec(pathname)?.[1];
  const file =
    FILES[pathname] ??
    (preview === undefined ? undefined : `${MISSION_DIR}/${preview}.png`) ??
    (simDocument === null
      ? undefined
      : `${ROOT}work/sim/dev/${simDocument[1]}/${simDocument[2]}`) ??
    (terrainFile === undefined
      ? undefined
      : `${MISSION_DIR}/${terrainFile}.ter`) ??
    (dataTexture === null
      ? undefined
      : `${DATA_TEXTURES}/${dataTexture[1]}.${dataTexture[2]}`) ??
    (weapon === null
      ? undefined
      : `${WEAPON_MODELS}/${weapon[1]}/${weapon[2]}.ktx2.glb`) ??
    (particle === undefined ? undefined : `${PARTICLE_DIR}/${particle}`) ??
    (effectTexture === undefined
      ? undefined
      : findInRoots(
          [`${ROOT}work/assets/data`, `${ROOT}originals/game/base/data`],
          effectTexture
        )) ??
    (effectShape === undefined
      ? undefined
      : `${ROOT}work/converted/data/${effectShape}`) ??
    (playerModel === undefined
      ? undefined
      : `${PLAYER_DIR}/${playerModel}/player.ktx2.glb`) ??
    (playerPreview === undefined
      ? undefined
      : `${PLAYER_DIR}/${playerPreview}/player_view.ktx2.glb`) ??
    (playerImage === undefined ? undefined : `${PLAYER_DIR}/${playerImage}`) ??
    (guiFont === undefined ? undefined : `${GUI_FONT_DIR}/${guiFont}`) ??
    (printFont === undefined ? undefined : `${PRINT_FONT_DIR}/${printFont}`) ??
    (hudImage === undefined
      ? undefined
      : TRAJECTORY_IMAGES.includes(hudImage) &&
          !existsSync(`${HUD_IMAGE_DIR}/${hudImage}`)
        ? `${ROOT}originals/game/base/client/ui/${hudImage}`
        : `${HUD_IMAGE_DIR}/${hudImage}`) ??
    (menuImage === null
      ? undefined
      : `${ROOT}work/converted/client/ui/menu-art/${menuImage[1]}/${menuImage[2]}`) ??
    (missionImage === undefined
      ? undefined
      : findIgnoringCase(
          `${ROOT}work/converted/client/ui/menu-missions`,
          `${missionImage}.png`
        )) ??
    (scenario === undefined ? undefined : `${SCENARIO_DIR}/${scenario}.json`) ??
    (movie === undefined ? undefined : `${MOVIE_DIR}/${movie}.json`) ??
    (sound === null
      ? undefined
      : SOUNDS.map((root) => `${root}/${sound[1]}`).find((path) =>
          existsSync(path)
        )) ??
    (environmentName === undefined
      ? undefined
      : findEnvironmentFile(environmentName)) ??
    (texture === null
      ? undefined
      : texture[2] === 'png'
        ? `${ROOT}work/assets/data/terrains/${texture[1]}.png`
        : `${TEXTURES}/${texture[1]}.${texture[2]}`) ??
    (staticModel === undefined
      ? undefined
      : findInRoots(
          [STATIC_MODELS, CONVERTED_SHAPES],
          `${staticModel}.ktx2.glb`
        )) ??
    (staticShape === undefined
      ? undefined
      : findInRoots([STATIC_SHAPES, SHAPES], `${staticShape}.dts`)) ??
    (interior === null
      ? undefined
      : findInRoots(
          [interior[2] === 'glb' ? INTERIOR_MODELS : INTERIOR_SOURCES],
          `${interior[1]}.${interior[2]}`
        ));

  return file;
};

/**
 * The dev server's working-tree assets index (`/__dev/assets/dev/index.json`, versions.md "Local now, CDN later"): the
 * asset groups found on disk, each at a route of that group; no group on disk leaves it empty, which the boot check
 * refuses like a released index without bundles.
 * @returns {{ assets: string, bundles: Record<string, string> }} the index
 */
export const devAssetsIndex = () => {
  const groups = {
    'dev/environment': ['/environment/sky_day.json', ENVIRONMENT],
    'dev/match': ['/sim.wasm', [SIM_WASM, CONTENT, BOT_MODEL]],
    'dev/terrain': ['/terrain.wasm', [TERRAIN_WASM, MISSION]]
  };
  const bundles = {};

  for (const [name, [route, needs]] of Object.entries(groups)) {
    const paths = Array.isArray(needs) ? needs : Object.values(needs);

    if (paths.every((path) => existsSync(path))) {
      bundles[name] = `/__dev${route}`;
    }
  }
  if (existsSync(CONVERTED_SHAPES))
    bundles['dev/shapes'] = '/__dev/assets/dev/shapes.json';

  return { assets: 'dev', bundles };
};

/**
 * The working tree's shape manifest (`/__dev/assets/dev/shapes.json`).
 * @returns {unknown} the manifest
 */
export const devShapes = () => devShapeManifest();

/**
 * Which groups of game files are on disk (`/__dev/manifest.json`, read by `engine/assets/dev-assets.ts`).
 * @returns {Record<string, unknown>} the groups
 */
export const devFeatureManifest = () => ({
  environment: Object.values(ENVIRONMENT).every((path) => existsSync(path)),
  // T-193: the maps whose baked terrain light the pack holds (`asset-pack lighting`: world_1 T-093, iceland T-195).
  lightmaps: lightmapStems(),
  match: [
    TERRAIN_WASM,
    MISSION,
    SIM_WASM,
    CONTENT,
    BOT_MODEL,
    KTX_MANIFEST,
    MOVIE_WASM,
    MOVIE_JSON,
    `${GUI_FONT_DIR}/Arial_14.json`,
    `${GUI_FONT_DIR}/Arial_14.png`
  ].every((path) => existsSync(path)),
  terrain: [TERRAIN_WASM, MISSION].every((path) => existsSync(path)),
  weapons: existsSync(WEAPON_MODELS)
});

/** The families only the dev server answers: a released page never runs the `dev` sim, and scenarios are dev-only (T-164). */
const DEV_ONLY = [/^\/sim\//u, /^\/sim\.wasm$/u, /^\/scenarios\//u];

/**
 * Every file below `dir`, as `/`-separated paths relative to it.
 * @param {string} dir the directory
 * @returns {string[]} the paths
 */
const walk = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(`${dir}/${entry.name}`).map((path) => `${entry.name}/${path}`)
          : entry.isFile()
            ? [entry.name]
            : []
      )
    : [];

/**
 * The candidate routes of every family: each file under a family's directories as the route that would name it. Only
 * the routes `resolveDevRoute` answers are kept, so the list never serves more than the dev server.
 * @returns {string[]} the candidates
 */
const candidateRoutes = () => [
  ...Object.keys(FILES),
  ...walk(MISSION_DIR).flatMap((name) =>
    name.endsWith('.png') ? [`/mission-preview/${name}`] : [`/${name}`]
  ),
  ...walk(DATA_TEXTURES).map((path) => `/data/textures/${path}`),
  ...walk(WEAPON_MODELS).map((path) => `/weapons/${path}`),
  ...walk(PARTICLE_DIR).map((path) => `/particles/${path}`),
  ...[`${ROOT}work/assets/data`, `${ROOT}originals/game/base/data`].flatMap(
    (root) =>
      ['fx/exp_particles', 'shapes/particles'].flatMap((sub) =>
        walk(`${root}/${sub}`).map((path) => `/weapon-fx/${sub}/${path}`)
      )
  ),
  ...['shapes/weapons', 'fx/exp_debris'].flatMap((sub) =>
    walk(`${ROOT}work/converted/data/${sub}`).map(
      (path) => `/weapon-fx/${sub}/${path}`
    )
  ),
  ...walk(PLAYER_DIR).map((path) => `/player/${path}`),
  ...[GUI_FONT_DIR, PRINT_FONT_DIR].flatMap((dir) =>
    walk(dir).map((path) => `/gui-font/${path}`)
  ),
  ...[...TRAJECTORY_IMAGES, ...walk(HUD_IMAGE_DIR)].map(
    (path) => `/hud/${path}`
  ),
  ...walk(`${ROOT}work/converted/client/ui/menu-art`).map(
    (path) => `/menu-art/${path}`
  ),
  ...walk(`${ROOT}work/converted/client/ui/menu-missions`).map(
    (path) => `/menu-missions/${path}`
  ),
  ...walk(MOVIE_DIR).map((path) => `/movies/${path}`),
  ...SOUNDS.flatMap((dir) => walk(dir).map((path) => `/sound/${path}`)),
  ...ENVIRONMENT_DIRS.flatMap((dir) =>
    walk(dir).map((path) => `/environment/${path.split('/').pop() ?? path}`)
  ),
  ...[TEXTURES, `${ROOT}work/assets/data/terrains`].flatMap((dir) =>
    walk(dir).map((path) => `/textures/${path}`)
  ),
  ...[STATIC_MODELS, CONVERTED_SHAPES].flatMap((dir) =>
    walk(dir).map((path) => `/${path}`)
  ),
  ...[STATIC_SHAPES, SHAPES].flatMap((dir) =>
    walk(dir).map((path) => `/shapes/${path}`)
  ),
  ...[INTERIOR_MODELS, INTERIOR_SOURCES].flatMap((dir) =>
    walk(dir).map((path) => `/interiors/${path}`)
  )
];

/**
 * Every route a released page may request below its game files root, with the file the dev server answers it with:
 * the candidates `resolveDevRoute` resolves to an existing file, without the dev-only families (`DEV_ONLY`). Sorted by
 * route, so the same tree gives the same list.
 * @returns {Map<string, string>} route to file
 */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const listReleaseRoutes = () => {
  const routes = new Map();

  for (const route of [...new Set(candidateRoutes())].toSorted()) {
    if (DEV_ONLY.some((pattern) => pattern.test(route))) continue;
    const file = resolveDevRoute(route);

    if (file !== undefined && existsSync(file) && statSync(file).isFile()) {
      routes.set(route, file);
    }
  }

  return routes;
};
