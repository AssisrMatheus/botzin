import {
  type FlareChannelInput,
  loadMovieWasm,
  PARTICLE_RECORD_FLOATS
} from '@botzin/movie/movie-wasm';
// T-110 attempt 2: the sun flare, the dirigible's smoke trail and their datablocks. The datablock constants are checked
// against the decompiled mission and `fxdata.cs`; the Rust rules run through the real WebAssembly build (skipped when
// `packages/movie/dist` is not built); the scene wiring runs on fake rules, so no GPU is needed.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Object3D, PerspectiveCamera, Texture } from 'three/webgpu';

import {
  createTrailDriver,
  type Emission,
  engineEmission,
  type EngineNode
} from '../../../render-kit/effects/smoke-trail.ts';
import {
  WORLD_1_SKY,
  WORLD_1_SUN
} from '../../../render-kit/world/world-environment.ts';
import { createMatchSceneObjects, torqueNode } from './match-scene-objects.ts';
import { flareHalfSize } from './sun-flare.ts';
import {
  DIRIGIBLE_EMITTER_ENABLE_TICKS,
  DIRIGIBLE_EMITTER_NODES,
  DIRIGIBLE_PARTICLES,
  MOVIE_TICK_MS,
  SUN_FLARE_DISTANCE_FACTOR,
  WORLD_1_SUN_FLARE
} from './world-effects.ts';
import { WORLD_1_MOVIE } from './world-scene-objects.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const SCRIPTS = join(ROOT, 'work/scripts/decompiled/base');
const MISSION = join(SCRIPTS, 'data/missions/world_1.mis');
const FXDATA = join(SCRIPTS, 'server/fxdata.cs');
const CONVERTED = join(ROOT, 'work/converted/data');
const WASM = join(ROOT, 'packages/movie/dist/botzin_movie.wasm');
const scriptsPresent = existsSync(MISSION) && existsSync(FXDATA);
const wasmPresent = existsSync(WASM);
const assetsPresent =
  wasmPresent &&
  existsSync(join(CONVERTED, 'movies/dirigible2.json')) &&
  existsSync(join(CONVERTED, 'shapes/scene/dirigible.glb'));

/** The `key = "value";` fields of the first `new <className>(...) {` block of the mission, up to its `};`. */
const missionFields = (text: string, className: string) => {
  const start = text.indexOf(`new ${className}(`);
  const end = text.indexOf('\n  };', start);
  const fields = new Map<string, string>();

  for (const match of text
    .slice(start, end)
    .matchAll(/^\s+(\w+)\s*=\s*"(.*)";/gm)) {
    fields.set((match[1] ?? '').toLowerCase(), match[2] ?? '');
  }

  return fields;
};

/** The fields of a `datablock <type>(<name>) { ... };` in `fxdata.cs`, with `colors["0"]`-style keys kept whole. */
const datablockFields = (script: string, type: string, name: string) => {
  const start = script.indexOf(`datablock ${type}(${name}) {`);
  const end = script.indexOf('\n};', start);
  const fields = new Map<string, string>();

  for (const match of script
    .slice(start, end)
    .matchAll(/^\s+([\w"[\]]+)\s*=\s*"?([^";]*)"?;/gm)) {
    fields.set(match[1] ?? '', (match[2] ?? '').trim());
  }

  return fields;
};

/** Parses a number list. */
const numbers = (value: string | undefined) =>
  (value ?? '').split(/\s+/).map(Number);

describe.skipIf(!scriptsPresent)('the datablocks the effects use', () => {
  test('the sun flare constants equal the mission fxSunLight', () => {
    const fields = missionFields(readFileSync(MISSION, 'utf8'), 'fxSunLight');
    const { input } = WORLD_1_SUN_FLARE;
    /** A mission number. */
    const number = (key: string) => Number(fields.get(key.toLowerCase()));
    /** A mission bool. */
    const flag = (key: string) => fields.get(key.toLowerCase()) === '1';
    /** One animation channel against its fields. */
    const channel = (
      expected: FlareChannelInput,
      names: { keys: string; max: string; min: string; time: string },
      use: string,
      lerp: string
    ) => {
      expect(flag(use)).toBe(expected.animate);
      expect(flag(lerp)).toBe(expected.interpolate);
      expect(fields.get(names.keys.toLowerCase())).toBe(expected.keys);
      expect(number(names.time)).toBe(expected.cycleSeconds);
      // The colour channel's range is `MinColour`/`MaxColour`; its own min and max are unused.
      if (names.min !== '') {
        expect(number(names.min)).toBe(expected.min);
        expect(number(names.max)).toBe(expected.max);
      }
    };

    expect(flag('Enable')).toBe(WORLD_1_SUN_FLARE.enabled);
    expect(fields.get('localflarebitmap')).toBe(
      `~/data/${WORLD_1_SUN_FLARE.bitmap}`
    );
    expect(fields.get('remoteflarebitmap')).toBe(
      `~/data/${WORLD_1_SUN_FLARE.bitmap}`
    );
    expect(flag('FlareTP')).toBe(WORLD_1_SUN_FLARE.flareThirdPerson);
    expect(number('BlendMode')).toBe(WORLD_1_SUN_FLARE.blendMode);
    expect(flag('LockToRealSun')).toBe(input.lockToRealSun);
    expect(flag('LinkFlareSize')).toBe(input.linkFlareSize);
    expect(flag('SingleColourKeys')).toBe(input.singleColourKeys);
    expect(number('SunAzimuth')).toBe(input.sunAzimuth);
    expect(number('SunElevation')).toBe(input.sunElevation);
    expect(number('Brightness')).toBe(input.brightnessStatic);
    expect(number('FlareSize')).toBe(input.flareSize);
    expect(number('FadeTime')).toBe(input.fadeTime);
    expect(numbers(fields.get('colour'))).toEqual([...input.colourStatic, 1]);
    expect(numbers(fields.get('mincolour'))).toEqual([...input.minColour, 1]);
    expect(numbers(fields.get('maxcolour'))).toEqual([...input.maxColour, 1]);
    expect(fields.get('greenkeys')).toBe(input.greenKeys);
    expect(fields.get('bluekeys')).toBe(input.blueKeys);
    channel(
      input.colour,
      { keys: 'RedKeys', max: '', min: '', time: 'ColourTime' },
      'AnimColour',
      'LerpColour'
    );
    channel(
      input.brightness,
      {
        keys: 'BrightnessKeys',
        max: 'MaxBrightness',
        min: 'MinBrightness',
        time: 'BrightnessTime'
      },
      'AnimBrightness',
      'LerpBrightness'
    );
    channel(
      input.rotation,
      {
        keys: 'RotationKeys',
        max: 'MaxRotation',
        min: 'MinRotation',
        time: 'RotationTime'
      },
      'AnimRotation',
      'LerpRotation'
    );
    channel(
      input.size,
      { keys: 'SizeKeys', max: 'MaxSize', min: 'MinSize', time: 'SizeTime' },
      'AnimSize',
      'LerpSize'
    );
    channel(
      input.azimuth,
      {
        keys: 'AzimuthKeys',
        max: 'MaxAzimuth',
        min: 'MinAzimuth',
        time: 'AzimuthTime'
      },
      'AnimAzimuth',
      'LerpAzimuth'
    );
    channel(
      input.elevation,
      {
        keys: 'ElevationKeys',
        max: 'MaxElevation',
        min: 'MinElevation',
        time: 'ElevationTime'
      },
      'AnimElevation',
      'LerpElevation'
    );
  });

  test('the smoke datablocks equal fxdata.cs and the engine nodes equal DirigibleActorData', () => {
    const script = readFileSync(FXDATA, 'utf8');
    const particle = datablockFields(
      script,
      'ParticleData',
      'DirigibleParticle'
    );
    const emitter = datablockFields(
      script,
      'ParticleEmitterData',
      'DirigibleEmitter'
    );
    const actor = datablockFields(script, 'ActorData', 'DirigibleActorData');
    const block = DIRIGIBLE_PARTICLES.emitter.particle;

    expect(particle.get('textureName')).toBe('~/data/shapes/particles/smoke2');
    expect(Number(particle.get('lifetimeMS'))).toBe(block.lifetimeMs);
    expect(Number(particle.get('lifetimeVarianceMS'))).toBe(
      block.lifetimeVarianceMs
    );
    expect(Number(particle.get('dragCoefficient'))).toBe(block.dragCoefficient);
    expect(Number(particle.get('gravityCoefficient'))).toBe(
      block.gravityCoefficient
    );
    expect(Number(particle.get('inheritedVelFactor'))).toBe(
      block.inheritedVelFactor
    );
    expect(Number(particle.get('spinRandomMin'))).toBe(block.spinRandomMin);
    expect(Number(particle.get('spinRandomMax'))).toBe(block.spinRandomMax);
    // `useInvAlpha 0`: the additive blend.
    expect(particle.get('useInvAlpha')).toBe('0');
    expect(DIRIGIBLE_PARTICLES.useInverseAlpha).toBe(false);
    for (const index of [0, 1, 2, 3]) {
      expect(numbers(particle.get(`colors["${String(index)}"]`))).toEqual([
        ...(block.colors[index] ?? [])
      ]);
      expect(Number(particle.get(`sizes["${String(index)}"]`))).toBe(
        block.sizes[index] ?? Number.NaN
      );
      expect(Number(particle.get(`times["${String(index)}"]`))).toBe(
        block.times[index] ?? Number.NaN
      );
    }
    // The fields the script leaves out are the stock defaults the constants name.
    expect(Number(particle.get('windCoefficient'))).toBe(block.windCoefficient);
    for (const absent of ['spinSpeed', 'constantAcceleration']) {
      expect(particle.has(absent)).toBe(false);
    }

    const data = DIRIGIBLE_PARTICLES.emitter;

    expect(Number(emitter.get('ejectionPeriodMS'))).toBe(data.ejectionPeriodMs);
    expect(Number(emitter.get('periodVarianceMS'))).toBe(data.periodVarianceMs);
    expect(Number(emitter.get('ejectionVelocity'))).toBe(data.ejectionVelocity);
    expect(Number(emitter.get('velocityVariance'))).toBe(data.velocityVariance);
    expect(Number(emitter.get('ejectionOffset'))).toBe(data.ejectionOffset);
    expect(Number(emitter.get('thetaMin'))).toBe(data.thetaMin);
    expect(Number(emitter.get('thetaMax'))).toBe(data.thetaMax);
    expect(emitter.get('particles')).toBe('DirigibleParticle');
    for (const absent of ['phiReferenceVel', 'phiVariance', 'lifetimeMS']) {
      expect(emitter.has(absent)).toBe(false);
    }
    for (const [slot, name] of DIRIGIBLE_EMITTER_NODES.entries()) {
      expect(actor.get(`emitter["${String(slot)}"]`)).toBe('DirigibleEmitter');
      expect(actor.get(`emitterNode["${String(slot)}"]`)).toBe(name);
    }
  });

  test.skipIf(!existsSync(join(CONVERTED, 'movies/dirigible2.json')))(
    'the movie runs enableEmitter and PlayAudio at the ticks the constants name',
    () => {
      const file = join(CONVERTED, 'movies/dirigible2.json');

      const movie = JSON.parse(readFileSync(file, 'utf8')) as {
        actors: {
          keys: { kind: string; script?: string; tick: number }[];
          slot: number;
        }[];
      };
      const scripts = (
        movie.actors.find((actor) => actor.slot === WORLD_1_MOVIE.actor.id)
          ?.keys ?? []
      ).filter((key) => key.kind === 'script');

      for (const [slot, tick] of DIRIGIBLE_EMITTER_ENABLE_TICKS.entries()) {
        expect(
          scripts.find(
            (key) =>
              key.script === `$ThisActor.enableEmitter(${String(slot)},true);`
          )?.tick
        ).toBe(tick);
      }
      expect(
        scripts.find((key) =>
          key.script?.includes('PlayAudio(0,SFX_Dirigible)')
        )?.tick
      ).toBe(4);
    }
  );
});

describe('the engine node in the world', () => {
  test('a node at the actor origin with the identity rotation emits along its own Y', () => {
    const node: EngineNode = {
      position: [1, 2, 3],
      rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
    };
    const out = engineEmission(
      {
        position: [10, 20, 30],
        rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
      },
      node,
      { axis: [0, 0, 0], point: [0, 0, 0] }
    );

    expect(out.point).toEqual([11, 22, 33]);
    expect(out.axis).toEqual([0, 1, 0]);
  });

  test('the actor rotation turns the node position and axis (Torque: +90 degrees about Z is clockwise)', () => {
    // `QuatF::setMatrix` for +90 degrees about Z: rows (0, 1, 0), (-1, 0, 0), (0, 0, 1) (`mMath_C.cc`).
    const out = engineEmission(
      { position: [0, 0, 0], rotation: [0, 1, 0, -1, 0, 0, 0, 0, 1] },
      { position: [0, 5, 0], rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
      { axis: [0, 0, 0], point: [0, 0, 0] }
    );

    // +Y turns clockwise (seen from above) to +X.
    expect(out.point[0]).toBeCloseTo(5, 6);
    expect(out.point[1]).toBeCloseTo(0, 6);
    expect(out.axis[0]).toBeCloseTo(1, 6);
    expect(out.axis[1]).toBeCloseTo(0, 6);
  });

  test.skipIf(!existsSync(join(CONVERTED, 'shapes/scene/dirigible.glb')))(
    'the converter axis map gives the dirigible nodes their Torque place and a Y axis pointing up',
    () => {
      const file = join(CONVERTED, 'shapes/scene/dirigible.glb');

      // Read the node transforms straight from the glTF JSON chunk, independently of the loader.
      const bytes = readFileSync(file);
      const length = bytes.readUInt32LE(12);
      const json = JSON.parse(
        bytes.subarray(20, 20 + length).toString('utf8')
      ) as {
        nodes: {
          name: string;
          rotation?: number[];
          translation?: number[];
        }[];
      };
      const model = new Object3D();

      for (const entry of json.nodes) {
        if (!DIRIGIBLE_EMITTER_NODES.some((name) => name === entry.name)) {
          continue;
        }

        const node = new Object3D();

        node.name = entry.name;
        node.position.set(...(entry.translation as [number, number, number]));
        node.quaternion.set(
          ...(entry.rotation as [number, number, number, number])
        );
        model.add(node);
      }

      const right = torqueNode(model, 'right_engine');

      // `right_engine` is at glTF (9.3158, -4.2019, 21.6): Torque (-x, z, y) maps back to (-9.3158, 21.6, -4.2019).
      expect(right?.position[0]).toBeCloseTo(-9.31579, 4);
      expect(right?.position[1]).toBeCloseTo(21.6, 3);
      expect(right?.position[2]).toBeCloseTo(-4.20195, 4);
      // The node's rotation is a half turn about (0, 1, 1)/sqrt2, which carries +Y onto +Z.
      expect(right?.rotation[1]).toBeCloseTo(0, 5);
      expect(right?.rotation[4]).toBeCloseTo(0, 5);
      expect(right?.rotation[7]).toBeCloseTo(1, 5);
      expect(torqueNode(model, 'missing')).toBeNull();
    }
  );
});

describe.skipIf(!assetsPresent)('the Rust rules through WebAssembly', () => {
  /** Loads the module, the movie and the rules the scene objects use. */
  const setup = async () => {
    const wasm = await loadMovieWasm(readFileSync(WASM));

    if (wasm instanceof Error) {
      throw wasm;
    }

    const json = JSON.parse(
      readFileSync(join(CONVERTED, 'movies/dirigible2.json'), 'utf8')
    ) as {
      actors: { keys: { kind: string }[]; slot: number }[];
    };
    const keys = (
      json.actors.find((actor) => actor.slot === 0)?.keys ?? []
    ).filter((key) => key.kind === 'transform') as never;
    const movie = wasm.createMovie({
      cyclic: true,
      keys,
      lengthTicks: WORLD_1_MOVIE.actor.lengthTicks,
      pivot: {
        axis: [1, 0, 0],
        degrees: 0,
        position: [...WORLD_1_MOVIE.pivot.position]
      }
    });
    const rule = wasm.createParticles({
      cap: DIRIGIBLE_PARTICLES.cap,
      emitter: DIRIGIBLE_PARTICLES.emitter,
      slots: DIRIGIBLE_PARTICLES.slots
    });
    const flare = wasm.createFlare(WORLD_1_SUN_FLARE.input);

    if (
      movie instanceof Error ||
      rule instanceof Error ||
      flare instanceof Error
    ) {
      throw new Error('the Rust rules were refused');
    }

    return { flare, movie, rule };
  };

  /** The dirigible's three engine nodes as Torque transforms, from the glTF. */
  const engineNodes = () => {
    const bytes = readFileSync(join(CONVERTED, 'shapes/scene/dirigible.glb'));
    const json = JSON.parse(
      bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')
    ) as {
      nodes: { name: string; rotation: number[]; translation: number[] }[];
    };
    const model = new Object3D();

    for (const entry of json.nodes.filter((candidate) =>
      DIRIGIBLE_EMITTER_NODES.some((name) => name === candidate.name)
    )) {
      const node = new Object3D();

      node.name = entry.name;
      node.position.set(...(entry.translation as [number, number, number]));
      node.quaternion.set(
        ...(entry.rotation as [number, number, number, number])
      );
      model.add(node);
    }

    return DIRIGIBLE_EMITTER_NODES.map((name) => {
      const node = torqueNode(model, name);

      if (node === null) {
        throw new Error(`no node ${name}`);
      }

      return node;
    });
  };

  test('the flare points at the sun through the engine angle rule and its brightness cycles 0.1, 0.8, 0.1 over 10 s', async () => {
    const { flare, movie, rule } = await setup();
    const light = WORLD_1_SUN.direction;
    /** Test double. */
    const brightness = (seconds: number) => {
      flare.reset();

      return flare.frame(seconds, light, false).colour[0];
    };

    // Independent: the sun vector is -light; the stock yaw is atan2(x, y) and the stock pitch atan(|z| / max(|x|, |y|)).
    const [lx, ly, lz] = light;
    const toward = [-lx, -ly, -lz] as const;
    const yaw = Math.atan2(toward[0], toward[1]);
    const yawWrapped = yaw < 0 ? yaw + 2 * Math.PI : yaw;
    const pitch = Math.atan2(
      Math.abs(toward[2]),
      Math.max(Math.abs(toward[0]), Math.abs(toward[1]))
    );
    const frame = flare.frame(0.001, light, false);

    expect(frame.direction[0]).toBeCloseTo(
      Math.sin(yawWrapped) * Math.cos(pitch),
      5
    );
    expect(frame.direction[1]).toBeCloseTo(
      Math.cos(yawWrapped) * Math.cos(pitch),
      5
    );
    expect(frame.direction[2]).toBeCloseTo(Math.sin(pitch), 5);
    // The azimuth is the sun's 240 degrees; the elevation is the engine's 28.3, not the sun's 25.
    expect(Math.atan2(frame.direction[0], frame.direction[1])).toBeCloseTo(
      (240 * Math.PI) / 180 - 2 * Math.PI,
      4
    );
    expect(Math.asin(frame.direction[2]) * (180 / Math.PI)).toBeGreaterThan(25);
    expect(frame.size).toBeCloseTo(0.7, 6);
    expect(brightness(0.001)).toBeCloseTo(0.1, 3);
    expect(brightness(2.5)).toBeCloseTo(0.45, 4);
    expect(brightness(5)).toBeCloseTo(0.8, 5);
    expect(brightness(7.5)).toBeCloseTo(0.45, 4);
    expect(brightness(10)).toBeCloseTo(0.1, 5);
    // Third person: no line of sight for the local flare, so it never fades in.
    expect(flare.frame(1, light, false).localScale).toBe(0);
    expect(flare.frame(0.05, light, true).localScale).toBeCloseTo(0.5, 5);
    movie.dispose();
    rule.dispose();
    flare.dispose();
  });

  test('the trail starts when each slot is enabled, holds about a thousand particles per engine at rest and follows the engines', async () => {
    const { flare, movie, rule } = await setup();
    const nodes = engineNodes();
    const driver = createTrailDriver({
      enabledAtMs: DIRIGIBLE_EMITTER_ENABLE_TICKS.map(
        (tick) => tick * MOVIE_TICK_MS
      ),
      nodes,
      /** Test double. */
      pose: (ms) => movie.pose(ms),
      rule
    });
    /** Test double. */
    const count = () => rule.records().length / PARTICLE_RECORD_FLOATS;

    driver.advanceTo(30);
    expect(count()).toBe(0);
    // Slot 2 is enabled at tick 1 (32 ms), slot 1 at tick 2, slot 0 at tick 3.
    driver.advanceTo(60);
    const one = count();

    expect(one).toBeGreaterThan(5);
    driver.advanceTo(90);
    expect(count()).toBeGreaterThan(one * 2);

    for (let ms = 100; ms <= 6000; ms += 16) {
      driver.advanceTo(ms);
    }

    // A particle every 3 ms for about 3 s on three engines.
    expect(count()).toBeGreaterThan(2700);
    expect(count()).toBeLessThanOrEqual(3000);

    const records = rule.records();
    const actor = movie.pose(6000);

    if (actor instanceof Error) {
      throw actor;
    }

    // The newest particle of each engine is within a metre or two of that engine: offset 1, plus 16 ms of drift.
    const emission: Emission = { axis: [0, 0, 0], point: [0, 0, 0] };
    let nearest = 0;

    for (const node of nodes) {
      engineEmission(actor, node, emission);

      let best = Number.POSITIVE_INFINITY;

      for (
        let index = 0;
        index < records.length;
        index += PARTICLE_RECORD_FLOATS
      ) {
        best = Math.min(
          best,
          Math.hypot(
            (records[index] ?? 0) - emission.point[0],
            (records[index + 1] ?? 0) - emission.point[1],
            (records[index + 2] ?? 0) - emission.point[2]
          )
        );
      }
      nearest = Math.max(nearest, best);
    }

    expect(nearest).toBeLessThan(1.5);
    // Every record is finite, with a size inside the keys' range and an alpha inside 0 to 0.5.
    for (
      let index = 0;
      index < records.length;
      index += PARTICLE_RECORD_FLOATS
    ) {
      const size = records[index + 3] ?? Number.NaN;
      const alpha = records[index + 7] ?? Number.NaN;

      expect(size).toBeGreaterThanOrEqual(0.099);
      expect(size).toBeLessThanOrEqual(1.001);
      expect(alpha).toBeGreaterThanOrEqual(-1e-6);
      expect(alpha).toBeLessThanOrEqual(0.5 + 1e-6);
    }
    // A rewind restarts the trail at the earlier time, replaying only the particles' lifetime.
    driver.advanceTo(3000);
    expect(count()).toBeGreaterThan(2700);
    expect(driver.failure()).toBeUndefined();
    movie.dispose();
    rule.dispose();
    flare.dispose();
  });
});

describe('the effects in the scene', () => {
  /** A rule that records what the driver does. */
  const fakeParticles = () => {
    const calls: { ms: number; slot: number }[] = [];
    let advanced = 0;
    const records = new Float32Array(PARTICLE_RECORD_FLOATS * 2).fill(1);

    return {
      /** Test double. */
      advanced: () => advanced,
      calls,
      rule: {
        /** Test double. */
        advance: (ms: number) => {
          advanced += ms;
        },
        /** Test double. */
        dispose: () => undefined,
        /** Test double. */
        emit: (
          slot: number,
          _point: unknown,
          _axis: unknown,
          _velocity: unknown,
          ms: number
        ) => {
          calls.push({ ms, slot });
        },
        /** Test double. */
        records: () => records,
        /** Test double. */
        reset: () => {
          advanced = 0;
        }
      }
    };
  };

  /** A model with the three engine nodes. */
  const blimpModel = () => {
    const model = new Object3D();

    for (const name of DIRIGIBLE_EMITTER_NODES) {
      const node = new Object3D();

      node.name = name;
      model.add(node);
    }

    return model;
  };

  test('the scene holds the flare sprite and the smoke mesh, places the sun at 0.999 of the visible distance and sizes it from the drawing width', () => {
    const particles = fakeParticles();
    const frames: number[] = [];
    const objects = createMatchSceneObjects({
      blimp: { clips: [], model: blimpModel() },
      effects: {
        flare: {
          lightDirection: [0, 0, -1],
          map: new Texture(),
          rule: {
            /** Test double. */
            dispose: () => undefined,
            /** Test double. */
            frame: (dt) => {
              frames.push(dt);

              return {
                colour: [0.5, 0.5, 0.5],
                direction: [0, 1, 0],
                localScale: 0,
                rotationDegrees: 0,
                size: 0.7
              };
            },
            /** Test double. */
            reset: () => undefined
          },
          visibleDistance: WORLD_1_SKY.visibleDistance
        },
        smoke: { map: new Texture(), rule: particles.rule }
      },
      movie: {
        /** Test double. */
        pose: () => ({
          position: [0, 0, 0],
          rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
        })
      },
      shapes: new Map([
        ['scene/outdoor.dts', { clips: [], model: new Object3D() }]
      ])
    });

    expect(objects.group.getObjectByName('sunFlare')).toBeDefined();
    expect(objects.group.getObjectByName('smokeTrail')).toBeDefined();

    const camera = new PerspectiveCamera(55, 16 / 9, 0.1, 6000);

    camera.position.set(1, 2, 3);
    objects.update(0, { camera, drawingWidth: 1280 });
    objects.update(0.5, { camera, drawingWidth: 1280 });

    const drawn = objects.describeEffects().flare;
    const distance = WORLD_1_SKY.visibleDistance * SUN_FLARE_DISTANCE_FACTOR;

    // Torque +Y is the scene's -Z.
    expect(drawn?.position).toEqual([1, 2, 3 - distance]);
    expect(drawn?.halfSize).toBeCloseTo(flareHalfSize(distance, 1280, 0.7), 6);
    // The half-size is `(distance / (width / 640)) / 2 * size`: 499.5 / 2 / 2 * 0.7.
    expect(flareHalfSize(distance, 1280, 0.7)).toBeCloseTo(
      (499.5 / 2 / 2) * 0.7,
      6
    );
    // The flare's own clock is seconds since playback began: a 0 s frame, then a 0.5 s one.
    expect(frames).toEqual([0, 0.5]);
    // Each slot emits once it is enabled, over the whole milliseconds of the step.
    expect(particles.calls.some((call) => call.slot === 2)).toBe(true);
    expect(particles.advanced()).toBe(500);
    expect(objects.describeEffects().smoke?.particles).toBe(2);
    expect(objects.describeEffects().flare?.visible).toBe(true);
    objects.dispose();
  });

  test('a scene without the effects still builds (the movie and panels only)', () => {
    const objects = createMatchSceneObjects({
      blimp: { clips: [], model: blimpModel() },
      movie: {
        /** Test double. */
        pose: () => ({
          position: [0, 0, 0],
          rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
        })
      },
      shapes: new Map([
        ['scene/outdoor.dts', { clips: [], model: new Object3D() }]
      ])
    });

    expect(objects.group.getObjectByName('sunFlare')).toBeUndefined();
    expect(objects.describeEffects()).toEqual({ flare: null, smoke: null });
    objects.dispose();
  });

  // spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
  test('the flare and smoke textures are freed with the objects (T-390)', () => {
    const particles = fakeParticles();
    const freed: string[] = [];
    const corona = new Texture();
    const smoke = new Texture();

    corona.addEventListener('dispose', () => freed.push('corona'));
    smoke.addEventListener('dispose', () => freed.push('smoke'));

    const objects = createMatchSceneObjects({
      blimp: { clips: [], model: blimpModel() },
      effects: {
        flare: {
          lightDirection: [0, 0, -1],
          map: corona,
          rule: {
            /** Test double. */
            dispose: () => undefined,
            /** Test double. */
            frame: () => ({
              colour: [0.5, 0.5, 0.5],
              direction: [0, 1, 0],
              localScale: 0,
              rotationDegrees: 0,
              size: 0.7
            }),
            /** Test double. */
            reset: () => undefined
          },
          visibleDistance: WORLD_1_SKY.visibleDistance
        },
        smoke: { map: smoke, rule: particles.rule }
      },
      movie: {
        /** Test double. */
        pose: () => ({
          position: [0, 0, 0],
          rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
        })
      },
      shapes: new Map([
        ['scene/outdoor.dts', { clips: [], model: new Object3D() }]
      ])
    });

    expect(freed).toEqual([]);
    objects.dispose();
    expect(freed.sort()).toEqual(['corona', 'smoke']);
  });
});
