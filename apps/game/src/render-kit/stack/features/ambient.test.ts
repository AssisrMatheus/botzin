// spec: docs/modern-rendering/ambient-occlusion.md#as-built-t-458
import { expect, spyOn, test } from 'bun:test';
import SSAONode from 'three/addons/tsl/display/SSAONode.js';
import { texture } from 'three/tsl';
import {
  type Node,
  NodeFrame,
  PerspectiveCamera,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import { WORLD_1_SUN } from '../../world/world-environment.ts';
import { createSceneLighting } from '../scene-lighting.ts';
import { AMBIENT_IDS, createAmbient } from './ambient.ts';

test('opaque materials read the AO target while the controller runs SSAO once per renderer frame', () => {
  const renderer = {} as WebGPURenderer;
  const lighting = createSceneLighting(renderer, WORLD_1_SUN);
  const input = texture(new Texture());
  const draw = spyOn(SSAONode.prototype, 'updateBefore').mockImplementation(
    () => undefined
  );
  let readAo:
    | ((input: null, builder: { material: { transparent: boolean } }) => Node)
    | undefined;
  const ambient = createAmbient({
    /** Keep the actual lighting hook the material builder receives. */
    addLighting: ({ context, id }) => {
      if (id === AMBIENT_IDS.ao) readAo = context.getAO as typeof readAo;
      return undefined;
    },
    camera: new PerspectiveCamera(),
    /** The test supplies depth and normal textures and no sky SH. */
    input: (name) => (name === 'skySH' ? new Error('no sky SH') : input),
    lighting,
    /** Discard the hook on teardown. */
    removeLighting: () => undefined,
    renderer
  });

  try {
    expect(
      ambient.set({
        ao: { kind: 'ssao', multiBounce: false, samples: 8, scale: 0.5 },
        model: 'hemisphere',
        probes: null,
        skyVisibility: null,
        staticSun: false,
        staticSunNear: null
      })
    ).toBeUndefined();
    const frame = new NodeFrame();
    frame.renderer = renderer;
    frame.update();
    let sample: Node | undefined;
    readAo?.(null, { material: { transparent: false } }).traverse((node) => {
      if (
        'value' in node &&
        node.value instanceof Texture &&
        node.value.name === 'SSAONode.AO'
      )
        sample = node;
      expect(node).not.toBeInstanceOf(SSAONode);
    });
    if (sample === undefined)
      throw new Error('AO target is missing from the material');
    frame.updateBeforeNode(sample);
    frame.updateBeforeNode(sample);
    frame.update();
    frame.updateBeforeNode(sample);
    expect(draw).toHaveBeenCalledTimes(2);
  } finally {
    draw.mockRestore();
    ambient.dispose();
    lighting.dispose();
    input.value.dispose();
  }
});
