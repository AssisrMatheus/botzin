import solid from '@astrojs/solid-js';
import { classicDirectoryDev } from '@botzin/classic-directory/dev';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync
} from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { loadEnv } from 'vite';

import { classicSignalingDev } from './classic-signaling.mjs';
import { paraglideOptions } from './i18n.mjs';
import { createDevShapeManifest } from './src/engine/assets/dev-shape-manifest.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** This app's folder: Astro's project root, where its `.env` files live. */
const APP = fileURLToPath(new URL('./', import.meta.url));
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

/**
 * Serves the demo scene's and the match's inputs from `work/` and the built packages, in the dev server only. Original and
 * converted game files are never committed or deployed (INV-ORIGINALS-002), so `apply: 'serve'` keeps this
 * plugin out of `astro build`, and every route is an allow-list entry rather than a path join.
 * @returns {import('vite').Plugin} the plugin
 */
const devAssets = () => ({
  apply: 'serve',
  /**
   * Registers the allow-listed `/__dev/*` routes.
   * @param {import('vite').ViteDevServer} server the dev server
   */
  configureServer(server) {
    server.middlewares.use('/__dev', (request, response, next) => {
      const { pathname } = new URL(request.url ?? '/', 'http://localhost');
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
      const files = {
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
      const file =
        files[pathname] ??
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
        (playerImage === undefined
          ? undefined
          : `${PLAYER_DIR}/${playerImage}`) ??
        (guiFont === undefined ? undefined : `${GUI_FONT_DIR}/${guiFont}`) ??
        (printFont === undefined
          ? undefined
          : `${PRINT_FONT_DIR}/${printFont}`) ??
        (hudImage === undefined ? undefined : `${HUD_IMAGE_DIR}/${hudImage}`) ??
        (menuImage === null
          ? undefined
          : `${ROOT}work/converted/client/ui/menu-art/${menuImage[1]}/${menuImage[2]}`) ??
        (missionImage === undefined
          ? undefined
          : findIgnoringCase(
              `${ROOT}work/converted/client/ui/menu-missions`,
              `${missionImage}.png`
            )) ??
        (scenario === undefined
          ? undefined
          : `${SCENARIO_DIR}/${scenario}.json`) ??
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

      // T-392: the dev server's assets index (`<assets base>/dev/index.json`, versions.md "Local now, CDN later"): the
      // asset groups found on disk, each at a route of that group; no group on disk leaves it empty, which the boot
      // check refuses like a released index without bundles.
      if (pathname === '/assets/dev/index.json') {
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

        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ assets: 'dev', bundles }));

        return;
      }

      if (pathname === '/assets/dev/shapes.json') {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(devShapeManifest()));
        return;
      }

      if (pathname === '/manifest.json') {
        response.setHeader('content-type', 'application/json');
        response.end(
          JSON.stringify({
            environment: Object.values(ENVIRONMENT).every((path) =>
              existsSync(path)
            ),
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
          })
        );

        return;
      }

      if (file === undefined || !existsSync(file)) {
        next();

        return;
      }

      createReadStream(file).pipe(response);
    });
  },
  name: 'botzin-dev-assets'
});

/**
 * Serves and emits three's Basis transcoder and its Apache-2.0 licence.
 * @returns {import('vite').Plugin} the transcoder plugin
 */
const basisAssets = () => {
  const root = fileURLToPath(
    new URL('./node_modules/three/examples/jsm/libs/basis/', import.meta.url)
  );
  const files = {
    'basis_transcoder.js': `${root}basis_transcoder.js`,
    'basis_transcoder.wasm': `${root}basis_transcoder.wasm`,
    'LICENSE.txt': `${ROOT}apps/game/licenses/BASIS-LICENSE.txt`
  };
  return {
    /**
     * Serves transcoder files in development.
     * @param {import('vite').ViteDevServer} server the dev server
     */
    configureServer(server) {
      server.middlewares.use('/basis', (request, response, next) => {
        const name = (request.url ?? '').split('?')[0]?.replace(/^\//, '');
        const file =
          name === undefined || !Object.hasOwn(files, name)
            ? undefined
            : files[name];
        if (file === undefined) {
          next();
          return;
        }
        response.setHeader(
          'content-type',
          name.endsWith('.wasm') ? 'application/wasm' : 'text/plain'
        );
        createReadStream(file).pipe(response);
      });
    },
    /** Emits the installed transcoder and licence into production output. */
    generateBundle() {
      for (const [name, path] of Object.entries(files)) {
        this.emitFile({
          fileName: `basis/${name}`,
          source: readFileSync(path),
          type: 'asset'
        });
      }
    },
    name: 'botzin-basis-assets'
  };
};

/**
 * The Astro command this config is evaluated for (`dev`, `build`, `preview`, …), from the command line.
 * @returns {string | undefined} the command
 */
const astroCommand = () =>
  process.argv.find((argument) =>
    ['build', 'check', 'dev', 'preview', 'sync'].includes(argument)
  );

/**
 * The `--mode` an Astro command line names, in either form (`--mode <m>` or `--mode=<m>`), or undefined for none. A
 * build with only one form read would load another mode's `.env` files, and so build at the root while its
 * `client.json` declares a version (T-366 Validation 5).
 * @param {readonly string[]} argv the command line
 * @returns {string | undefined} the mode
 */
// spec: docs/specs/release/versions.md#serving
const modeFromArguments = (argv) => {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';

    if (argument === '--mode') {
      return argv[index + 1];
    }

    if (argument.startsWith('--mode=')) {
      return argument.slice('--mode='.length);
    }
  }

  return undefined;
};

/**
 * The build's variables from the same sources and in the same order as `import.meta.env` (Vite's `loadEnv`: `.env`,
 * `.env.local`, `.env.<mode>`, `.env.<mode>.local`, then the process environment). Astro evaluates this config before
 * its env plugin copies those files into `process.env`, so reading `process.env` alone would miss a version set in
 * `.env.local` while `BUILD_RELEASE` saw it: the page would be built at the root while declaring a version (T-366
 * Validation 4).
 * @returns {Record<string, string>} the `PUBLIC_` variables
 */
const buildVariables = () => {
  const mode = modeFromArguments(process.argv);

  return loadEnv(mode ?? 'production', APP, 'PUBLIC_');
};

/**
 * A release build lives at `<client base>/<version>/` (versions.md, "Serving"), so its pages and assets are built
 * under that path; a build without a version (`dev`) stays at the root, and so does the dev server, which always
 * declares `dev` (`build-versions.ts` `buildValue`).
 * @returns {string} Astro's `base`
 */
// spec: docs/specs/release/versions.md#serving
const releaseBase = () => {
  if (astroCommand() === 'dev') {
    return '/';
  }

  const variables = buildVariables();
  const version = variables.PUBLIC_BOTZIN_CLIENT_VERSION;
  const clientBase = (variables.PUBLIC_BOTZIN_CLIENT_BASE || '/client').replace(
    /\/+$/u,
    ''
  );

  return version === undefined || version === ''
    ? '/'
    : `${clientBase}/${version}/`;
};

// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// ADR 0043
/**
 * Keeps the app's released assets out of a release build. `public/assets/` (git-ignored, filled by `asset-pack push`,
 * T-427) is what the dev server and a build without versions read as their assets base; a release build reads the
 * assets version it pins from its configured base (INV-RELEASE-002), and a client version carries no original image
 * (versions.md, "The three versions"), so the folder Astro copied into the output is removed.
 * @param {boolean} release whether this build declares a client version
 * @returns {import('astro').AstroIntegration} the integration
 */
const releaseWithoutPublicAssets = (release) => ({
  hooks: {
    /**
     * Removes `<outDir>/assets/` from a release build.
     * @param {{ dir: URL }} options Astro's build result
     */
    'astro:build:done': ({ dir }) => {
      if (release) {
        rmSync(new URL('assets/', dir), { force: true, recursive: true });
      }
    }
  },
  name: 'botzin-release-without-public-assets'
});

/**
 * Sets the messages' locale in the browser before the shell's island hydrates: Astro imports `_page-locale.ts` ahead of
 * every island's component, so the page's `<html lang>` is the locale of the first message the shell renders.
 * @returns {import('astro').AstroIntegration} the integration
 */
// spec: docs/specs/game/i18n.md#the-page-locale-in-the-browser
// ADR 0041: the `before-hydration` script of ADR 0033 Decision 3, back with the island.
const pageLocale = () => ({
  hooks: {
    /**
     * Injects the page-locale module as a `before-hydration` script.
     * @param {{ injectScript: (stage: string, content: string) => void }} options Astro's setup options
     */
    'astro:config:setup': ({ injectScript }) => {
      injectScript('before-hydration', "import '/src/pages/_page-locale.ts';");
    }
  },
  name: 'botzin-page-locale'
});

export default defineConfig({
  base: releaseBase(),
  // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
  // T-427, ADR 0043: the bundler's own files go to `_astro/` (Astro's default, stated so it never moves), never
  // `assets/`, where the released assets copied from `public/assets/` land; Storybook does the same with `_storybook/`.
  build: { assets: '_astro' },
  // spec: docs/specs/game/i18n.md#routes
  // Every page but `/` has a locale prefix (`/en/`, `/br/`); `/` is our own page (`src/pages/index.astro`), which picks
  // the visitor's language in the browser, so Astro's own redirect of `/` to the default locale stays off.
  i18n: {
    defaultLocale: 'en',
    locales: ['en', { codes: ['pt-BR'], path: 'br' }],
    routing: { prefixDefaultLocale: true, redirectToDefaultLocale: false }
  },
  // spec: docs/specs/game/shell.md#solid
  // Solid 2 through Astro's own integration (ADR 0041): `@astrojs/solid-js` 8 compiles with `@solidjs/vite-plugin` 3 in
  // `ssr` mode, so the shell is an island the page renders on the server and the browser hydrates.
  integrations: [
    solid(),
    pageLocale(),
    releaseWithoutPublicAssets(releaseBase() !== '/')
  ],
  vite: {
    // Supply the local directory only to the dev server. A static release requires an explicit endpoint.
    define:
      astroCommand() === 'dev'
        ? {
            'import.meta.env.PUBLIC_BOTZIN_LOBBY_URL': JSON.stringify(
              loadEnv('development', APP, 'PUBLIC_').PUBLIC_BOTZIN_LOBBY_URL ||
                'ws://127.0.0.1:8788'
            )
          }
        : {},
    // spec: docs/specs/ui/components.md#the-apps-global-stylesheet
    // ui-sdk's install step: the app and `@ui-sdk/solid` share one copy of `@ui-sdk/core` in development.
    optimizeDeps: { exclude: ['@ui-sdk/core'] },
    // spec: docs/specs/game/i18n.md#compiling-the-messages
    plugins: [
      classicDirectoryDev(),
      classicSignalingDev(),
      devAssets(),
      basisAssets(),
      paraglideVitePlugin(paraglideOptions),
      // spec: docs/specs/ui/components.md#the-apps-global-stylesheet
      // Tailwind v4 through its Vite plugin builds `src/styles/global.css` and scans `@botzin/ui`'s source (T-410).
      tailwindcss()
    ],
    // T-392: a released sim is served by `tooling/release serve` (no CORS headers), so the dev server answers `/sim/...`
    // from it on the page's own origin: `?sim=<version>` then loads it as a CDN would serve it.
    server: {
      proxy: {
        '^/sim/': {
          changeOrigin: true,
          target: process.env.BOTZIN_SIM_CDN || 'http://127.0.0.1:8765'
        }
      }
    }
  }
});
