import { DECAL_TEXTURES } from '../src/render-kit/effects/footprints.ts';
import { weaponEffectInventory } from '../src/scenes/match/data/weapon-effect-inventory.ts';
// T-084 oracle, browser part: every material in the loaded world_1 scene is a node material whose colour is a TSL
// node graph (dev server only, like `match.ts`: the world loads from work/, spec: docs/specs/release/versions.md#static-release-staging). The audit is read
// from the actual scene through the `?debug` seam `match.materialAudit()`, at tick zero and again while a live
// projectile is in flight, so terrain, bots, the weapon, statics, labels and the projectile are all covered.
//
//   1. no material in the scene is a non-node material (at tick zero and with a projectile in flight)
//   2. every material's colour is a TSL node (`isNode`), so no shading is a fixed-function colour
//   3. the custom effect, the terrain blend, is a TSL graph other than the default `materialColor`
//   4. the projectile's material is among them while a projectile entity exists
//   5. (T-087) the sky (`sky:box`, `sky:bans`) and the river (`water:River`) are in the scene, each a node material
//      with a custom TSL colour graph, at tick zero and with a projectile in flight
//   6. (T-091, ADR 0015) the render pipeline exposes its seams with no effect enabled: the slot order, the scene and
//      output stages on and every optional stage off, a half-float MSAA scene target, no tone mapping, sRGB output,
//      the shared fog installed, one sun with shadows off; and a stage toggled on and off rebuilds on the real renderer
import { backendName, type Browser } from './browser.ts';

/** One check's verdict. */
export type MaterialCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

type Audit = {
  colorNode: null | string;
  custom: boolean;
  fogged: boolean;
  isNode: boolean;
  isTslNode: boolean;
  owner: string;
  staticSlots: boolean;
  type: string;
}[];

type Observation = {
  audit: Audit;
  projectiles: number;
  statics: number;
  weaponLoaded: boolean;
};

/** What `match.pipeline()` reports (`renderer/pipeline.ts` `describe`). */
type PipelineReport = {
  fog: boolean;
  lighting: {
    registered: number;
    shadows: { enabled: boolean; rendererEnabled: boolean };
    sun: { castShadow: boolean };
  };
  output: {
    bufferType: string;
    colorSpace: string;
    exposure: number;
    toneMapping: string;
  };
  sceneTarget: {
    colorSpace: string;
    depth: boolean;
    samples: number;
    type: string;
  };
  slots: string[];
  stages: { enabled: boolean; id: string; required: boolean; slot: string }[];
};

const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
/** Statics the loaded world_1 places (`match-statics.ts`). */
const WORLD_1_STATICS = 34;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** The page expression that reads the audit plus what is in the match right now. */
const OBSERVE = `(() => {
  const m = window.botzin.match;
  return {
    audit: m.materialAudit(),
    projectiles: m.snapshot().entities.filter((e) => e.kind === 'projectile').length,
    statics: m.performance().statics,
    weaponLoaded: m.clips().some((c) => c.weaponLoaded)
  };
})()`;

/** Polls a page expression until it is truthy. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  const status = await browser.evaluate<string>(`JSON.stringify({
    hud: document.querySelector('[data-testid=hud-status]')?.textContent,
    screen: document.body.innerText.slice(0, 700)
  })`);
  throw new Error(`timed out waiting for ${what}: ${status ?? 'no status'}`);
};

/**
 * The owners of the sky and water meshes (`sky.ts`, `water.ts`), each of which has its own TSL graph, and of the two
 * effects the original draws unfogged and blended (T-110: the sun flare `fxSunLight::renderObject` and the dirigible's
 * smoke `ParticleEmitter::renderObject` set no fog, `sun-flare.ts`, `smoke-trail.ts`). Each must still exist as a node
 * material with a TSL colour graph; none is a fogged world material or the terrain blend.
 */
const environmentOwners = (weapons: readonly string[]) => [
  'sky:box',
  'sky:bans',
  // T-455 attempt 3, T-466: the sky backdrop, a sphere of the clear colour with its own TSL graph, hidden in Classic
  // (`material.visible` false, nothing drawn) and fogged as the sky by the Modern fog; it is a sky mesh like the box.
  'sky:backdrop',
  'water:River',
  'sunFlare',
  'smokeTrail',
  // T-150: SingleCannon's particle layers (one per emitter datablock, `ParticleEmitter::renderObject` sets no fog) and the
  // water splash rings (`Splash::render`, no fog), each a node material with its own TSL colour graph.
  ...[...weaponEffectInventory(weapons).emitters].map(
    (name) => `particles:${name}`
  ),
  'splash',
  // T-156 (orchestrator-approved, 2026-11-08): the trajectory aid, drawn by the HUD control `GuiTrajectoryHud`
  // (`bin:0x4e7830`), not a world object; one instanced node material with its own TSL graph.
  'trajectoryAid',
  // T-207 (orchestrator-approved, 2026-11-10): the mission-area wire wall, drawn by `bin:0x497cc0` from the world-render
  // hook `bin:0x48320b` with no GL_FOG call (the binary's only `glEnable(GL_FOG)` sites, `0x504785` and `0x597a47`, are
  // each paired with a disable); one mesh with its own TSL graph. T-210 reads the fog state at that draw to confirm.
  'missionAreaWall',
  // T-209 (flagged for orchestrator approval): the footprint decals, `DecalManager::renderDecal` draws them with no GL_FOG toggled
  // in the frame (`work/t-211/original/icecrack-real/draws.tsv`) and blended on the framebuffer's encoded bytes, so each texture's mesh
  // has its own TSL graph (`render-kit/effects/decals.ts`).
  ...DECAL_TEXTURES.map((name) => `decals:${name}`)
];

/** Entries that break the rule: not a node material, or a colour that is not a TSL node. */
const offenders = (audit: Audit) =>
  audit.filter((entry) => !entry.isNode || !entry.isTslNode);

/** All the material checks. */
export const materialChecks = async (browser: Browser, url: string) => {
  const response = await fetch(
    new URL('/__dev/sim/dev/world_1/content.json', url)
  );
  if (!response.ok)
    throw new Error(`World 1 content HTTP ${String(response.status)}`);
  const pack = (await response.json()) as { weapons: Record<string, unknown> };
  const owners = environmentOwners(Object.keys(pack.weapons));
  const checks: MaterialCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run([
    'open',
    `${url}?match&debug&type=sandbox&clock=manual&script=fire`
  ]);
  await waitFor(browser, READY, 'the match to be ready');
  await waitFor(
    browser,
    'window.botzin.match.performance().frameNumber > 1',
    'a first frame'
  );

  // The sandbox offers every weapon. Its optional effects stream after scene readiness.
  await waitFor(
    browser,
    "window.botzin.match.materialAudit().some((entry) => entry.owner === 'splash')",
    'the sandbox combat materials to finish prefetching'
  );
  const start = await browser.evaluate<Observation>(OBSERVE);

  // One tick per step until the scripted shot has a projectile in flight; the animation loop then draws it.
  const flying = await browser.evaluate<null | Observation>(`(() => {
    const m = window.botzin.match;
    for (let i = 0; i < 4000; i += 1) {
      m.advance(32);
      if (m.snapshot().entities.some((e) => e.kind === 'projectile')) {
        return ${OBSERVE};
      }
    }
    return null;
  })()`);

  // The projectile is added to the scene when the next snapshot is placed; one more frame draws it.
  await waitFor(
    browser,
    'window.botzin.match.materialAudit().some((e) => e.type === "MeshBasicNodeMaterial")',
    'the projectile material to be in the scene'
  );
  const live = await browser.evaluate<Observation>(OBSERVE);
  const startAudit = start?.audit ?? [];
  const liveAudit = live?.audit ?? [];

  add(
    'materials: the loaded world_1 scene has its statics and materials at tick zero',
    start?.statics === WORLD_1_STATICS && startAudit.length > 0,
    `${String(start?.statics)} statics, ${String(startAudit.length)} materials`
  );
  add(
    'materials: no material in the loaded scene is a non-node material, at tick zero and with a projectile in flight',
    startAudit.length > 0 &&
      liveAudit.length > 0 &&
      [...startAudit, ...liveAudit].every((entry) => entry.isNode),
    `non-node: ${JSON.stringify([...startAudit, ...liveAudit].filter((entry) => !entry.isNode).slice(0, 4))}`
  );
  add(
    'materials: every material colour is a TSL node graph',
    liveAudit.length > 0 &&
      offenders(startAudit).length === 0 &&
      offenders(liveAudit).length === 0,
    `${String(liveAudit.length)} materials, offenders: ${JSON.stringify(offenders(liveAudit).slice(0, 4))}`
  );

  const custom = liveAudit.filter(
    (entry) =>
      entry.custom && !entry.staticSlots && !owners.includes(entry.owner)
  );

  const world = liveAudit.filter((entry) => !owners.includes(entry.owner));
  add(
    'materials: world materials use the scene fog node',
    world.length > 0 && world.every((entry) => entry.fogged),
    `unfogged: ${JSON.stringify(world.filter((entry) => !entry.fogged).slice(0, 4))}`
  );

  add(
    'materials: the custom effect (the terrain blend) is a TSL graph beyond the default materialColor',
    custom.length === 1 &&
      custom[0]?.isTslNode === true &&
      custom[0].type === 'MeshStandardNodeMaterial',
    `custom: ${JSON.stringify(custom)}`
  );

  const slots = liveAudit.filter((entry) => entry.staticSlots);
  add(
    'materials: merged world statics use a custom TSL slot table and scene fog',
    slots.length > 0 &&
      slots.every((entry) => entry.custom && entry.isTslNode && entry.fogged),
    `${String(slots.length)} slot materials`
  );

  for (const owner of owners) {
    const atStart = startAudit.filter((entry) => entry.owner === owner);
    const inFlight = liveAudit.filter((entry) => entry.owner === owner);

    add(
      `materials: ${owner} exists in the loaded scene and is a node material with its own TSL colour graph`,
      atStart.length === 1 &&
        inFlight.length === 1 &&
        [...atStart, ...inFlight].every(
          (entry) =>
            entry.isNode &&
            entry.isTslNode &&
            entry.custom &&
            entry.type === 'MeshBasicNodeMaterial'
        ),
      `at tick zero: ${JSON.stringify(atStart)}, in flight: ${JSON.stringify(inFlight)}`
    );
  }
  add(
    'materials: a live projectile is in the scene and its material is a node material with a TSL colour',
    (flying?.projectiles ?? 0) >= 1 &&
      liveAudit.some(
        (entry) =>
          entry.type === 'MeshBasicNodeMaterial' &&
          entry.isNode &&
          entry.isTslNode
      ),
    `${String(flying?.projectiles ?? 0)} projectile entities, ${String(liveAudit.length)} materials: ${[...new Set(liveAudit.map((entry) => entry.type))].join(', ')}`
  );
  add(
    'materials: the weapon shape is in the scene (its materials are covered by the audit)',
    start?.weaponLoaded === true || live?.weaponLoaded === true,
    `weaponLoaded at tick zero: ${String(start?.weaponLoaded)}, in flight: ${String(live?.weaponLoaded)}`
  );

  const pipeline = await browser.evaluate<PipelineReport>(
    'window.botzin.match.pipeline()'
  );
  const probe = await browser.evaluate<{
    added: boolean;
    observed: boolean[];
  }>('window.botzin.match.pipelineProbe()');
  const after = await browser.evaluate<PipelineReport>(
    'window.botzin.match.pipeline()'
  );
  // The match installs its underwater composite once, before the warm-up, and switches it with a uniform (T-552: the
  // output graph stays fixed during play), so it is the one optional stage that is always in the list and enabled.
  const optional =
    pipeline?.stages.filter(
      (stage) => !stage.required && stage.id !== 'underwaterFilter'
    ) ?? [];
  const fixedStages = ['scene', 'output', 'underwaterFilter'];

  add(
    'pipeline: the slots run scene, volumetrics, godrays, resolve, bloom, output, display',
    JSON.stringify(pipeline?.slots) ===
      JSON.stringify([
        'scene',
        'volumetrics',
        'godrays',
        'resolve',
        'bloom',
        'output',
        'display'
      ]),
    `slots: ${JSON.stringify(pipeline?.slots)}`
  );
  add(
    'pipeline: the scene and output stages are on and required, the fixed underwater composite is on, and no other optional stage is enabled',
    pipeline?.stages.map((stage) => stage.id).join() === fixedStages.join() &&
      pipeline.stages.every(
        (stage) =>
          stage.enabled && (stage.required || stage.id === 'underwaterFilter')
      ) &&
      optional.every((stage) => !stage.enabled),
    `stages: ${JSON.stringify(pipeline?.stages)}`
  );
  add(
    'pipeline: the scene target is a half-float MSAA target with depth, and the output is explicit: no tone mapping, exposure 1, sRGB',
    pipeline?.sceneTarget.type === 'HalfFloatType' &&
      // T-556: the WebGL 2 backend cannot multisample a pass that shares its depth, so the pipeline asks for none there.
      (backendName() === 'webgl2'
        ? pipeline.sceneTarget.samples === 0
        : pipeline.sceneTarget.samples > 1) &&
      pipeline.sceneTarget.depth &&
      pipeline.output.bufferType === 'HalfFloatType' &&
      pipeline.output.toneMapping === 'NoToneMapping' &&
      pipeline.output.exposure === 1 &&
      pipeline.output.colorSpace === 'srgb',
    `sceneTarget: ${JSON.stringify(pipeline?.sceneTarget)}, output: ${JSON.stringify(pipeline?.output)}`
  );
  add(
    'pipeline: the shared fog is installed, and one sun exists with shadows off and the casters registered',
    pipeline?.fog === true &&
      !pipeline.lighting.shadows.enabled &&
      !pipeline.lighting.shadows.rendererEnabled &&
      !pipeline.lighting.sun.castShadow &&
      pipeline.lighting.registered >= 3,
    `fog: ${String(pipeline?.fog)}, lighting: ${JSON.stringify(pipeline?.lighting)}`
  );
  add(
    'pipeline: a stage toggled on and off rebuilds the output node on the real renderer and leaves the list as it was',
    probe?.added === true &&
      probe.observed.length === 2 &&
      probe.observed.every(Boolean) &&
      after?.stages.filter((stage) => stage.enabled).length ===
        fixedStages.length,
    `probe: ${JSON.stringify(probe)}`
  );

  return checks;
};
