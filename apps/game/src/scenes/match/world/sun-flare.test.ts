// T-199: the sun flare adds light to the colour only. The original's blend mode 0 is `GL_SRC_ALPHA, GL_ONE`
// (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc:1785`) and its back buffer is shown opaque; this canvas is
// composited premultiplied, so a flare that also added to the frame's alpha drew its quad as a lighter box wherever the
// sky's fog bans had left the alpha below 1 (iceland's low sun, `work/t-193/frames/iceland.png`).
import { describe, expect, test } from 'bun:test';
import {
  MeshBasicNodeMaterial,
  NoBlending,
  PerspectiveCamera,
  Texture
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
  test('adds the colour in the shader and leaves the frame alpha as it was', () => {
    const flare = flareOf(0.7);
    const { material } = flare.mesh;

    expect(material).toBeInstanceOf(MeshBasicNodeMaterial);
    // T-217: `GL_SRC_ALPHA, GL_ONE` on encoded bytes is done in the material (frame read), so no fixed-function blend runs
    // and the frame's alpha (T-199) is written back as it was.
    expect(material.blending).toBe(NoBlending);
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

/** A flare over a recording rule: the sun straight ahead (Torque +Y), `localScale` 0.5, every `lineOfSight` argument kept. */
const localFlareOf = (flareThirdPerson: boolean) => {
  const seen: boolean[] = [];
  const flare = createSunFlare({
    flareThirdPerson,
    lightDirection: [0, 0, -1],
    map: new Texture(),
    rule: {
      /** Test double. */
      dispose: () => undefined,
      /** Test double. */
      frame: (_dt, _direction, lineOfSight) => {
        seen.push(lineOfSight);

        return {
          colour: [0.5, 0.5, 0.5],
          direction: [0, 1, 0],
          localScale: 0.5,
          rotationDegrees: 0,
          size: 2
        };
      },
      /** Test double. */
      reset: () => undefined
    },
    visibleDistance: 800
  });

  return { flare, seen };
};

describe('local sun flare (T-289, FlareTP 1)', () => {
  test('a mission with FlareTP 0 has no local quad and never casts', () => {
    const { flare, seen } = localFlareOf(false);
    let casts = 0;
    const camera = new PerspectiveCamera();

    flare.update(1, {
      camera,
      drawingWidth: 1024,
      /** Test double. */
      lineOfSight: () => {
        casts += 1;

        return true;
      }
    });
    flare.update(2, {
      camera,
      drawingWidth: 1024,
      /** Test double. */
      lineOfSight: () => true
    });
    expect(flare.localMesh).toBeUndefined();
    expect(casts).toBe(0);
    expect(seen).toEqual([false, false]);
    flare.dispose();
  });

  test('FlareTP 1 adds a quad with no depth test whose half-size is the remote one times the fade (bin:0x5004e0)', () => {
    const { flare } = localFlareOf(true);
    const camera = new PerspectiveCamera();

    expect(flare.localMesh?.material).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(flare.localMesh?.material).toHaveProperty('depthTest', false);
    expect(flare.mesh.material.depthTest).toBe(true);
    flare.update(1, { camera, drawingWidth: 1024 });
    // 800 * 0.999 from the eye, `/ (1024 / 640) / 2 * size 2` = 499.5; the local radius times `localScale` 0.5.
    expect(flare.describe().halfSize).toBeCloseTo(
      flareHalfSize(800 * SUN_FLARE_DISTANCE_FACTOR, 1024, 2),
      3
    );
    expect(flare.describe().localHalfSize).toBeCloseTo(
      0.5 * flareHalfSize(800 * SUN_FLARE_DISTANCE_FACTOR, 1024, 2),
      3
    );
    expect(flare.localMesh?.visible).toBe(true);
    flare.dispose();
  });

  test('the line of sight is the clear cast from the eye toward the sun in Torque axes, once the sun is known', () => {
    const { flare, seen } = localFlareOf(true);
    const camera = new PerspectiveCamera();
    const rays: number[][] = [];
    /** A view whose cast answers `clear`. */
    const view = (clear: boolean) => ({
      camera,
      drawingWidth: 1024,
      /** Test double. */
      lineOfSight: (from: number[], to: number[]) => {
        rays.push([...from, ...to]);

        return clear;
      }
    });

    camera.position.set(10, 20, -30); // scene axes: Torque (10, 30, 20)
    flare.update(1, view(true)); // no sun position yet: no cast, no sight
    flare.update(2, view(true)); // casts toward +Y (the rule's direction), clear
    flare.update(3, view(false)); // casts, blocked
    flare.update(4, { camera, drawingWidth: 1024 }); // no cast function counts as blocked
    expect(seen).toEqual([false, true, false, false]);
    expect(rays).toEqual([
      [10, 30, 20, 10, 30 + 800 * SUN_FLARE_DISTANCE_FACTOR, 20],
      [10, 30, 20, 10, 30 + 800 * SUN_FLARE_DISTANCE_FACTOR, 20]
    ]);
    flare.dispose();
  });
});

describe('sun flare radius follows the render width (T-289)', () => {
  const distance = 800 * SUN_FLARE_DISTANCE_FACTOR;

  test("the original's 800 wide render (prefs.cs, `work/t-229/provenance.md`) gives pixelScale 1.25 and a radius 1.28 times the 1024 wide one", () => {
    // `dglGetPixelScale` is the viewport width over the double at `bin:0x7205a0` (= 640.0), set by `bin:0x463ee0`;
    // `renderObject` (`bin:0x5004e0`) takes `size * (distance / pixelScale * 0.5)` (`bin:0x71c730` = 0.5).
    expect(flareHalfSize(distance, 800, 2)).toBeCloseTo(799.2 / 1.25, 6);
    expect(flareHalfSize(distance, 1024, 2)).toBeCloseTo(799.2 / 1.6, 6);
    expect(
      flareHalfSize(distance, 800, 2) / flareHalfSize(distance, 1024, 2)
    ).toBeCloseTo(1.28, 6);
  });

  test('the on-screen radius in pixels is the same fraction of the width times size * 160 whatever the width', () => {
    // With a 90 degree horizontal field the focal length is width / 2: the quad's radius on the axis is
    // `halfSize / distance * width / 2` = `size * 160` pixels at any width, so the flare is a larger share of a narrower frame.
    for (const width of [640, 800, 1024]) {
      const pixels =
        (flareHalfSize(distance, width, 2) / distance) * (width / 2);

      expect(pixels).toBeCloseTo(320, 6);
    }
  });
});
