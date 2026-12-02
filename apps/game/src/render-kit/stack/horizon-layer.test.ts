// T-517 Part I: the horizon layer takes its colour and profile from the original's per-map sky (the mission's
// `fogColor` and the fog bans of its `visibleDistance` and fog volumes), the Modern fog and the cloud dome draw it, and
// the Classic bans give way to it while the Modern fog draws.
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
import { describe, expect, test } from 'bun:test';
import { setCurrentStack } from 'three/tsl';
import {
  AdditiveBlending,
  Color,
  type Material,
  type Mesh,
  MeshBasicNodeMaterial,
  type Node,
  StackNode,
  StorageTexture,
  Texture,
  Vector3
} from 'three/webgpu';

import {
  createCloudDome,
  createCloudUniforms
} from './features/clouds/clouds-dome.ts';
import { banFog } from './features/clouds/clouds-math.ts';
import {
  HORIZON_LAYER,
  HORIZON_SKY,
  horizonBandAt,
  horizonFarShare,
  setHorizonRamp
} from './horizon-layer.ts';
import {
  type MutableSkyBans,
  skyBansInto,
  skyBox,
  type SkyFogVolume
} from './sky-state.ts';
import { createSky, realFogColor } from './sky.ts';
import {
  createLayerFogUniforms,
  layerFogNode,
  markModernFog,
  modernFogMarkOf
} from './world-fog-layers-node.ts';

/** A fog volume of a mission's `fogVolumeN = "visibleDistance minHeight maxHeight"`, whole (percentage 1). */
const volume = (
  visibleDistance: number,
  minHeight: number,
  maxHeight: number
): SkyFogVolume => ({ maxHeight, minHeight, percentage: 1, visibleDistance });

/**
 * The seven sinks' skies from their missions (`originals/scripts/*` `<map>.mis` `Sky`: `fogColor`, `visibleDistance`,
 * the live `fogVolume1..3`) and a camera height inside and above the volumes.
 */
const MAPS = [
  {
    fog: [0.82, 0.82, 0.82],
    name: 'world_1',
    visible: 500,
    volumes: [volume(300, 0, 71)]
  },
  {
    fog: [0, 0.5, 1],
    name: 'world_3',
    visible: 1000,
    volumes: [volume(100, 0, 75), volume(300, 150, 150), volume(300, 150, 150)]
  },
  {
    fog: [0.65, 0.337, 0],
    name: 'world_4',
    visible: 500,
    volumes: [volume(20, 190, 197)]
  },
  {
    fog: [0.67, 0.53, 0.28],
    name: 'world_5',
    visible: 500,
    volumes: [volume(300, 0, 5)]
  },
  {
    fog: [0.4, 0.4, 0.5],
    name: 'swamp',
    visible: 500,
    volumes: [volume(15, 10, 41)]
  },
  {
    fog: [0.4, 0.7, 0.4],
    name: 'metalworld_2',
    visible: 1200,
    volumes: [volume(100, 0, 20), volume(200, 20, 40), volume(100, 40, 60)]
  },
  {
    fog: [0.82, 0.82, 0.82],
    name: 'iceland',
    visible: 500,
    volumes: [volume(300, 0, 71)]
  }
] as const;

/** A sky over blank faces for a map's mission values. */
const skyOf = (map: (typeof MAPS)[number]) =>
  createSky({
    faces: [
      new Texture(),
      new Texture(),
      new Texture(),
      new Texture(),
      new Texture()
    ],
    fog: map.fog,
    params: { fogVolumes: map.volumes, visibleDistance: map.visible },
    textureSize: 512
  });

/**
 * A node's direct inputs. A `Fn` call's body is run with `builder` (r187 `ShaderCallNodeInternal` hands a one-parameter
 * body the builder), and an `If` branch's function (a `ShaderNodeInternal` kept unrun until a build) is run too.
 */
const childrenOf = (node: Node, builder: unknown): Node[] => {
  const found: Node[] = [];
  const holder = node as unknown as {
    jsFunc?: (input: unknown) => unknown;
    shaderNode?: { jsFunc?: (input: unknown) => unknown };
  };
  const body = holder.shaderNode?.jsFunc ?? holder.jsFunc;

  if (typeof body === 'function') {
    try {
      const result = body(builder);

      if (result !== null && typeof result === 'object')
        found.push(result as Node);
    } catch {
      // A body that needs a real build (an accessor's own build step) holds nothing this test looks for.
    }
  }

  const children = (node as unknown as { getChildren?: () => Iterable<Node> })
    .getChildren;

  if (typeof children === 'function') found.push(...children.call(node));

  return found;
};

/**
 * Whether `target` is reachable from `root`, or from the statements the `Fn` bodies pushed onto the current stack while
 * the walk ran them (an `If` body lives there, not under the returned node).
 */
const reaches = (root: Node, target: object, builder: unknown) => {
  const stack = new StackNode();

  setCurrentStack(stack);

  try {
    const seen = new Set<object>();
    const pending: Node[] = [root];
    let statements = 0;

    for (;;) {
      while (pending.length > 0) {
        const node = pending.pop();

        if (node === undefined || seen.has(node)) continue;
        if (node === target) return true;
        seen.add(node);
        pending.push(...childrenOf(node, builder));
      }

      const nodes = (stack as unknown as { nodes: Node[] }).nodes;

      if (nodes.length === statements) return false;
      pending.push(...nodes.slice(statements));
      statements = nodes.length;
    }
  } finally {
    setCurrentStack(null);
  }
};

describe('the horizon layer source (T-517 Part I)', () => {
  test("each map's layer colour is its mission's fog colour, the bans' own colour object", () => {
    for (const map of MAPS) {
      const sky = skyOf(map);

      expect(HORIZON_LAYER.colour.value).toBe(sky.banColor.value);
      expect(HORIZON_LAYER.colour.value.equals(realFogColor(map.fog))).toBe(
        true
      );
      sky.dispose();
    }
  });

  test("each map's profile is its mission's fog bans at the camera's height", () => {
    const scratch: MutableSkyBans = {
      alphaLower: 0,
      alphaUpper: 0,
      depthInFog: 0,
      drawBans: false,
      drawBox: false,
      lower: 0,
      upper: 0
    };

    for (const map of MAPS) {
      const sky = skyOf(map);
      const params = { fogVolumes: map.volumes, visibleDistance: map.visible };
      const { half, sphereHeight } = skyBox(map.visible);

      for (const height of [2, 30, 120, 400]) {
        sky.follow({ x: 0, y: height, z: 0 });
        const bans = skyBansInto(params, { y: height }, scratch);
        const written = HORIZON_LAYER.bans.value;

        expect(written.x).toBeCloseTo(bans.lower, 3);
        expect(written.y).toBeCloseTo(bans.upper, 3);
        expect(written.z).toBeCloseTo(bans.alphaLower, 6);
        expect(written.w).toBeCloseTo(bans.alphaUpper, 6);
        expect(HORIZON_LAYER.box.value.x).toBeCloseTo(half, 3);
        expect(HORIZON_LAYER.box.value.y).toBeCloseTo(sphereHeight, 3);
      }

      sky.dispose();
      // A disposed sky leaves no profile behind: the next map's sky writes its own.
      expect(HORIZON_LAYER.bans.value.y).toBe(0);
    }
  });

  test("the profile is the bans' own, stretched by the falloff above the lower ban", () => {
    const bans = { alphaLower: 0.4, alphaUpper: 0, lower: 10, upper: 60 };

    for (const h of [-50, 0, 10, 35, 60, 200, 500]) {
      expect(horizonBandAt(h, bans, 500)).toBe(banFog(h, bans, 500));
    }
    // Falloff 2: the band reaches twice as high above the lower ban.
    expect(horizonBandAt(60, bans, 500, 2)).toBeCloseTo(
      banFog(35, bans, 500),
      12
    );
    expect(horizonBandAt(5, bans, 500, 2)).toBe(1);
  });

  test("geometry takes it by the original's linear fog ramp", () => {
    expect(horizonFarShare(100, 200, 500)).toBe(0);
    expect(horizonFarShare(350, 200, 500)).toBeCloseTo(0.5, 12);
    expect(horizonFarShare(900, 200, 500)).toBe(1);
  });

  test('the Classic bans give way to the layer while the Modern fog draws', () => {
    const sky = skyOf(MAPS[0]);
    const bans = sky.group.getObjectByName('sky:bans') as Mesh | undefined;

    expect(bans).toBeDefined();
    expect(modernFogMarkOf(bans?.material as Material)).toBe('classic-only');
    sky.dispose();
  });

  test('the Classic bans hide while the Modern sky draws the layer on screen', () => {
    const sky = skyOf(MAPS[0]);
    const bans = sky.group.getObjectByName('sky:bans') as Mesh;
    const camera = { x: 0, y: 2, z: 0 };

    sky.follow(camera);
    expect(bans.visible).toBe(true);
    HORIZON_SKY.drawn = true;
    sky.follow(camera);
    expect(bans.visible).toBe(false);
    HORIZON_SKY.drawn = false;
    sky.follow(camera);
    expect(bans.visible).toBe(true);
    sky.dispose();
  });
});

describe('the horizon layer is drawn (mutation guard, T-517 Part I)', () => {
  const fog = createLayerFogUniforms();
  const sun = { color: new Color(1, 1, 1), position: new Vector3(0, 1, 0) };
  const node = layerFogNode(fog, sun, 'closed-form', 1);

  setHorizonRamp(200, 500);

  test('the fog node mixes the layer over geometry and the sky', () => {
    const geometry = new MeshBasicNodeMaterial();
    const sky = markModernFog(new MeshBasicNodeMaterial(), 'sky');

    expect(reaches(node, HORIZON_LAYER.bans, { material: geometry })).toBe(
      true
    );
    expect(reaches(node, HORIZON_LAYER.ramp, { material: geometry })).toBe(
      true
    );
    expect(reaches(node, HORIZON_LAYER.bans, { material: sky })).toBe(true);
    expect(reaches(node, HORIZON_LAYER.colour, { material: sky })).toBe(true);
  });

  test('additive materials take no layer colour', () => {
    const additive = new MeshBasicNodeMaterial();

    additive.blending = AdditiveBlending;
    expect(reaches(node, HORIZON_LAYER.colour, { material: additive })).toBe(
      false
    );
  });

  test('the cloud dome fades its clouds into the same layer', () => {
    const map = new StorageTexture(4, 4);
    const dome = createCloudDome(map, 'layer', createCloudUniforms());
    const { colorNode, opacityNode } = dome.mesh.material;

    expect(opacityNode).not.toBeNull();
    expect(colorNode).not.toBeNull();
    if (opacityNode === null || colorNode === null) return;
    expect(reaches(opacityNode, HORIZON_LAYER.bans, [])).toBe(true);
    expect(reaches(colorNode, HORIZON_LAYER.colour, [])).toBe(true);
    dome.dispose();
    map.dispose();
  });
});
