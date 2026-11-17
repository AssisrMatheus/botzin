// The clip sampler against `AnimationMixer` (T-329): the same pose at every time, on a synthetic clip and on the converted
// `outdoor.glb` and `whale.glb` clips the scene objects play.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  AnimationClip,
  AnimationMixer,
  Group,
  InterpolateDiscrete,
  LoopOnce,
  type Object3D,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack
} from 'three/webgpu';

import { createClipPlayer, createClipSampler } from './clip-sampler.ts';

const ROOT = new URL('../../../../', import.meta.url).pathname;
const SHAPES = ROOT + 'work/converted/data/shapes/scene/';
const WEAPON =
  ROOT + 'work/converted/data/shapes/weapons/singlecannon/weapon.glb';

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

  test('refuses a clip with another interpolation, and a track of a node it cannot find', () => {
    const { clip, root } = synthetic();
    const track = new VectorKeyframeTrack(
      'arm.position',
      [0, 1],
      [0, 0, 0, 1, 1, 1],
      InterpolateDiscrete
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
 * `bot-animator.ts` set it up before T-329: `LoopOnce`, `clampWhenFinished`) and {@link createClipPlayer}'s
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
});
