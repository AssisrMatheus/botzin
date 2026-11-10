// T-199: the sun flare adds light to the colour only. The original's blend mode 0 is `GL_SRC_ALPHA, GL_ONE`
// (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc:1785`) and its back buffer is shown opaque; this canvas is
// composited premultiplied, so a flare that also added to the frame's alpha drew its quad as a lighter box wherever the
// sky's fog bans had left the alpha below 1 (iceland's low sun, `work/t-193/frames/iceland.png`).
import { describe, expect, test } from 'bun:test';
import {
  CustomBlending,
  MeshBasicNodeMaterial,
  OneFactor,
  PerspectiveCamera,
  SrcAlphaFactor,
  Texture,
  ZeroFactor
} from 'three/webgpu';

import { createSunFlare, flareHalfSize } from './sun-flare.ts';
import { SUN_FLARE_DISTANCE_FACTOR } from './world-effects.ts';

/** A flare over a fake rule that reports `size` and the sun straight ahead (Torque +Y). */
const flareOf = (size: number) =>
  createSunFlare({
    lightDirection: [0, 0, -1],
    map: new Texture(),
    rule: {
      /** Test double. */
      dispose: () => undefined,
      /** Test double. */
      frame: () => ({
        colour: [0.7, 0.7, 0.7],
        direction: [0, 1, 0],
        localScale: 0,
        rotationDegrees: 0,
        size
      }),
      /** Test double. */
      reset: () => undefined
    },
    visibleDistance: 500
  });

describe('sun flare (T-199)', () => {
  test('blends the colour as GL_SRC_ALPHA, GL_ONE and leaves the frame alpha as it was', () => {
    const flare = flareOf(0.7);
    const { material } = flare.mesh;

    expect(material).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(material.blending).toBe(CustomBlending);
    expect(material.blendSrc).toBe(SrcAlphaFactor);
    expect(material.blendDst).toBe(OneFactor);
    // The alpha term: the destination's alpha, times one, plus nothing from the flare.
    expect(material.blendSrcAlpha).toBe(ZeroFactor);
    expect(material.blendDstAlpha).toBe(OneFactor);
    // Remote flare: depth tested, no depth write, no fog (`fxSunLight.cc:1773-1779`).
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.fog).toBe(false);
    flare.dispose();
  });

  test('keeps the original size rule at any sun elevation and hides a flare of no size', () => {
    const camera = new PerspectiveCamera(90, 4 / 3, 0.1, 6000);
    const flare = flareOf(0.7);

    flare.update(0, { camera, drawingWidth: 1024 });
    expect(flare.describe().halfSize).toBeCloseTo(
      flareHalfSize(500 * SUN_FLARE_DISTANCE_FACTOR, 1024, 0.7),
      6
    );
    expect(flare.describe().visible).toBe(true);
    flare.dispose();

    const none = flareOf(0);

    none.update(0, { camera, drawingWidth: 1024 });
    expect(none.describe().visible).toBe(false);
    none.dispose();
  });
});
