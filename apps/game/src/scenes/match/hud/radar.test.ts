// T-420: the radar overlay draws at the canvas HUD's zoom (ADR 0035 Decision 5). The test builds the real radar over
// stand-in bitmaps and a renderer stand-in, and reads what it draws: the box it shows on its layer, the base quad's scale
// and the centre point's side. At zoom 1 each is the 800x600 frame's value (ADR 0023); at 1.25 it is 1.25 times that
// and the box keeps the 4:3 box's top-right corner.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  InstancedMesh,
  Matrix4,
  Mesh,
  type Object3D,
  type Vector2
} from 'three/webgpu';

import { classicBox, relativeRect } from '../../../shell/hud/classic-layout.ts';
import { RADAR_RECT } from '../../../shell/hud/radar-rule.ts';
import { radarParams } from './radar-params.ts';

const realFetch = globalThis.fetch;
const realBitmap = (globalThis as { createImageBitmap?: unknown })
  .createImageBitmap;

beforeAll(() => {
  // The two bitmaps: any response, decoded to a 1x1 stand-in (no network, no image decoder).
  globalThis.fetch = (() =>
    Promise.resolve(new Response(new Uint8Array(4)))) as never;
  /** Decodes any bitmap to a 1x1 stand-in. */
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = () =>
    Promise.resolve({
      /** Nothing to release. */
      close: () => undefined,
      height: 1,
      width: 1
    });
});

afterAll(() => {
  globalThis.fetch = realFetch;
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap =
    realBitmap;
});

/** A 1280x720 page at DPR 1: the 4:3 box is 960x720 at x 160, scale 1.2. */
const STAGE = { cssHeight: 720, cssWidth: 1280 };

/** The camera's world matrix: identity. */
const IDENTITY = new Matrix4().elements;

/** One frame of the radar at `zoom`: the box it shows, the base quad's scale and the centre point's side. */
const drawn = async (zoom: number | undefined) => {
  const { createRadar } = await import('./radar.ts');
  const radar = await createRadar();

  if (radar instanceof Error) throw radar;

  let scene: Object3D | undefined;
  let shown: number[] = [];
  const renderer = {
    autoClear: false,
    /** No alpha to keep. */
    getClearAlpha: () => 1,
    /** No colour to keep. */
    getClearColor: () => undefined,
    /** The page's buffer: CSS size at DPR 1. */
    getDrawingBufferSize: (out: Vector2) =>
      out.set(STAGE.cssWidth, STAGE.cssHeight),
    /** The frame is drawn straight to the page. */
    getRenderTarget: () => null,
    /** Keeps the radar's scene to read. */
    render: (drawnScene: Object3D) => {
      scene = drawnScene;
    },
    /** No state to keep. */
    setClearColor: () => undefined,
    /** No state to keep. */
    setRenderTarget: () => undefined,
    toneMapping: 0
  };
  const layer = {
    /** Nothing to hide. */
    hide: () => undefined,
    /** Keeps the box the radar shows. */
    show: (_texture: unknown, ...box: number[]) => {
      shown = box;
    }
  };

  if (zoom !== undefined) {
    radar.setZoom(zoom);
  }

  radar.render(renderer as never, layer as never, IDENTITY, [], null, STAGE);

  if (scene === undefined) throw new Error('the radar drew nothing');

  const quads = scene.children.filter(
    (child): child is Mesh =>
      child instanceof Mesh && !(child instanceof InstancedMesh)
  );
  const points = scene.children.find(
    (child): child is InstancedMesh =>
      child instanceof InstancedMesh && child.count > 0
  );
  const matrix = new Matrix4();

  points?.getMatrixAt(0, matrix);

  const result = {
    baseScaleX: quads[0]?.scale.x ?? Number.NaN,
    baseScaleY: quads[0]?.scale.y ?? Number.NaN,
    box: shown,
    pointSide: matrix.elements[0]
  };

  radar.dispose();

  return result;
};

/** The radar at its authored inset from the right edge, rounded to device pixels at DPR 1. */
const expectedBox = () => {
  const box = classicBox(STAGE.cssWidth, STAGE.cssHeight);
  const inside = relativeRect(RADAR_RECT, box);

  return [
    Math.round(STAGE.cssWidth - box.width + inside.left),
    Math.round(box.top + inside.top),
    inside.width,
    inside.height
  ];
};

describe('the radar at the canvas HUD zoom (T-420)', () => {
  test('at zoom 1 the radar keeps its authored size and right inset', async () => {
    const one = await drawn(1);
    const unset = await drawn(undefined);

    expect(one.box).toEqual(expectedBox());
    expect(unset).toEqual(one);
    expect(one.baseScaleX).toBe(expectedBox()[2] ?? Number.NaN);
    expect(one.pointSide).toBe(radarParams.botPointSize + 2);
  });

  test('at zoom 1.25 the box, the base quad and the points are 1.25 times their size and keep the top-right corner', async () => {
    const one = await drawn(1);
    const big = await drawn(1.25);
    const box = classicBox(STAGE.cssWidth, STAGE.cssHeight);
    const [x1 = 0, y1 = 0, w1 = 0, h1 = 0] = one.box;
    const [x2 = 0, y2 = 0, w2 = 0, h2 = 0] = big.box;
    const right = STAGE.cssWidth;

    // Rounded to whole device pixels: within one pixel of 1.25 times.
    expect(Math.abs(w2 - w1 * 1.25)).toBeLessThanOrEqual(1);
    expect(Math.abs(h2 - h1 * 1.25)).toBeLessThanOrEqual(1);
    expect(big.baseScaleX).toBeCloseTo(one.baseScaleX * 1.25, 9);
    expect(big.baseScaleY).toBeCloseTo(one.baseScaleY * 1.25, 9);
    // The top-right corner's offset from the box's top-right corner grows by the zoom.
    expect(
      Math.abs(x2 + w2 - right - (x1 + w1 - right) * 1.25)
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(y2 - box.top - (y1 - box.top) * 1.25)).toBeLessThanOrEqual(
      1
    );
    // The point's side is `size + 2` (its anti-aliasing ring): the size grows by the zoom.
    expect(big.pointSide - 2).toBeCloseTo((one.pointSide - 2) * 1.25, 9);
  });
});
