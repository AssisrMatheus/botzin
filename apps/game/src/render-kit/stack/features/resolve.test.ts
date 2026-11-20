// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
import { afterAll, describe, expect, test } from 'bun:test';
import { vec4 } from 'three/tsl';
import { type Node, PerspectiveCamera, RTTNode, Scene } from 'three/webgpu';

import { CLASSIC_RESOLVE, type ResolveSetup } from '../resolve-setup.ts';
import { createResolve } from './resolve.ts';
import { scenePassFeature } from './scene-pass.ts';

// Every `RTTNode` disposed while the test runs, recorded by wrapping the prototype's `dispose`.
const disposed = new Set<unknown>();
const original: (this: RTTNode) => void = Reflect.get(
  RTTNode.prototype,
  'dispose'
);

/** Records the node, then frees it as r187 does. */
function recordedDispose(this: RTTNode) {
  disposed.add(this);
  original.call(this);
}

RTTNode.prototype.dispose = recordedDispose;

// r187 `SMAANode` decodes its two lookup images with `new Image()` (`SMAANode.js:84`); Bun has none, so a stand-in
// that never loads lets the graph build without a page.
const hadImage = 'Image' in globalThis;

if (!hadImage) {
  Reflect.set(
    globalThis,
    'Image',
    /** An image that never loads. */
    class {
      /** Never called: nothing loads. */
      onload: (() => void) | null = null;
      src = '';
    }
  );
}

afterAll(() => {
  RTTNode.prototype.dispose = original;
  if (!hadImage) Reflect.deleteProperty(globalThis, 'Image');
});

/** Every node reachable from `root` through its child nodes. */
const reachable = (root: Node) => {
  const seen = new Set<Node>();
  const stack = [root];

  while (stack.length > 0) {
    const node = stack.pop();

    if (node === undefined || seen.has(node)) continue;
    seen.add(node);
    for (const child of node.getChildren()) stack.push(child);
  }

  return [...seen];
};

/** The setups of every stage the levels and the `aa.kind` enum build. */
const SETUPS: Record<string, ResolveSetup> = {
  fsr1: { ...CLASSIC_RESOLVE, upscale: 'fsr1' },
  'fsr1+smaa': { ...CLASSIC_RESOLVE, kind: 'smaa', upscale: 'fsr1' },
  fxaa: { ...CLASSIC_RESOLVE, kind: 'fxaa' },
  smaa: { ...CLASSIC_RESOLVE, kind: 'smaa' },
  taau: { ...CLASSIC_RESOLVE, kind: 'taau', msaaSamples: 0, scaleMode: 'auto' },
  traa: { ...CLASSIC_RESOLVE, kind: 'traa', msaaSamples: 0 }
};

describe('the resolve stage frees every target it builds (T-456 attempt 2)', () => {
  for (const [name, setup] of Object.entries(SETUPS)) {
    test(`${name}: every render-target node in its graph is released on a rebuild and on dispose`, () => {
      const camera = new PerspectiveCamera();
      const pass = scenePassFeature.create(
        { camera, scene: new Scene() },
        { msaaSamples: setup.msaaSamples, velocity: true }
      );
      const resolve = createResolve(
        {
          camera,
          /** The test's scene pass. */
          scenePass: () => pass.scenePass
        },
        setup
      );
      const input = pass.scenePass as unknown as Node;
      const first = reachable(resolve.stage.build(input)).filter(
        (node) => node instanceof RTTNode
      );

      // A new input (another stage before the slot) builds new nodes and frees the old ones.
      const second = reachable(
        resolve.stage.build(vec4(input as Node<'vec4'>))
      ).filter((node) => node instanceof RTTNode);

      expect(first.filter((node) => !disposed.has(node))).toEqual([]);
      resolve.dispose();
      expect(second.filter((node) => !disposed.has(node))).toEqual([]);
      expect(resolve.ownedResources()).toBe(0);
      pass.dispose();
    });
  }
});
