// The match's warm-up queue (T-552): uploads and compiles one entry at a time, keeps its instances, and survives failures.
import { describe, expect, test } from 'bun:test';
import { Group, Mesh, MeshBasicMaterial, Texture } from 'three/webgpu';

import { createWarmUpQueue, texturesUnder } from './warm-up-queue.ts';

/** A group holding one mesh whose material samples `map` (and `alphaMap` when given). */
const shapeOf = (map: Texture, alphaMap?: Texture) => {
  const material = new MeshBasicMaterial({ map });

  if (alphaMap !== undefined) material.alphaMap = alphaMap;

  const root = new Group();

  root.add(new Mesh(undefined, material));

  return root;
};

/** A promise and its resolver. */
const gate = () => {
  let release: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    /** Lets the held compile end. */
    open: () => {
      release?.();
    },
    promise
  };
};

// spec: docs/specs/game/engine/shader-warm-up.md#the-queue
describe('the warm-up queue', () => {
  test('finds every texture a shape samples', () => {
    const map = new Texture();
    const alpha = new Texture();

    expect([...texturesUnder(shapeOf(map, alpha))]).toEqual([map, alpha]);
  });

  test('uploads each texture once, then compiles, one entry at a time in registration order', async () => {
    const calls: string[] = [];
    const first = gate();
    const shared = new Texture();

    shared.name = 'shared';
    const own = new Texture();

    own.name = 'own';
    const queue = createWarmUpQueue({
      /** Holds the first compile until the test opens it. */
      compile: async (object) => {
        calls.push(`compile ${object.name}`);
        if (object.name === 'a') await first.promise;
      },
      /** Records the upload. */
      initTexture: (texture) => {
        calls.push(`upload ${texture.name}`);
      }
    });
    const a = shapeOf(shared);
    const b = shapeOf(shared, own);

    a.name = 'a';
    b.name = 'b';
    const doneA = queue.register(a);
    const doneB = queue.register(b);

    await Promise.resolve();
    expect(queue.pending()).toBe(2);
    expect(calls).toEqual(['upload shared', 'compile a']);
    first.open();
    await doneA;
    await doneB;
    expect(calls).toEqual([
      'upload shared',
      'compile a',
      'upload own',
      'compile b'
    ]);
    expect(queue.pending()).toBe(0);
  });

  test('a failed compile resolves its entry and the next one still runs', async () => {
    const compiled: string[] = [];
    const queue = createWarmUpQueue({
      /** Fails for `bad`. */
      compile: (object) => {
        if (object.name === 'bad') return Promise.reject(new Error('lost'));
        compiled.push(object.name);

        return Promise.resolve();
      },
      /** Throws for every upload of `bad`'s texture. */
      initTexture: (texture) => {
        if (texture.name === 'broken') throw new Error('upload failed');
      }
    });
    const broken = new Texture();

    broken.name = 'broken';
    const bad = shapeOf(broken);
    const good = shapeOf(new Texture());

    bad.name = 'bad';
    good.name = 'good';
    await queue.register(bad);
    await queue.register(good);
    expect(compiled).toEqual(['good']);
  });

  test('keeps its instances until disposed, then tells the renderer their meshes are gone', async () => {
    const queue = createWarmUpQueue({
      /** Uploads nothing. */
      initTexture: () => undefined
    });
    const root = shapeOf(new Texture());
    let disposed = 0;

    root.traverse((node) => {
      node.addEventListener('dispose', () => {
        disposed += 1;
      });
    });
    await queue.register(root);
    expect(queue.kept()).toEqual([root]);
    expect(disposed).toBe(0);
    queue.dispose();
    expect(disposed).toBe(1);
    expect(queue.kept()).toEqual([]);
    await queue.register(shapeOf(new Texture()));
    expect(queue.kept()).toEqual([]);
  });
  // T-552: the loading screen waits for the queue to drain (owner 2026-12-04).
  test('drained resolves once every entry registered so far is done, failed ones too', async () => {
    const order: string[] = [];
    const queue = createWarmUpQueue({
      /** Fails the second compile, after recording it. */
      compile: (object) => {
        order.push(object.name);

        return object.name === 'b'
          ? Promise.reject(new Error('compile failed'))
          : Promise.resolve();
      },
      /** Uploads nothing. */
      initTexture: () => undefined
    });
    const a = shapeOf(new Texture());
    const b = shapeOf(new Texture());

    a.name = 'a';
    b.name = 'b';
    void queue.register(a);
    void queue.register(b);
    await queue.drained();
    expect(order).toEqual(['a', 'b']);
    expect(queue.pending()).toBe(0);
  });
});
