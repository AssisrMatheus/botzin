import react from '@astrojs/react';
import { defineConfig } from 'astro/config';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  statSync
} from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { loadEnv } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** This app's folder: Astro's project root, where its `.env` files live. */
const APP = fileURLToPath(new URL('./', import.meta.url));
const TERRAIN_WASM = `${ROOT}packages/terrain/dist/botzin_terrain.wasm`;
// The map a match without `?map=` plays (`DEFAULT_MAP_ID`): the manifest's `match` and `terrain` checks look for its `.ter`.
const MISSION = `${ROOT}work/assets/data/missions/world_1.ter`;
// T-224: every mission's `.ter` is served by its stem, whatever the stem (the `MissionList` entries; a file the install
// does not hold is a 404), not from a list of maps.
const MISSION_DIR = `${ROOT}work/assets/data/missions`;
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
  /^\/gui-font\/((?:Arial_14|Arial_16|Tahoma_14|Ozone_(?:14|24|38)|Pixel_Ex_New_(?:10|19)|04B_03_8|FFF_Galaxy_Bold_12)(?:\.\d)?\.(?:json|png))$/;
// T-141: the HUD's original images (`work/converted/client/ui/hud`, copied from the install; local only).
// T-176: `lagIcon` and the weapons' `_ch` crosshair bitmaps; `Arial_16` (chat log) and `Tahoma_14` (broadcast line) fonts.
// T-161: `hudfill` and `playerlistHudBorderArray` are the player list's.
const HUD_IMAGE_URL =
  /^\/hud\/((?:top|bottom|powerbar|equilibrioprogress|radar_base|compass|reticle|reticleSpot|hudfill|playerlistHudBorderArray|lagIcon)\.png|weapons\/[a-z0-9]+_(?:d|n|ch)\.png)$/;
// T-168: the centre and bottom print font, a `.fnf` and its nine RGBA sheets, served from the install copy.
const PRINT_FONT_URL =
  /^\/gui-font\/(Impact_Bold_Italic_80(?:00[0-8])?\.(?:fnf|png))$/;
const PRINT_FONT_DIR = `${ROOT}work/assets/client/ui/cache`;
const HUD_IMAGE_DIR = `${ROOT}work/converted/client/ui/hud`;
const GUI_FONT_DIR = `${ROOT}work/converted/client/ui/cache`;
const WEAPON_MODELS = `${ROOT}work/converted/data/shapes/weapons`;
// T-150: SingleCannon's `projectile` and `debris` shapes sit beside its `weapon` shape.
const WEAPON_URL = /^\/weapons\/(\w+)\/(weapon|projectile|debris)\.ktx2\.glb$/;
// T-150, T-183: the particle textures of the effects, `shockwave.dts` and the booby trap's `sphere.dts` (no KTX2 copy exists) (`work/converted/data/shapes/particles`).
const PARTICLE_DIR = `${ROOT}work/converted/data/shapes/particles`;
// T-224: any file of that directory by name (the datablocks of every map name their own particle textures).
const PARTICLE_URL = /^\/particles\/(\w+(?:\.ktx2)?\.(?:glb|webp))$/;
// T-185: the bots' footprint decals (`DecalData` `textureName`, `script:base/server/player.cs:541-555`).
const PLAYER_DIR = `${ROOT}work/converted/data/shapes/player`;
const PLAYER_URL = /^\/player\/(footprint(?:_g2_0[12])?\.webp)$/;
const SOUNDS = [
  `${ROOT}work/converted/data/sound`,
  `${ROOT}work/assets/data/sound`
];
// T-224: any folder of `data/sound` (a mission's `AudioProfile`s name `environment/`, `bgm/`, `levels/` and others).
const SOUND_URL = /^\/sound\/(\w+(?:\/\w+)*\.ogg)$/;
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
const devShapeHashes = new Map();

/**
 * Collects converted shapes and their public dev routes, with the same root precedence as the dev server.
 * @returns {object} the shape manifest
 */
// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
const devShapeManifest = () => {
  const routes = new Map();
  /**
   * Walks one shape directory.
   * @param {string} root the disk root
   * @param {string} prefix the public route prefix
   * @param {string} relative the directory under root
   */
  const walk = (root, prefix, relative = '') => {
    const dir = relative === '' ? root : `${root}/${relative}`;
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(root, prefix, path);
      else if (entry.isFile() && path.endsWith('.glb')) {
        const route = `/__dev/${prefix}${path}`;
        if (!routes.has(route)) routes.set(route, `${root}/${path}`);
      }
    }
  };
  walk(STATIC_MODELS, '');
  walk(CONVERTED_SHAPES, '');
  walk(WEAPON_MODELS, 'weapons/');
  walk(PARTICLE_DIR, 'particles/');
  if (existsSync(BOT_MODEL)) routes.set('/__dev/bot01.ktx2.glb', BOT_MODEL);
  if (existsSync(WIND_ARROW_MODEL))
    routes.set('/__dev/windarrow.glb', WIND_ARROW_MODEL);
  const files = {};
  for (const [route, path] of routes) {
    const stat = statSync(path);
    let record = devShapeHashes.get(path);
    if (
      record === undefined ||
      record.mtime !== stat.mtimeMs ||
      record.size !== stat.size
    ) {
      record = {
        mtime: stat.mtimeMs,
        sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        size: stat.size
      };
      devShapeHashes.set(path, record);
    }
    files[route] = { bytes: record.size, kind: 'gltf', sha256: record.sha256 };
  }
  return {
    bundle: 'dev/shapes',
    dependencies: [],
    files,
    roles: { shapes: Object.keys(files) }
  };
};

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
      const terrainFile = TERRAIN_FILE_URL.exec(pathname)?.[1];
      const simDocument = SIM_DOCUMENT_URL.exec(pathname);
      const staticModel = STATIC_URL.exec(pathname)?.[1];
      const staticShape = STATIC_SHAPE_URL.exec(pathname)?.[1];
      const interior = INTERIOR_URL.exec(pathname);
      const environmentName = ENVIRONMENT_URL.exec(pathname)?.[1];
      const weapon = WEAPON_URL.exec(pathname);
      const particle = PARTICLE_URL.exec(pathname)?.[1];
      const playerImage = PLAYER_URL.exec(pathname)?.[1];
      const guiFont = GUI_FONT_URL.exec(pathname)?.[1];
      const printFont = PRINT_FONT_URL.exec(pathname)?.[1];
      const hudImage = HUD_IMAGE_URL.exec(pathname)?.[1];
      const sound = SOUND_URL.exec(pathname);
      const scenario = SCENARIO_URL.exec(pathname)?.[1];
      const movie = MOVIE_JSON_URL.exec(pathname)?.[1];
      const files = {
        '/bot01.ktx2.glb': BOT_MODEL,
        '/content.json': CONTENT,
        '/ktx2-manifest.json': KTX_MANIFEST,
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
        (playerImage === undefined
          ? undefined
          : `${PLAYER_DIR}/${playerImage}`) ??
        (guiFont === undefined ? undefined : `${GUI_FONT_DIR}/${guiFont}`) ??
        (printFont === undefined
          ? undefined
          : `${PRINT_FONT_DIR}/${printFont}`) ??
        (hudImage === undefined ? undefined : `${HUD_IMAGE_DIR}/${hudImage}`) ??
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

export default defineConfig({
  base: releaseBase(),
  integrations: [react()],
  vite: {
    plugins: [devAssets(), basisAssets()],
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
