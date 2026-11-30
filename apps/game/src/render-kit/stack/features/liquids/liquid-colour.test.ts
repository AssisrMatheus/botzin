import { describe, expect, test } from 'bun:test';
import { float, uniform, vec3 } from 'three/tsl';
import {
  DataTexture,
  FloatType,
  type Node,
  RedFormat,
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

/** The Classic nodes a hook builds on, each a distinct stand-in. */
const classicNodes = (): LiquidClassicNodes => ({
  coverage: uniform(0.75),
  eyeAbove: uniform(1),
  fogLinear: vec3(0.5, 0.5, 0.5),
  haze: float(0),
  position: vec3(0, 0, 0),
  premultiplied: uniform(vec3(0.2, 0.3, 0.4)),
  surface: vec3(0.3, 0.4, 0.5)
});

/** A hook of one liquid kind at the `low` level (no cascades, ripples or grid). */
const hookOf = (kind: LiquidKind) => {
  const bed = new DataTexture(new Float32Array(4), 2, 2, RedFormat, FloatType);
  const plan = liquidPlan(
    liquidSetupOf({
      'liquids.acidLava': 'modern',
      'water.fftSize': 64,
      'water.gridQuads': null,
      'water.level': 'low',
      'water.rippleWindow': 0,
      'water.waveCascades': 0
    })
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
      plan,
      ripples: undefined,
      u: createLiquidUniforms()
    }
  );
};

// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
describe('the Modern liquid colour is built from the Classic surface (T-517 Part G)', () => {
  for (const kind of ['water', 'acid', 'lava'] as const) {
    test(`${kind}: the colour node reads the Classic premultiplied surface and its coverage`, () => {
      const classic = classicNodes();
      const colour = hookOf(kind).colour(classic, undefined);

      expect(reaches(colour, classic.premultiplied)).toBe(true);
      expect(reaches(colour, classic.coverage)).toBe(true);
    });
  }
});
