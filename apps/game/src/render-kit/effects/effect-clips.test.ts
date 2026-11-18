// The effect shapes' clips played by `createClipPlayer` against the `AnimationMixer` code `singlecannon-effects.ts` used
// before T-328: the shockwave and sphere `ambient` clip (`LoopOnce`, clamped, `time` set, `update(0)`) and the projectile's
// `activate` then `maintain` clips (`Projectile::advanceTime`). Same poses to 1e-9 on the converted shapes.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  type AnimationClip,
  AnimationMixer,
  LoopOnce,
  type Object3D
} from 'three/webgpu';

import { createEffectClips } from './effect-clips.ts';

const ROOT = new URL('../../../../../', import.meta.url).pathname;
const SHAPES = ROOT + 'work/converted/data/shapes/';
const PROJECTILE = SHAPES + 'weapons/singlecannon/projectile.glb';
const SHOCKWAVE = SHAPES + 'particles/shockwave.glb';
const SPHERE = SHAPES + 'particles/sphere.glb';

/** Parses a converted shape the way `loadEffectShape` leaves it: tracks of removed nodes dropped. */
const parse = async (path: string) => {
  const bytes = readFileSync(path);
  const gltf = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    ''
  );
  const dropped: Object3D[] = [];

  // `loadEffectShape` keeps only the visual detail: a collision or lower detail node is removed.
  gltf.scene.traverse((node) => {
    const { role } = node.userData as { role?: unknown };

    if (role !== undefined && role !== 'visual') {
      dropped.push(node);
    }
  });
  for (const node of dropped) {
    node.removeFromParent();
  }

  const present = new Set<string>();

  gltf.scene.traverse((node) => {
    present.add(node.name);
  });
  for (const animation of gltf.animations) {
    animation.tracks = animation.tracks.filter((track) =>
      present.has(track.name.slice(0, track.name.lastIndexOf('.')))
    );
  }

  return gltf;
};

/** Every node's local matrix after the world matrices are updated. */
const matrices = (root: Object3D) => {
  root.updateMatrixWorld(true);

  const out: number[] = [];

  root.traverse((node) => {
    out.push(...node.matrix.elements);
  });

  return out;
};

/** The largest element difference of two scenes' matrices. */
const difference = (a: Object3D, b: Object3D) => {
  const x = matrices(a);
  const y = matrices(b);

  expect(y.length).toBe(x.length);

  let worst = 0;

  for (let i = 0; i < x.length; i += 1) {
    worst = Math.max(worst, Math.abs((x[i] ?? 0) - (y[i] ?? 0)));
  }

  return worst;
};

/** The clip by name, case-insensitively (`EffectShape.clip`). */
const find = (clips: AnimationClip[], name: string) =>
  clips.find((clip) => clip.name.toLowerCase() === name);

describe('effect shape clips without AnimationMixer (T-328)', () => {
  for (const [label, path] of [
    ['shockwave', SHOCKWAVE],
    ['sphere', SPHERE]
  ] as const) {
    test.skipIf(!existsSync(path))(
      'the ' +
        label +
        ' ambient clip held by time matches the LoopOnce clamped action',
      async () => {
        const gltf = await parse(path);
        const clip = find(gltf.animations, 'ambient');

        expect(clip).toBeDefined();
        if (clip === undefined) {
          return;
        }

        const own = gltf.scene.clone(true);
        const player = createEffectClips(own);
        const index = player.add(clip);

        expect(index).toBeGreaterThanOrEqual(0);

        const cell = new Float64Array(1);
        let worst = 0;

        for (let step = 0; step <= 60; step += 1) {
          const seconds = Math.min(clip.duration, (clip.duration * step) / 50);
          // The mixer of the old `placeShockwave`: a clamped `LoopOnce` action paused, its `time` set, `update(0)`.
          const reference = gltf.scene.clone(true);
          const mixer = new AnimationMixer(reference);
          const action = mixer.clipAction(clip);

          action.setLoop(LoopOnce, 1);
          action.clampWhenFinished = true;
          action.play();
          action.paused = true;
          action.time = seconds;
          mixer.update(0);
          cell[0] = seconds;
          player.apply(index, cell, false);
          worst = Math.max(worst, difference(reference, own));
        }

        expect(worst).toBeLessThan(1e-9);

        // The step track hides the mesh at the clip's last key, and shows it again before.
        cell[0] = clip.duration;
        player.apply(index, cell, false);

        let hidden = 0;

        own.traverse((node) => {
          if (node.scale.x === 0 && node.scale.y === 0) {
            hidden += 1;
          }
        });
        expect(hidden).toBe(1);
        cell[0] = 0;
        player.apply(index, cell, false);
        own.traverse((node) => {
          expect(node.scale.x).not.toBe(0);
        });
      }
    );
  }

  test.skipIf(!existsSync(PROJECTILE))(
    'the projectile activate then maintain clips match the paused mixer actions over a flight',
    async () => {
      const gltf = await parse(PROJECTILE);
      const activate = find(gltf.animations, 'activate');
      const maintain = find(gltf.animations, 'maintain');

      expect(activate).toBeDefined();
      expect(maintain).toBeDefined();
      if (activate === undefined || maintain === undefined) {
        return;
      }

      const reference = gltf.scene.clone(true);
      const own = gltf.scene.clone(true);
      const mixer = new AnimationMixer(reference);
      const player = createEffectClips(own);
      const activateIndex = player.add(activate);
      const maintainIndex = player.add(maintain);

      expect(activateIndex).toBeGreaterThanOrEqual(0);
      expect(maintainIndex).toBeGreaterThanOrEqual(0);

      const cell = new Float64Array(1);
      const activateAction = mixer.clipAction(activate);
      const maintainAction = mixer.clipAction(maintain);
      let seconds = 0;
      let worst = 0;

      // `acquireProjectile`.
      maintainAction.stop();
      activateAction.reset().play();
      activateAction.paused = true;
      mixer.update(0);
      cell[0] = 0;
      player.apply(activateIndex, cell, true);
      worst = Math.max(worst, difference(reference, own));

      // `advance` with frames of 16 and 33 ms, long past the activate clip's end and several maintain loops.
      for (let frame = 0; frame < 400; frame += 1) {
        const dt = (frame % 3 === 0 ? 33 : 16) / 1000;

        if (seconds + dt < activate.duration) {
          seconds += dt;
          activateAction.paused = true;
          activateAction.time = seconds;
          cell[0] = seconds;
          player.apply(activateIndex, cell, true);
        } else {
          activateAction.stop();
          maintainAction.play();
          maintainAction.paused = true;
          seconds += dt;
          maintainAction.time =
            (seconds - activate.duration) % maintain.duration;
          cell[0] = (seconds - activate.duration) % maintain.duration;
          player.apply(maintainIndex, cell, true);
        }
        mixer.update(0);
        worst = Math.max(worst, difference(reference, own));
      }

      expect(seconds).toBeGreaterThan(
        activate.duration + 2 * maintain.duration
      );
      expect(worst).toBeLessThan(1e-9);
    }
  );
});
