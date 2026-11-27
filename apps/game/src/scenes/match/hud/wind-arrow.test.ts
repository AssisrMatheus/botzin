// T-400 (validator V14, WA7): the wind compass redraws its target exactly when its pose changes. `render` draws only on
// `pose3d(...) || resized || !drawn`, so the pose branch is the one path from a new wind to a new drawing.
import { afterAll, describe, expect, mock, test } from 'bun:test';
import * as gltfModule from 'three/addons/loaders/GLTFLoader.js';
import { Group, type Matrix4Tuple, type Vector2 } from 'three/webgpu';

// Bun patches a mocked module in place: keep the real exports to put back (T-370 lesson, handoff 6).
const realGltf = { ...gltfModule };

/** A loader that resolves an empty shape, so no network or GPU is needed. */
const FakeLoader = function FakeLoader() {
  return {
    /** The shape: an empty group (no meshes, so no materials to replace). */
    loadAsync: () => Promise.resolve({ scene: new Group() })
  };
};

void mock.module('three/addons/loaders/GLTFLoader.js', () => ({
  ...realGltf,
  GLTFLoader: FakeLoader
}));

afterAll(() => {
  void mock.module('three/addons/loaders/GLTFLoader.js', () => realGltf);
});

/** A renderer stand-in that counts the arrow's renders; nothing else it does is read here. */
const fakeRenderer = () => {
  const counts = { renders: 0 };
  const renderer = {
    autoClear: false,
    /** The drawing buffer of an 800 x 600 page. */
    getClearAlpha: () => 1,
    /** No colour to keep. */
    getClearColor: () => undefined,
    /** The page's own buffer size. */
    getDrawingBufferSize: (out: Vector2) => out.set(800, 600),
    /** The frame is drawn straight to the page. */
    getRenderTarget: () => null,
    /** Counts each render of the arrow's scene. */
    render: () => {
      counts.renders += 1;
    },
    /** No state to keep. */
    setClearColor: () => undefined,
    /** No state to keep. */
    setRenderTarget: () => undefined,
    toneMapping: 0
  };

  return { counts, renderer };
};

/** An overlay layer stand-in. */
const layer = {
  /** Nothing to hide. */
  hide: () => undefined,
  /** Nothing to show. */
  show: () => undefined
};

const IDENTITY: Matrix4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const STAGE = { cssHeight: 600, cssWidth: 800 };

describe('createWindArrow redraw rule', () => {
  test('draws on the first frame, not again for the same inputs, and once for a new wind', async () => {
    const { createWindArrow } = await import('./wind-arrow.ts');
    const arrow = await createWindArrow();

    if (arrow instanceof Error) throw arrow;

    const { counts, renderer } = fakeRenderer();
    /** One frame of the compass. */
    const frame = (wind: [number, number, number]) => {
      arrow.render(renderer as never, layer as never, IDENTITY, wind, STAGE);
    };

    frame([1, 0, 0]);
    expect(counts.renders).toBe(1);
    frame([1, 0, 0]);
    expect(counts.renders).toBe(1);
    frame([0, 1, 0]);
    expect(counts.renders).toBe(2);
    frame([0, 1, 0]);
    expect(counts.renders).toBe(2);
    arrow.dispose();
  });
});

describe('the wind compass at the canvas HUD zoom (T-420)', () => {
  /** A 1280x720 page at DPR 1: the 4:3 box is 960x720 at x 160, scale 1.2. */
  const PAGE = { cssHeight: 720, cssWidth: 1280 };

  /** The box the compass shows on its layer for one frame at `zoom` (unset: the default). */
  const shownBox = async (zoom: number | undefined) => {
    const { createWindArrow } = await import('./wind-arrow.ts');
    const arrow = await createWindArrow();

    if (arrow instanceof Error) throw arrow;

    const { renderer } = fakeRenderer();
    let box: number[] = [];
    const recording = {
      /** Nothing to hide. */
      hide: () => undefined,
      /** Keeps the box the compass shows. */
      show: (_texture: unknown, ...rect: number[]) => {
        box = rect;
      }
    };

    /** The page's buffer: CSS size at DPR 1. */
    renderer.getDrawingBufferSize = (out: Vector2) =>
      out.set(PAGE.cssWidth, PAGE.cssHeight);

    if (zoom !== undefined) {
      arrow.setZoom(zoom);
    }

    arrow.render(
      renderer as never,
      recording as never,
      IDENTITY,
      [1, 0, 0],
      PAGE
    );
    arrow.dispose();

    return box;
  };

  test('at zoom 1 the compass keeps its authored size and right inset', async () => {
    const { classicBox, relativeRect, WIND_ARROW_RECT } =
      await import('../../../shell/hud/classic-layout.ts');
    const fit = classicBox(PAGE.cssWidth, PAGE.cssHeight);
    const inside = relativeRect(WIND_ARROW_RECT, fit);
    const today = [
      Math.round(PAGE.cssWidth - fit.width + inside.left),
      Math.round(fit.top + inside.top),
      inside.width,
      inside.height
    ];

    expect(await shownBox(1)).toEqual(today);
    expect(await shownBox(undefined)).toEqual(today);
  });

  test('at zoom 1.25 the box is 1.25 times its size and keeps the bottom-right corner', async () => {
    const { classicBox } = await import('../../../shell/hud/classic-layout.ts');
    const fit = classicBox(PAGE.cssWidth, PAGE.cssHeight);
    const right = PAGE.cssWidth;
    const bottom = fit.top + fit.height;
    const [x1 = 0, y1 = 0, w1 = 0, h1 = 0] = await shownBox(1);
    const [x2 = 0, y2 = 0, w2 = 0, h2 = 0] = await shownBox(1.25);

    // Rounded to whole device pixels: within one pixel of 1.25 times.
    expect(Math.abs(w2 - w1 * 1.25)).toBeLessThanOrEqual(1);
    expect(Math.abs(h2 - h1 * 1.25)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(x2 + w2 - right - (x1 + w1 - right) * 1.25)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(y2 + h2 - bottom - (y1 + h1 - bottom) * 1.25)
    ).toBeLessThanOrEqual(1);
  });
});
