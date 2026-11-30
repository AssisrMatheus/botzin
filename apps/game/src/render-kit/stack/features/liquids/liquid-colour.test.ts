import { describe, expect, test } from 'bun:test';
import { float, uniform, vec3 } from 'three/tsl';
import {
  DataTexture,
  FloatType,
  type Node,
  RedFormat,
  StorageTexture,
  Vector2
} from 'three/webgpu';

import type {
  LiquidClassicNodes,
  LiquidKind
} from '../../../world/liquid-surface.ts';

import { liquidPlan, liquidSetupOf } from './liquid-params.ts';
import {
  createLiquidUniforms,
  createSurfaceHook
} from './liquid-surface-nodes.ts';

/** A node's direct inputs (r187 `Node.getChildren`, which yields the child nodes, arrays included). */
const childrenOf = (node: Node): Node[] => {
  const found: Node[] = [];
  const shader = (
    node as unknown as {
      shaderNode?: { jsFunc?: (inputs: unknown) => unknown };
    }
  ).shaderNode;

  // A `Fn` call keeps its body as a function until a build runs it: run it here to reach the nodes it returns. A body
  // that needs a builder (an accessor such as `positionWorld`) throws outside a build; it holds no Classic node.
  if (typeof shader?.jsFunc === 'function') {
    try {
      const body = shader.jsFunc([]);

      if (body !== null && typeof body === 'object') found.push(body as Node);
    } catch {
      return found;
    }
  }

  for (const child of (
    node as unknown as { getChildren: () => Iterable<Node> }
  ).getChildren()) {
    found.push(child);
  }

  return found;
};

/** Whether `target` is reachable from `root` through node inputs. */
const reaches = (root: Node, target: Node) => {
  const seen = new Set<Node>();
  const stack: Node[] = [root];

  while (stack.length > 0) {
    const node = stack.pop();

    if (node === undefined || seen.has(node)) continue;
    if (node === target) return true;
    seen.add(node);
    stack.push(...childrenOf(node));
  }

  return false;
};

/** The Classic nodes a hook builds on, each a distinct stand-in; `ownHaze` hands back its own stand-ins and counts calls. */
const classicNodes = () => {
  const hazed = {
    coverage: uniform(0.8),
    haze: uniform(0.1),
    premultiplied: uniform(vec3(0.25, 0.35, 0.45))
  };
  const calls = { ownHaze: 0 };
  const nodes: LiquidClassicNodes = {
    coverage: uniform(0.75),
    eyeAbove: uniform(1),
    fogLinear: vec3(0.5, 0.5, 0.5),
    haze: float(0),
    /** Counts the calls and returns the hazed stand-in. */
    ownHaze: () => {
      calls.ownHaze += 1;

      return hazed;
    },
    position: vec3(0, 0, 0),
    premultiplied: uniform(vec3(0.2, 0.3, 0.4)),
    surface: vec3(0.3, 0.4, 0.5)
  };

  return { calls, hazed, nodes };
};

/** A hook of one liquid kind at the `low` level (no cascades, ripples or grid), or at `medium` with the foam pattern. */
const hookOf = (
  kind: LiquidKind,
  pattern?: StorageTexture,
  foam = pattern !== undefined
) => {
  const bed = new DataTexture(new Float32Array(4), 2, 2, RedFormat, FloatType);
  const plan = liquidPlan(
    liquidSetupOf({
      'liquids.acidLava': 'modern',
      'water.fftSize': 64,
      'water.gridQuads': null,
      'water.level': pattern === undefined ? 'low' : 'medium',
      'water.rippleWindow': 0,
      'water.waveCascades': 0
    }),
    foam
  );

  return createSurfaceHook(
    {
      bedHeight: undefined,
      flow: { angle: 0, rate: 0 },
      kind,
      name: 'Water',
      region: { sizeX: 512, sizeY: 512, x0: 0, y0: 0 },
      /** Unused by the colour node. */
      setLiquid: () => undefined,
      shoreDepth: 1,
      surfaceY: 0,
      waveAmplitude: 1,
      wrapsPeriod: false
    },
    {
      bed,
      cascades: undefined,
      drift: uniform(new Vector2()),
      ...(pattern === undefined ? {} : { pattern }),
      plan,
      ripples: undefined,
      u: createLiquidUniforms()
    }
  );
};

// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
// spec: docs/modern-rendering/water.md#the-liquid-surface-keeps-the-originals-haze-t-517-part-h
describe('the Modern liquid colour is the Classic surface with the original haze (T-517 Parts G and H)', () => {
  for (const kind of ['water', 'acid', 'lava'] as const) {
    test(`${kind}: the colour node reads the Classic surface and coverage after the original's haze pass`, () => {
      const { calls, hazed, nodes } = classicNodes();
      const colour = hookOf(kind).colour(nodes, undefined);

      expect(reaches(colour, hazed.premultiplied)).toBe(true);
      expect(reaches(colour, hazed.coverage)).toBe(true);
      expect(calls.ownHaze).toBeGreaterThan(0);
      // The held Classic haze (0 under the Modern fog) is not what fogs a Modern surface.
      expect(reaches(colour, nodes.premultiplied)).toBe(false);
    });
  }
});

// spec: docs/modern-rendering/water.md#foam-behind-a-lever-t-517-part-h
describe('the T-482 foam is behind the liquids.foam lever (T-517 Part H)', () => {
  test('off (the default): the colour node never reads a foam pattern', () => {
    const pattern = new StorageTexture(4, 4);
    const { nodes } = classicNodes();
    // The lever off: a pattern handed in is not read, so the default frame has no foam node at all.
    const colour = hookOf('water', pattern, false).colour(nodes, undefined);
    let read = false;
    const seen = new Set<Node>();
    const stack: Node[] = [colour];

    while (stack.length > 0 && !read) {
      const node = stack.pop();

      if (node === undefined || seen.has(node)) continue;
      seen.add(node);
      read = (node as unknown as { value?: unknown }).value === pattern;
      stack.push(...childrenOf(node));
    }

    expect(read).toBe(false);
  });

  test('on: the water colour node builds and reads the foam pattern', () => {
    const pattern = new StorageTexture(4, 4);
    const { nodes } = classicNodes();
    const colour = hookOf('water', pattern).colour(nodes, undefined);
    let read = false;
    const seen = new Set<Node>();
    const stack: Node[] = [colour];

    while (stack.length > 0 && !read) {
      const node = stack.pop();

      if (node === undefined || seen.has(node)) continue;
      seen.add(node);
      read = (node as unknown as { value?: unknown }).value === pattern;
      stack.push(...childrenOf(node));
    }

    expect(read).toBe(true);
  });
});
