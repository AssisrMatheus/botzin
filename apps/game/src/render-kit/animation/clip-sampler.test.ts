// The clip sampler against `AnimationMixer` (T-329): the same pose at every time, on a synthetic clip and on the converted
// `outdoor.glb` and `whale.glb` clips the scene objects play.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  AnimationClip,
  AnimationMixer,
  Group,
  InterpolateDiscrete,
  InterpolateSmooth,
  LoopOnce,
  type Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack
} from 'three/webgpu';

import { createClipPlayer, createClipSampler } from './clip-sampler.ts';

const ROOT = new URL('../../../../..', import.meta.url).pathname;
const SHAPES = ROOT + 'work/converted/data/shapes/scene/';
const WEAPON =
  ROOT + 'work/converted/data/shapes/weapons/singlecannon/weapon.glb';
const GUIDED_MISSILE =
  ROOT + 'work/converted/data/shapes/weapons/guidedmissile/weapon.glb';

/** Every node's local matrix after the scene's world matrices are updated. */
const matrices = (root: Object3D) => {
  root.updateMatrixWorld(true);

  const out: number[] = [];

  root.traverse((node) => {
    out.push(...node.matrix.elements);
  });

  return out;
};

/** The largest difference of the mixer's pose and the sampler's at each of `times`. */
const worstDifference = (
  make: () => { clip: AnimationClip; root: Object3D },
  times: readonly number[]
) => {
  const a = make();
  const b = make();
  const mixer = new AnimationMixer(a.root);
  const sampler = createClipSampler(b.root, b.clip);

  expect(sampler).toBeDefined();
  mixer.clipAction(a.clip).play();

  const cell = new Float64Array(1);
  let worst = 0;

  for (const time of times) {
    mixer.setTime(time);
    cell[0] = time;
    sampler?.apply(cell);

    const x = matrices(a.root);
    const y = matrices(b.root);

    for (let i = 0; i < x.length; i += 1) {
      worst = Math.max(worst, Math.abs((x[i] ?? 0) - (y[i] ?? 0)));
    }
  }

  return worst;
};

/** A node `arm` under a group, with position, rotation and scale tracks of 5 keys. */
const synthetic = () => {
  const root = new Group();
  const arm = new Group();

  arm.name = 'arm';
  arm.position.set(1, 2, 3);
  root.add(arm);

  const times = [0, 0.2, 0.5, 0.9, 1.5];
  const clip = new AnimationClip('c', -1, [
    new VectorKeyframeTrack(
      'arm.position',
      times,
      times.flatMap((t) => [t, t * t, 1 - t])
    ),
    new QuaternionKeyframeTrack(
      'arm.quaternion',
      times,
      times.flatMap((t) => {
        const h = t * 1.3;

        return [Math.sin(h) * 0.6, 0, Math.cos(h) * 0.6, Math.sqrt(1 - 0.36)];
      })
    ),
    new VectorKeyframeTrack(
      'arm.scale',
      times,
      times.flatMap((t) => [1 + t, 1, 1 - t / 4])
    )
  ]);

  return { clip, root };
};

describe('clip sampler (T-329)', () => {
  test('a synthetic clip poses as the mixer does, looping and at the key times', () => {
    const times = [
      0, 0.1, 0.2, 0.35, 0.5, 0.9, 1.2, 1.5, 1.7, 2.9, 3.0, 17.77, 123.456
    ];

    expect(worstDifference(synthetic, times)).toBeLessThan(1e-9);
  });

  // Step keys are played since T-369 (the guided missile's clips); cubic (`InterpolateSmooth`) is the interpolation left
  // that the player does not reproduce, so it stands for "another interpolation" here.
  test('refuses a clip with another interpolation, and a track of a node it cannot find', () => {
    const { clip, root } = synthetic();
    const track = new VectorKeyframeTrack(
      'arm.position',
      [0, 1],
      [0, 0, 0, 1, 1, 1],
      InterpolateSmooth
    );

    expect(
      createClipSampler(root, new AnimationClip('d', -1, [track]))
    ).toBeUndefined();
    expect(
      createClipSampler(
        root,
        new AnimationClip('e', -1, [
          new VectorKeyframeTrack(
            'nothing.position',
            [0, 1],
            [0, 0, 0, 1, 1, 1]
          )
        ])
      )
    ).toBeUndefined();
    expect(createClipSampler(root, clip)).toBeDefined();
  });

  for (const [file, name] of [
    ['outdoor.glb', 'ambient'],
    ['whale.glb', 'ambient'],
    // The field item's looping thread (T-330: `loadItemModel` plays it through the sampler, not an `AnimationMixer`).
    ['itempack_g2.glb', 'ambient']
  ] as const) {
    test.skipIf(!existsSync(SHAPES + file))(
      file + ' ' + name + ' poses as the mixer does',
      async () => {
        const bytes = readFileSync(SHAPES + file);
        const loader = new GLTFLoader();
        /** Parses the glb again, for a second copy of the scene. */
        const parse = async () =>
          loader.parseAsync(
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength
            ),
            ''
          );
        const [first, second] = [await parse(), await parse()];
        const clipA = first.animations.find((c) => c.name === name);
        const clipB = second.animations.find((c) => c.name === name);

        expect(clipA).toBeDefined();
        expect(clipB).toBeDefined();

        if (clipA === undefined || clipB === undefined) {
          return;
        }

        const pair = [
          { clip: clipA, root: first.scene },
          { clip: clipB, root: second.scene }
        ];
        let at = 0;
        const times = Array.from(
          { length: 60 },
          (_, i) => (i * clipA.duration) / 17 + 0.001 * i
        );

        expect(
          worstDifference(() => {
            const next = pair[at % 2] ?? { clip: clipA, root: first.scene };

            at += 1;

            return next;
          }, times)
        ).toBeLessThan(1e-9);
      }
    );
  }
});

/**
 * The largest difference of `AnimationMixer` playing `clip` once and holding its last key (the weapon image's action, as
 * `animation-driver.ts` set it up before T-329: `LoopOnce`, `clampWhenFinished`) and {@link createClipPlayer}'s
 * `apply(index, cell, false)`, over `times` seconds, which include times before 0 and after the clip's end.
 */
const weaponWorst = (
  make: () => { clip: AnimationClip; root: Object3D },
  times: readonly number[]
) => {
  const b = make();
  const player = createClipPlayer(b.root);
  const index = player.add(b.clip);

  expect(index).toBeGreaterThanOrEqual(0);

  const cell = new Float64Array(1);
  let worst = 0;

  for (const time of times) {
    // A new mixer per time: a finished `LoopOnce` action disables itself, and the player has no such state.
    const a = make();
    const mixer = new AnimationMixer(a.root);
    const action = mixer.clipAction(a.clip);

    action.setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    action.reset().play();
    mixer.setTime(Math.max(time, 0));

    cell[0] = Math.max(time, 0);
    player.apply(index, cell, false);

    const x = matrices(a.root);
    const y = matrices(b.root);

    expect(y.length).toBe(x.length);

    for (let i = 0; i < x.length; i += 1) {
      worst = Math.max(worst, Math.abs((x[i] ?? 0) - (y[i] ?? 0)));
    }
  }

  return worst;
};

/** A clip of step keys (`InterpolateDiscrete`): a position and a rotation that jump at each key, as the guided missile's do. */
const steps = () => {
  const root = new Group();
  const arm = new Group();

  arm.name = 'arm';
  root.add(arm);

  return {
    clip: new AnimationClip('steps', 1.5, [
      new VectorKeyframeTrack(
        'arm.position',
        [0, 0.5, 1, 1.5],
        [0, 0, 0, 1, 2, 3, -1, 0, 4, 2, 2, 2],
        InterpolateDiscrete
      ),
      new QuaternionKeyframeTrack(
        'arm.quaternion',
        [0, 0.75, 1.5],
        [0, 0, 0, 1, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 1, 0, 0, 0],
        InterpolateDiscrete
      )
    ]),
    root
  };
};

/** Every `weapon.glb` and `player.glb` under the converted shapes. */
const animatedShapes = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((name) => {
        const path = `${dir}/${name}`;

        if (statSync(path).isDirectory()) return animatedShapes(path);

        return name === 'weapon.glb' || name === 'player.glb' ? [path] : [];
      })
    : [];

describe('clip player against the mixer it replaced (T-329)', () => {
  test('a synthetic clip played once holds the same pose as a LoopOnce clamped action', () => {
    const times = [0, 0.05, 0.2, 0.5, 0.9, 1.2, 1.49, 1.5, 1.51, 2, 10];

    expect(weaponWorst(synthetic, times)).toBeLessThan(1e-9);
  });

  test.skipIf(!existsSync(WEAPON))(
    'every clip of the singlecannon weapon shape matches, in time order and across clips',
    async () => {
      const bytes = readFileSync(WEAPON);
      const loader = new GLTFLoader();
      /** Parses a fresh copy of the weapon shape, so each player gets its own clips. */
      const parse = async () =>
        loader.parseAsync(
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ),
          ''
        );
      const probe = await parse();

      expect(probe.animations.length).toBeGreaterThan(0);

      for (const { name } of probe.animations) {
        const times = (() => {
          const length =
            probe.animations.find((c) => c.name === name)?.duration ?? 1;

          return Array.from({ length: 40 }, (_, i) => (i * length * 1.2) / 39);
        })();

        expect(
          weaponWorst(() => {
            // Each call parses afresh, so the mixer and the player each own a scene.
            const loaded = probe;
            const clip = loaded.animations.find((c) => c.name === name);

            if (clip === undefined) {
              throw new Error(name);
            }

            return { clip, root: loaded.scene.clone(true) };
          }, times)
        ).toBeLessThan(1e-9);
      }
    }
  );

  // spec: docs/specs/game/engine/animation.md#mechanics
  test('a clip of step keys holds each key until the next, as the mixer does', () => {
    const times = [0, 0.25, 0.5, 0.74, 0.75, 0.99, 1, 1.4, 1.5, 3];

    expect(weaponWorst(steps, times)).toBeLessThan(1e-9);
  });

  // spec: docs/specs/game/engine/animation.md#tests
  test.skipIf(animatedShapes(`${ROOT}work/converted/data/shapes`).length === 0)(
    'every clip of every converted weapon and player shape matches the mixer, step keys included (no mixer fallback)',
    async () => {
      let clips = 0;

      for (const path of animatedShapes(`${ROOT}work/converted/data/shapes`)) {
        const bytes = readFileSync(path);
        const loaded = await new GLTFLoader().parseAsync(
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ),
          ''
        );

        for (const clip of loaded.animations) {
          const times = Array.from(
            { length: 24 },
            (_, i) => (i * clip.duration * 1.2) / 23
          );
          const worst = weaponWorst(
            () => ({ clip, root: loaded.scene.clone(true) }),
            times
          );

          clips += 1;
          expect(`${path} ${clip.name} ${String(worst < 1e-9)}`).toBe(
            `${path} ${clip.name} true`
          );
        }
      }

      expect(clips).toBeGreaterThan(400);
    },
    600_000
  );
});

/**
 * A weapon shaped like the guided missile's: a `missile` node that `deactivate` hides with step keys (scale 0) and a
 * `base` node that `activate` turns, rotation only, so `activate` has no track on the missile.
 */
const guidedMissileLike = () => {
  const root = new Group();
  const missile = new Group();
  const base = new Group();

  missile.name = 'missile';
  missile.position.set(0, 0.2, 0.5);
  base.name = 'base';
  root.add(missile, base);

  const turn = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 0, 1), 0.5)
    .toArray();
  const deactivate = new AnimationClip('deactivate', 0.067, [
    new VectorKeyframeTrack(
      'missile.scale',
      [0, 0.067],
      [0, 0, 0, 0, 0, 0],
      InterpolateDiscrete
    )
  ]);
  const activate = new AnimationClip('activate', 1, [
    new QuaternionKeyframeTrack(
      'base.quaternion',
      [0, 1],
      [0, 0, 0, 1, ...turn]
    )
  ]);

  return { activate, base, deactivate, missile, root, turn };
};

/** Parses the converted shape at `path` afresh, so each caller owns its scene and clips. */
const parseShape = async (path: string) => {
  const bytes = readFileSync(path);

  return new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    ''
  );
};

// A clip poses from the rest transforms: a node the clip has no track for is at rest, not where the previous clip left it
// (the engine's `animateNodes` starts every frame from the default node transforms, `ts/tsAnimate.cc`). The guided
// missile's `Moving` state plays `Deactivate`, which hides the missile, and `OnIdle` returns to `Activate`, which animates
// rotation only (`script:base/server/weapons/guidedmissile.cs:262-299`): the missile must show again.
// spec: docs/specs/game/engine/animation.md#mechanics
describe('a clip leaves the nodes it does not animate at rest (T-369)', () => {
  test('the guided missile shows again after Deactivate, then Activate', () => {
    const { activate, base, deactivate, missile, root, turn } =
      guidedMissileLike();
    const player = createClipPlayer(root);
    const hide = player.add(deactivate);
    const show = player.add(activate);

    // The player writes each node's local `matrix` itself (`matrixAutoUpdate` is off), so the matrices are read as left.
    player.apply(hide, Float64Array.of(0.067), false);
    expect(new Vector3().setFromMatrixScale(missile.matrix).x).toBe(0);

    player.apply(show, Float64Array.of(1), false);

    const scale = new Vector3().setFromMatrixScale(missile.matrix);
    const position = new Vector3().setFromMatrixPosition(missile.matrix);

    expect(scale.toArray()).toEqual([1, 1, 1]);
    expect(position.x).toBeCloseTo(0);
    expect(position.y).toBeCloseTo(0.2);
    expect(position.z).toBeCloseTo(0.5);
    expect(
      Math.abs(
        new Quaternion()
          .setFromRotationMatrix(base.matrix)
          .dot(new Quaternion().fromArray(turn))
      )
    ).toBeCloseTo(1);
  });

  test.skipIf(!existsSync(GUIDED_MISSILE))(
    'every clip of the converted guided missile poses the same whichever clip played before it',
    async () => {
      const shape = await parseShape(GUIDED_MISSILE);
      const { animations } = shape;

      expect(animations.length).toBeGreaterThan(1);

      for (const before of animations) {
        for (const after of animations) {
          // Each player gets its own copy of the shape at rest: a player takes its nodes' rest transforms when it is made.
          const posed = shape.scene.clone(true);
          const following = createClipPlayer(posed);
          const first = following.add(before);
          const second = following.add(after);

          following.apply(first, Float64Array.of(before.duration), false);
          following.apply(second, Float64Array.of(after.duration / 2), false);

          const played = matrices(posed);
          const alone = shape.scene.clone(true);
          const fresh = createClipPlayer(alone);
          const clip = fresh.add(after);

          fresh.apply(clip, Float64Array.of(after.duration / 2), false);

          const expected = matrices(alone);
          let worst = 0;

          for (let i = 0; i < expected.length; i += 1) {
            worst = Math.max(
              worst,
              Math.abs((played[i] ?? 0) - (expected[i] ?? 0))
            );
          }

          const pair = `${before.name} then ${after.name}`;

          expect(`${pair}: ${String(worst < 1e-9)}`).toBe(`${pair}: true`);
        }
      }
    }
  );
});
