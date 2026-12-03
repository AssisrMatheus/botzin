// T-150 oracle, browser part: a shot of SingleCannon creates the projectile mesh and an explosion that ends, and the
// effects' pools return to their baseline, also after a match restart (the T-117 memory rule). Dev server only: the shapes
// and particle textures are served from `work/` (spec: docs/specs/release/versions.md#static-release-staging). The match runs on the manual clock with the scripted
// shot (`?clock=manual&script=fire`), stepped by `match.advance`, a frame drawn between steps so the meshes are placed.
//
//   1. the projectile is drawn while it flies: `projectile.dts` has two visual meshes (the sphere and the additive lens)
//      and the projectile light has radius 4 (`singlecannon.cs:106`)
//   2. the explosion is drawn: the shockwave shape, the three explosions of the datablock (the main one and its two
//      sub-explosions; the debris explosions add more), at least four debris (`6 - 2`), particles, and the explosion light,
//      whose radius runs from 6 to 3 over the explosion's 500 ms (the first sample is a frame in, so above 5)
//   3. the explosion ends: every pool (explosions, debris, particles, splashes, shakes) returns to zero (the script fires one
//      shot for the whole hot-seat match)
//   4. `Weapon::onUse` reports `weaponEquipped` once per bot (the first mount), not once per scripted tray press
//   5. after a restart every effects pool is empty, and after a second shot the renderer's geometry, texture, scene child
//      and entity counts and every effects pool equal what they were after the first (the counts straight after a restart
//      are lower: the field items have not been created yet)
//   6. the console and the page-error list are empty
import type { Browser } from './browser.ts';

/** One check's verdict. */
export type EffectsCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match?.effects !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
/** Simulated milliseconds between two drawn frames of the run. */
const STEP_MS = 96;
/** The most steps a run takes before it gives up (96 ms each: about 100 s of match time). */
const MAX_STEPS = 1000;

type Pools = {
  debris: number;
  explosions: number;
  particles: number;
  shakes: number;
  splashes: number;
};
type Run = {
  equipped: number[];
  explosionEvents: number;
  finished: boolean;
  maxDebris: number;
  maxDebrisMeshes: number;
  maxExplosionLight: number;
  maxExplosions: number;
  maxParticles: number;
  maxProjectileLight: number;
  maxProjectileMeshes: number;
  maxShockwaveMeshes: number;
  pools: Pools;
  projectileMaterials: {
    additive: boolean;
    depthWrite: boolean;
    mapped: boolean;
    name: string;
    transparent: boolean;
  }[];
  resources: Record<string, unknown>;
};

/** Polls a page expression until it is truthy. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Steps one chunk takes in the page; a chunk must end well inside the CDP evaluation timeout (a frame is slow here). */
const CHUNK = 25;

/** The page code that starts a run: its state lives on `window` so a run can span several evaluations. */
const START = `(() => {
  window.__fx = {
    equipped: [], explosionEvents: 0, finished: false, maxDebris: 0, maxDebrisMeshes: 0, maxExplosionLight: 0,
    maxExplosions: 0, maxParticles: 0, maxProjectileLight: 0, maxProjectileMeshes: 0, projectileMaterials: [], maxShockwaveMeshes: 0,
    quiet: 0, seen: [], step: 0
  };
  return true;
})()`;

/** The page code of one chunk: steps the match, a frame between steps, until the scripted shot has exploded and ended. */
const CHUNK_CODE = `(async () => {
  const m = window.botzin.match;
  const out = window.__fx;
  const seen = new Set(out.seen);
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  for (let n = 0; n < ${String(CHUNK)} && !out.finished && out.step < ${String(MAX_STEPS)}; n += 1) {
    out.step += 1;
    m.advance(${String(STEP_MS)});
    await frame();
    const s = m.snapshot();
    for (const e of s.events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      if (e.event.kind === 'explosion') out.explosionEvents += 1;
      if (e.event.kind === 'weaponEquipped') out.equipped.push(e.event.botId);
    }
    const d = m.effects();
    out.maxDebris = Math.max(out.maxDebris, d.debris);
    out.maxDebrisMeshes = Math.max(out.maxDebrisMeshes, d.debrisMeshes);
    out.maxExplosionLight = Math.max(out.maxExplosionLight, d.explosionLightRadius);
    out.maxExplosions = Math.max(out.maxExplosions, d.explosions);
    out.maxParticles = Math.max(out.maxParticles, d.particles);
    out.maxProjectileLight = Math.max(out.maxProjectileLight, d.projectileLightRadius);
    out.maxProjectileMeshes = Math.max(out.maxProjectileMeshes, d.projectileMeshes);
    if (d.projectileMaterials.length >= 2 && out.projectileMaterials.length === 0) out.projectileMaterials = d.projectileMaterials;
    out.maxShockwaveMeshes = Math.max(out.maxShockwaveMeshes, d.shockwaveMeshes);
    const empty = d.explosions === 0 && d.debris === 0 && d.particles === 0 && d.splashes === 0 && d.shakes === 0 && d.projectileShapes === 0;
    out.quiet = out.explosionEvents >= 1 && empty ? out.quiet + 1 : 0;
    if (out.quiet >= 3) out.finished = true;
  }
  out.seen = [...seen];
  return { finished: out.finished || out.step >= ${String(MAX_STEPS)}, step: out.step };
})()`;

/** The page code that ends a run: the pools and the renderer counters now. */
const FINISH = `(async () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  await frame();
  const out = window.__fx;
  const d = window.botzin.match.effects();
  out.pools = { debris: d.debris, explosions: d.explosions, particles: d.particles, shakes: d.shakes, splashes: d.splashes };
  out.resources = window.botzin.resources();
  return out;
})()`;

/** The page's answer, or the failure of a page that returned nothing. */
const defined = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) {
    throw new Error(`the page returned no ${what}`);
  }

  return value;
};

/** Runs the scripted shots to the end in chunks and returns what was seen. */
const runShots = async (browser: Browser) => {
  await browser.evaluate<boolean>(START);

  for (;;) {
    const progress = (await browser.evaluate<{ finished: boolean }>(
      CHUNK_CODE
    )) as { finished: boolean };

    if (progress.finished) {
      break;
    }
  }

  return defined(await browser.evaluate<Run>(FINISH), 'the run result');
};

/** The renderer counters a restart must give back. */
const COUNTERS = [
  'entities',
  'geometries',
  'sceneChildren',
  'textures'
] as const;

/** All the effects checks. */
export const effectsChecks = async (browser: Browser, url: string) => {
  const checks: EffectsCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  // T-162: 640x360 (same aspect). Every check here reads pools, lights and materials, never pixels, and a software-GPU
  // frame costs 415 ms at 1280x720 against 168 ms at 640x360 (work/t-162/probe.log).
  await browser.run(['set', 'viewport', '640', '360']);
  await browser.run(['open', `${url}?match&debug&clock=manual&script=fire`]);
  await waitFor(browser, READY, 'the match with its effects');

  const first = await runShots(browser);

  add(
    'effects: the projectile is drawn while it flies, as projectile.dts (two visual meshes) with its light of radius 4',
    first.maxProjectileMeshes >= 2 && first.maxProjectileLight === 4,
    JSON.stringify({
      light: first.maxProjectileLight,
      meshes: first.maxProjectileMeshes
    })
  );
  const lenz = first.projectileMaterials.find((m) => m.name === 'lenz');
  const blue = first.projectileMaterials.find((m) => m.name === 'blue');

  add(
    'effects: the projectile materials follow projectile.dts: lenz is textured, additive, translucent and writes no depth; blue is textured, opaque and writes depth (T-154)',
    lenz !== undefined &&
      blue !== undefined &&
      lenz.mapped &&
      lenz.additive &&
      lenz.transparent &&
      !lenz.depthWrite &&
      blue.mapped &&
      !blue.additive &&
      !blue.transparent &&
      blue.depthWrite,
    JSON.stringify(first.projectileMaterials)
  );
  add(
    'effects: the explosion is drawn: the shockwave, the main explosion and its two sub-explosions, 4 or more debris, particles and the explosion light (radius from 6 to 3)',
    first.maxShockwaveMeshes >= 1 &&
      first.maxExplosions >= 3 &&
      first.maxDebris >= 4 &&
      first.maxDebrisMeshes >= 1 &&
      first.maxParticles > 0 &&
      first.maxExplosionLight > 5 &&
      first.maxExplosionLight <= 6,
    JSON.stringify({
      debris: first.maxDebris,
      debrisMeshes: first.maxDebrisMeshes,
      explosionLight: first.maxExplosionLight,
      explosions: first.maxExplosions,
      particles: first.maxParticles,
      shockwave: first.maxShockwaveMeshes
    })
  );
  add(
    'effects: the explosion ends: explosions, debris, particles, splashes and shakes return to 0 after the scripted shot',
    first.finished &&
      first.explosionEvents >= 1 &&
      Object.values(first.pools).every((value) => value === 0),
    JSON.stringify({
      events: first.explosionEvents,
      finished: first.finished,
      pools: first.pools
    })
  );
  add(
    'effects: Weapon::onUse reports weaponEquipped once for the bot that mounted (the first mount), not per scripted tray press',
    first.equipped.length >= 1 &&
      first.equipped.length <= 2 &&
      new Set(first.equipped).size === first.equipped.length,
    JSON.stringify({ equipped: first.equipped })
  );

  // The restart (the HUD's reset button, `scene/reset`), then the same run.
  await browser.evaluate(
    "document.querySelector('[data-testid=hud-reset]').click()"
  );
  await Bun.sleep(500);
  const reset = defined(
    await browser.evaluate<Record<string, unknown>>(
      'window.botzin.resources()'
    ),
    'resources'
  );
  const second = await runShots(browser);
  const same = COUNTERS.every(
    (key) => first.resources[key] === second.resources[key]
  );
  const effectsAfter = [
    first.resources.effects,
    reset.effects,
    second.resources.effects
  ].map((value) => {
    const pools = value as null | Record<string, number>;

    return pools === null
      ? null
      : {
          debris: pools.debris,
          explosions: pools.explosions,
          layers: pools.layers,
          particles: pools.particles,
          projectileShapes: pools.projectileShapes,
          shakes: pools.shakes,
          splashes: pools.splashes,
          storageBuffers: pools.storageBuffers
        };
  });

  const restarted = effectsAfter[1];
  const emptyAfterRestart =
    restarted !== null &&
    restarted !== undefined &&
    [
      restarted.debris,
      restarted.explosions,
      restarted.particles,
      restarted.projectileShapes,
      restarted.shakes,
      restarted.splashes
    ].every((value) => value === 0);

  add(
    "effects: after a restart every pool is empty, and after a second shot the geometry, texture, scene child and entity counts and every pool equal the first shot's",
    same &&
      second.finished &&
      second.maxProjectileMeshes >= 2 &&
      second.maxShockwaveMeshes >= 1 &&
      emptyAfterRestart &&
      JSON.stringify(effectsAfter[0]) === JSON.stringify(effectsAfter[2]),
    JSON.stringify({
      after: effectsAfter,
      first: COUNTERS.map((key) => first.resources[key]),
      reset: COUNTERS.map((key) => reset[key]),
      second: COUNTERS.map((key) => second.resources[key])
    })
  );

  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
  );

  add(
    'effects: console and page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};
