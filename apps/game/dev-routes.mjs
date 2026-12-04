// The files the dev server serves under `/__dev/` (`astro.config.mjs`), as one allow-list both the dev server and the
// static release stager (`stage-release.mjs`) read, so a staged release holds exactly the bytes the dev server answers
// for the same route. Every route is an allow-list entry rather than a path join; segments are `\\w` only, so no route
// leaves the directories below. The release stager copies its runtime inputs from these same routes.
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
import { Buffer } from 'node:buffer';
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync
} from 'node:fs';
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
// The pack's KTX2 choice of a weapon particle image (`asset-pack` writes `work/converted/data/<dir>/<name>.ktx2`).
const WEAPON_FX_KTX2 =
  /^\/weapon-fx\/((?:fx\/exp_particles|shapes\/particles)\/\w+\.ktx2)$/;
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

/** The reviewed-art texture tiers a pack may hold beside a classic file (`work/texture-contract.md`). */
export const TEXTURE_TIERS = /** @type {const} */ ([
  'low',
  'medium',
  'high',
  'ultra'
]);

/**
 * A tier route: the classic route's stem, the tier, then `.ktx2` (a texture) or `.ktx2.glb` (a shape). `classic` names
 * the original art's lossless KTX2 sibling (`work/texture-contract.md`, "Strict KTX2 runtime").
 */
const TIER_ROUTE = /^(\/.+?)\.(classic|low|medium|high|ultra)\.ktx2(\.glb)?$/u;

/** The extensions a classic texture or shape route may carry, in the order a tier route tries them. */
const CLASSIC_SHAPE = ['.ktx2.glb', '.glb'];
const CLASSIC_TEXTURE = ['.ktx2', '.webp', '.png'];
const CLASSIC_EXTENSION = /(?:\.ktx2\.glb|\.glb|\.ktx2|\.webp|\.png)$/u;

/** Read-only source trees whose converted counterpart lives under `work/converted/data/`. */
const SOURCE_DATA = [
  `${ROOT}work/assets/data/`,
  `${ROOT}originals/game/base/data/`
];

/**
 * Where the pack writes files derived from `file`: the same path, or the converted tree for a read-only source file.
 * @param {string} file a resolved file
 * @returns {string} the path the derived files sit beside
 */
const derivedBase = (file) => {
  const source = SOURCE_DATA.find((root) => file.startsWith(root));
  return source === undefined
    ? file
    : `${ROOT}work/converted/data/${file.slice(source.length)}`;
};

/**
 * The tier file of a classic file: same folder and stem (the converted tree for a source file), the tier before
 * `.ktx2` (`.ktx2.glb` for a shape).
 * @param {string} file the classic file
 * @param {string} tier the tier
 * @returns {string | undefined} the tier file, or undefined when `file` is not a texture or shape
 */
const tierFile = (file, tier) =>
  CLASSIC_EXTENSION.test(file)
    ? derivedBase(file).replace(
        CLASSIC_EXTENSION,
        `.${tier}.ktx2${file.endsWith('.glb') ? '.glb' : ''}`
      )
    : undefined;

/**
 * The pack's classic KTX2 file of an image or a non-KTX2 shape (`<stem>.ktx2`, `<stem>.ktx2.glb`), whether or not it
 * exists; undefined for a file that already is KTX2.
 * @param {string} file the classic file
 * @returns {string | undefined} the KTX2 sibling
 */
const ktx2File = (file) => {
  if (/\.(?:webp|png)$/u.test(file))
    return derivedBase(file).replace(/\.(?:webp|png)$/u, '.ktx2');
  if (file.endsWith('.glb') && !file.endsWith('.ktx2.glb'))
    return derivedBase(file).replace(/\.glb$/u, '.ktx2.glb');
  return undefined;
};

/**
 * The route the pack's classic KTX2 choice of a route is served at (`x.webp` -> `x.ktx2`, `x.glb` -> `x.ktx2.glb`).
 * @param {string} route an image or non-KTX2 shape route
 * @returns {string} the KTX2 route
 */
export const ktx2Route = (route) =>
  route.endsWith('.glb')
    ? route.replace(/\.glb$/u, '.ktx2.glb')
    : route.replace(/\.(?:webp|png)$/u, '.ktx2');

/**
 * The tier route of a classic route (`/environment/sky_01.webp` + `high` -> `/environment/sky_01.high.ktx2`).
 * @param {string} route the classic route
 * @param {string} tier the tier
 * @returns {string} the tier route
 */
export const tierRoute = (route, tier) =>
  route.replace(
    CLASSIC_EXTENSION,
    `.${tier}.ktx2${route.endsWith('.glb') ? '.glb' : ''}`
  );

const LIBRARY_TEXTURE =
  /^\/world-library\/((?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.ktx2(?:\.glb)?)$/u;
const REVIEWED_HUD_ROOT = `${ROOT}work/converted/reviewed-hud`;
const REVIEWED_HUD =
  /^\/reviewed-hud\/(impact_bold_italic_8000[0-8]\.png|weapons\.(?:png|json)|(?:compass|radar_base|reticlespot|reticle|pixel_ex(?:_green)?_20000)(?:\.low)?\.ktx2)$/u;
const MATERIAL_MAP_ROOT = `${ROOT}work/converted/material-maps`;
const MATERIAL_MAP_INDEX = `${MATERIAL_MAP_ROOT}.json`;
const MATERIAL_MAP_PATH =
  /^\/material-maps\/((?:[a-z0-9_-][a-z0-9_.-]*\/)*[a-z0-9_-][a-z0-9_.-]*\.ktx2)$/u;
const MODEL_IMAGE =
  /^(\/[\w/-]+(?:\.(?:classic|low|medium|high|ultra))?)\.img(\d+)\.ktx2$/u;
const CONVERTED_DATA = `${ROOT}work/converted/data`;

/**
 * The file the dev server serves for a `/__dev` route, or undefined for a route outside the allow-list. A tier route
 * (`<stem>.<tier>.ktx2[.glb]`, `work/texture-contract.md`) answers the tier file beside the file its classic route
 * resolves to. The file may be missing on disk; the caller checks.
 * @param {string} pathname the route below `/__dev`, with its leading slash (`/bot01.ktx2.glb`)
 * @returns {string | undefined} the file's path
 */
export const resolveDevRoute = (pathname) => {
  const hud = REVIEWED_HUD.exec(pathname)?.[1];
  if (hud !== undefined) return `${REVIEWED_HUD_ROOT}/${hud}`;
  if (pathname === '/material-maps.json') return MATERIAL_MAP_INDEX;
  const material = MATERIAL_MAP_PATH.exec(pathname)?.[1];
  if (material !== undefined) return `${MATERIAL_MAP_ROOT}/${material}`;
  const library = LIBRARY_TEXTURE.exec(pathname)?.[1];
  if (library !== undefined) return `${CONVERTED_DATA}/${library}`;
  const sidecar = MODEL_IMAGE.exec(pathname);
  if (sidecar !== null) {
    const model = resolveDevRoute(`${sidecar[1]}.ktx2.glb`);
    return model?.replace(/\.ktx2\.glb$/u, `.img${sidecar[2]}.ktx2`);
  }
  const tier = TIER_ROUTE.exec(pathname);
  if (tier === null) {
    const effectKtx2 = WEAPON_FX_KTX2.exec(pathname)?.[1];
    if (effectKtx2 !== undefined)
      return `${ROOT}work/converted/data/${effectKtx2}`;
    const classic = resolveClassicRoute(pathname);
    if (
      !pathname.endsWith('.ktx2') && !pathname.endsWith('.ktx2.glb')
        ? true
        : classic !== undefined && existsSync(classic)
    )
      return classic;
    // The pack's KTX2 choice beside an image's or a shape's file (`<stem>.ktx2` exists only where it was chosen).
    const glb = pathname.endsWith('.glb');
    const stem = pathname.slice(0, -(glb ? '.ktx2.glb' : '.ktx2').length);
    for (const extension of glb ? ['.glb'] : ['.webp', '.png']) {
      const file = resolveClassicRoute(`${stem}${extension}`);
      if (file !== undefined && existsSync(file)) return ktx2File(file);
    }
    return classic;
  }
  const [, stem, name, glb] = tier;
  for (const extension of glb === undefined ? CLASSIC_TEXTURE : CLASSIC_SHAPE) {
    const classic = resolveClassicRoute(`${stem}${extension}`);
    if (classic !== undefined && existsSync(classic))
      return tierFile(classic, name);
  }
  return undefined;
};

/**
 * The classic file of a route when it is a texture or shape file on disk.
 * @param {string} route the route
 * @returns {string | undefined} the file
 */
const classicFile = (route) => {
  if (TIER_ROUTE.test(route) || !CLASSIC_EXTENSION.test(route))
    return undefined;
  const file = resolveClassicRoute(route);
  return file !== undefined && existsSync(file) && statSync(file).isFile()
    ? file
    : undefined;
};

/**
 * The file the dev server serves for a `/__dev` route, or undefined for a route outside the allow-list. The file may be
 * missing on disk; the caller checks.
 * @param {string} pathname the route below `/__dev`, with its leading slash (`/bot01.ktx2.glb`)
 * @returns {string | undefined} the file's path
 */
const resolveClassicRoute = (pathname) => {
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
    /^\/menu-art\/(en|br)\/((?:avatar\/slot01_[nhd]|serverlist\/(?:bs01_[nhd]|lock_n)|(?:\w+\/)*(?:bg_\w+|b(?:07|08|09|10)_[nhdi]|bot\w+|level_\d+|t[vb]01_n|ready|\d+(?:_big)?))\.png)$/u.exec(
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
 * @param {{ materialMaps?: boolean }} options the material baker can list its input routes before rebuilding its outputs
 * @returns {Map<string, string>} route to file
 */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const listReleaseRoutes = ({ materialMaps = true } = {}) => {
  const routes = new Map();
  const index = textureVariantIndex();
  const tiers = [
    ...Object.entries(index.variants).flatMap(([route, names]) =>
      names.map((name) => tierRoute(route, name))
    ),
    ...index.ktx2.map(ktx2Route),
    ...index.classic.map((route) => tierRoute(route, 'classic'))
  ];

  for (const route of [
    ...new Set([...candidateRoutes(), ...tiers])
  ].toSorted()) {
    if (DEV_ONLY.some((pattern) => pattern.test(route))) continue;
    const file = resolveDevRoute(route);

    if (file !== undefined && existsSync(file) && statSync(file).isFile()) {
      routes.set(route, file);
    }
  }

  // Oversized GLBs list their Basis images as relative siblings. Each alias of
  // the model needs those sibling URLs, including aliases below a different directory.
  for (const [route, file] of [...routes]) {
    if (!file.endsWith('.ktx2.glb')) continue;
    for (const image of readGlbDocument(file)?.images ?? []) {
      if (image.uri === undefined) continue;
      const sibling = route.slice(0, route.lastIndexOf('/') + 1) + image.uri;
      if (!MODEL_IMAGE.test(sibling))
        throw new Error(`unsupported model image URI in ${file}: ${image.uri}`);
      const source = resolveDevRoute(sibling);
      if (source === undefined || !existsSync(source))
        throw new Error(`missing model image: ${sibling}`);
      routes.set(sibling, source);
    }
  }
  // Some reviewed inputs belong to maps or actors without a current route. Publish each
  // otherwise unaddressed KTX2 once, so it is available on demand without any startup fetch.
  const published = new Set(routes.values());
  for (const path of walk(CONVERTED_DATA).toSorted()) {
    const route = `/world-library/${path}`;
    if (!LIBRARY_TEXTURE.test(route)) continue;
    const file = `${CONVERTED_DATA}/${path}`;
    if (!published.has(file)) routes.set(route, file);
  }
  for (const file of walk(REVIEWED_HUD_ROOT)) {
    const route = `/reviewed-hud/${file}`;
    if (REVIEWED_HUD.test(route))
      routes.set(route, `${REVIEWED_HUD_ROOT}/${file}`);
  }
  if (materialMaps && existsSync(MATERIAL_MAP_INDEX)) {
    const index = JSON.parse(readFileSync(MATERIAL_MAP_INDEX, 'utf8'));
    routes.set('/material-maps.json', MATERIAL_MAP_INDEX);
    for (const channels of Object.values(index.sources)) {
      for (const tiers of Object.values(channels)) {
        for (const relative of Object.values(tiers)) {
          const route = `/${relative}`;
          if (routes.has(route)) continue;
          if (!MATERIAL_MAP_PATH.test(route))
            throw new Error(`invalid material map route: ${route}`);
          const file = resolveDevRoute(route);
          if (file === undefined || !existsSync(file))
            throw new Error(`missing material map: ${route}`);
          routes.set(route, file);
        }
      }
    }
  }
  return routes;
};

/** Route families the DOM or the 2D HUD draw as browser images; every other image or shape route is world imagery. */
const NON_WORLD = [
  /^\/hud\//u,
  /^\/gui-font\//u,
  /^\/menu-art\//u,
  /^\/menu-missions\//u,
  /^\/mission-preview\//u
];

/** World images a CPU reads back (`WorldTextures.loadData`): the terrain light and the interiors' lightmap atlases. */
const DATA_IMAGE = /^\/textures\/\w+_(?:light|interior\d+_lm)\.(?:webp|png)$/u;

/**
 * Whether a route names world imagery the renderer loads through its KTX2 loader (`engine/textures/world-textures.ts`).
 * @param {string} route the route
 * @returns {boolean} true for a classic world texture or shape route
 */
export const isWorldImageRoute = (route) =>
  CLASSIC_EXTENSION.test(route) &&
  !TIER_ROUTE.test(route) &&
  !NON_WORLD.some((pattern) => pattern.test(route));

/**
 * Reads a KTX2 file's header fields the runtime depends on.
 * @param {string} file the file
 * @returns {{ levelCount: number, supercompression: number, vkFormat: number } | undefined} the fields, or undefined
 *   when the file is not KTX2
 */
const ktx2Header = (file) => {
  const header = Buffer.alloc(48);
  const fd = openSync(file, 'r');
  try {
    if (readSync(fd, header, 0, 48, 0) < 48) return undefined;
  } finally {
    closeSync(fd);
  }
  if (header.toString('latin1', 1, 7) !== 'KTX 20') return undefined;
  return {
    levelCount: header.readUInt32LE(40),
    supercompression: header.readUInt32LE(44),
    vkFormat: header.readUInt32LE(12)
  };
};

/** `VK_FORMAT_R8G8B8A8_UNORM` and `_SRGB`: the raw formats `KTX2Loader` returns as 8-bit RGBA `DataTexture`s. */
const RAW_RGBA8 = new Set([37, 43]);

/**
 * Reads the binary glTF JSON chunk without loading the model's geometry.
 * @param {string} file the GLB on disk
 * @returns {{ images?: { uri?: string }[], textures?: { extensions?: Record<string, unknown> }[] } | undefined} its document
 */
const readGlbDocument = (file) => {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(20);
    if (readSync(fd, head, 0, 20, 0) < 20) return undefined;
    if (head.toString('latin1', 0, 4) !== 'glTF') return undefined;
    if (head.toString('latin1', 16, 20) !== 'JSON') return undefined;
    const json = Buffer.alloc(head.readUInt32LE(12));
    readSync(fd, json, 0, json.length, 20);
    return JSON.parse(json.toString('utf8'));
  } finally {
    closeSync(fd);
  }
};

/**
 * Why a file the runtime would load at Classic is not acceptable KTX2, or undefined when it is.
 * @param {string} file the file
 * @param {boolean} data whether a CPU reads its pixels back (raw RGBA8 required)
 * @returns {string | undefined} the reason
 */
const ktx2Problem = (file, data) => {
  if (file.endsWith('.glb')) {
    const document = readGlbDocument(file);
    if (document === undefined) return 'not a binary glTF';
    const images = (document.textures ?? []).flatMap((texture, index) =>
      texture.extensions?.KHR_texture_basisu === undefined ? [index] : []
    );
    return images.length === 0
      ? undefined
      : `textures ${images.join(', ')} lack KHR_texture_basisu`;
  }
  const header = ktx2Header(file);
  if (header === undefined) return 'not a KTX2 file';
  if (data && !RAW_RGBA8.has(header.vkFormat))
    return `data image must be raw R8G8B8A8 (vkFormat ${String(header.vkFormat)})`;
  if (data && header.supercompression !== 0 && header.supercompression !== 2)
    return `data image supercompression ${String(header.supercompression)} (none or zstd only)`;
  return undefined;
};

/**
 * The world routes whose Classic load (`resolveTextureUrl` at `classic`: the Classic sibling, else the pack's KTX2
 * choice, else the route) is not acceptable KTX2, with the reason. The release must not ship any (strict KTX2 runtime);
 * reviewed-art tiers of a shape are checked too.
 * @returns {{ file: string, reason: string, route: string }[]} the gaps, sorted by route
 */
export const worldKtx2Gaps = () => {
  /** @type {{ file: string, reason: string, route: string }[]} */
  const gaps = [];
  for (const route of [...new Set(candidateRoutes())].toSorted()) {
    if (DEV_ONLY.some((pattern) => pattern.test(route))) continue;
    if (!isWorldImageRoute(route)) continue;
    const file = classicFile(route);
    if (file === undefined) continue;
    const data = DATA_IMAGE.test(route);
    const sibling = tierFile(file, 'classic');
    const choice = ktx2File(file);
    const chosen =
      sibling !== undefined && existsSync(sibling)
        ? sibling
        : choice !== undefined && existsSync(choice)
          ? choice
          : file;
    const reason = /\.(?:webp|png)$/u.test(chosen)
      ? 'no KTX2 file (needs <stem>.classic.ktx2)'
      : ktx2Problem(chosen, data);
    if (reason !== undefined) gaps.push({ file: chosen, reason, route });
    if (data || !file.endsWith('.glb')) continue;
    for (const name of TEXTURE_TIERS) {
      const tier = tierFile(file, name);
      if (tier === undefined || !existsSync(tier)) continue;
      const problem = ktx2Problem(tier, false);
      if (problem !== undefined)
        gaps.push({
          file: tier,
          reason: problem,
          route: tierRoute(route, name)
        });
    }
  }
  return gaps;
};

/**
 * The texture index the renderer reads once instead of probing (`/__dev/texture-variants.json`,
 * `work/texture-contract.md`): the routes with the original art's lossless Classic KTX2 sibling beside their file
 * (`classic`, loaded as `<stem>.classic.ktx2[.glb]`), the image and non-KTX2 shape routes whose file has the pack's KTX2
 * choice beside it (`ktx2`, loaded as `<stem>.ktx2` or `<stem>.ktx2.glb`), and the reviewed-art tiers present beside
 * each classic texture or shape route (`variants`).
 * @returns {{ classic: string[], ktx2: string[], version: 1, variants: Record<string, string[]> }} the index, routes sorted
 */
export const textureVariantIndex = () => {
  /** @type {Record<string, string[]>} */
  const variants = {};
  /** @type {string[]} */
  const ktx2 = [];
  /** @type {string[]} */
  const classic = [];
  for (const route of [...new Set(candidateRoutes())].toSorted()) {
    if (DEV_ONLY.some((pattern) => pattern.test(route))) continue;
    const file = classicFile(route);
    if (file === undefined) continue;
    const sibling = tierFile(file, 'classic');
    if (sibling !== undefined && existsSync(sibling)) classic.push(route);
    const choice = ktx2File(file);
    if (choice !== undefined && existsSync(choice)) ktx2.push(route);
    const present = TEXTURE_TIERS.filter((name) => {
      const tier = tierFile(file, name);
      return tier !== undefined && existsSync(tier);
    });
    if (present.length > 0) variants[route] = present;
  }
  for (const name of walk(REVIEWED_HUD_ROOT)) {
    const route = `/reviewed-hud/${name}`;
    if (REVIEWED_HUD.test(route) && name.endsWith('.low.ktx2'))
      variants[route.replace('.low.ktx2', '.ktx2')] = ['low'];
  }
  return { classic, ktx2, variants, version: 1 };
};
