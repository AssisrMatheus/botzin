import type { WebGPURenderer } from 'three/webgpu';

// T-254: the projected shadow is faded by the raw haze, not the shape's cut-off one. `ShapeBase::renderObject` hands the
// `getHazeAndFog` result to `renderShadow(dist, fogAmount)` unchanged (`bin:0x4ce3e9` stored, `bin:0x4ce51a` reloaded,
// `bin:0x4ce52e` the call); only `TSShapeInstance::setupFog` (`bin:0x644e40`) drops a haze at or under 1/64. The T-244 second
// validation reverted the view to `shapeFogAmount` and every test still passed (`work/t-244-val2/mutation.log`), so this
// drives the real view through `acquire`/`update` with a stub renderer and a haze inside (0, 1/64] and reads the fog the
// slot chose: the raw haze, where the shape's amount would have read 0.
import { describe, expect, spyOn, test } from 'bun:test';
import { Object3D, PerspectiveCamera, Scene, Texture } from 'three/webgpu';

import { SHAPE_FOG_CUTOFF } from '../../../render-kit/stack/world-fog-shapes.ts';
import {
  WORLD_CLOCK_MS,
  WORLD_VIEW_CELLS
} from '../../../render-kit/world/world-view-cells.ts';
import { createProjectedShadows } from './projected-shadow-view.ts';

/** A renderer call that does nothing. */
const nothing = () => undefined;

/** The clear alpha `update` saves and restores. */
const opaque = () => 1;

/** `getClearColor(target)` fills and returns its argument; the test needs neither. */
const colourOf = (target: unknown) => target;

/** No render target is bound. */
const noTarget = () => null;

/** The haze the stub volume reports, set by each frame of the test. */
const state = { amount: 0 };

/** The scene's `getHazeAndFog`, as a constant. */
const hazeOf = (cells: Float64Array) => {
  cells[3] = state.amount;
};

/** The sun's travel direction, straight down. */
const lightDown = (): readonly [number, number, number] => [0, 0, -1];

/** The renderer calls `update` makes, as no-ops: the test reads the slot's choices, not pixels. */
const stubRenderer = (render: () => void = nothing) =>
  ({
    getClearAlpha: opaque,
    getClearColor: colourOf,
    getRenderTarget: noTarget,
    render,
    setClearColor: nothing,
    setRenderTarget: nothing
  }) as unknown as WebGPURenderer;

/** Runs one frame of a caster 10 units from the camera under a haze that returns `amount`, and reads the slot's fog. */
const fogFor = (amount: number) => {
  state.amount = amount;

  const system = createProjectedShadows({
    haze: hazeOf,
    lightDirection: lightDown,
    renderer: stubRenderer(),
    scene: new Scene()
  });
  const holder = new Object3D();
  const camera = new PerspectiveCamera(90, 1, 0.1, 1000);

  holder.position.set(0, 0, -10);
  holder.updateMatrixWorld();
  camera.position.set(0, 0, 0);
  camera.updateMatrixWorld();

  const handle = system.acquire(holder, {
    bounds: { center: [0, 0, 1], max: [1, 1, 2], min: [-1, -1, 0] },
    radius: 1.5,
    smallestVisibleSize: 0
  });

  system.update(camera, new Float64Array(WORLD_VIEW_CELLS));

  const fog = handle?.readout().fog;

  handle?.release();
  system.dispose();

  return fog;
};

/** How many times the stub renderer drew a scene. */
const drawn = { calls: 0 };

/** Counts a scene draw: a bitmap render is one. */
const counted = () => {
  drawn.calls += 1;
};

/** The frame's milliseconds are read from the view's clock cell: a bitmap is redrawn once it has expired (P4). */
// spec: docs/specs/game/scenes/match.md#the-scene
describe('the projected shadow ages its bitmap by the clock cell of the view', () => {
  /** Draws frames at the given clocks (ms) over one caster and returns the scene draws after each. */
  const drawsAfter = (clocks: readonly number[]) => {
    const system = createProjectedShadows({
      haze: hazeOf,
      lightDirection: lightDown,
      renderer: stubRenderer(counted),
      scene: new Scene()
    });
    const holder = new Object3D();
    const camera = new PerspectiveCamera(90, 1, 0.1, 1000);
    const view = new Float64Array(WORLD_VIEW_CELLS);

    state.amount = 0;
    drawn.calls = 0;
    holder.position.set(0, 0, -10);
    holder.updateMatrixWorld();
    camera.position.set(0, 0, 0);
    camera.updateMatrixWorld();
    system.acquire(holder, {
      bounds: { center: [0, 0, 1], max: [1, 1, 2], min: [-1, -1, 0] },
      radius: 1.5,
      smallestVisibleSize: 0
    });

    const counts = clocks.map((ms) => {
      view[WORLD_CLOCK_MS] = ms;
      system.update(camera, view);

      return drawn.calls;
    });

    system.dispose();

    return counts;
  };

  test('a frame within the expiry leaves the bitmap, a frame past it draws again', () => {
    const [first = 0, soon = 0, late = 0] = drawsAfter([0, 1, 100_000]);

    expect(first).toBeGreaterThan(0);
    expect(soon).toBe(first);
    expect(late).toBeGreaterThan(soon);
  });
});

describe('the projected shadow takes the raw haze (shadowFogAmount), not the shape cut-off (shapeFogAmount)', () => {
  test('a haze at or under 1/64 still fades the shadow', () => {
    const low = SHAPE_FOG_CUTOFF / 2;

    // `shapeFogAmount(low)` would be 0 here: the shape draws unfogged while its shadow keeps the haze.
    expect(fogFor(low)).toBe(low);
  });

  test('a haze above the cut-off is the same either way', () => {
    expect(fogFor(0.25)).toBe(0.25);
  });
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe('the projected shadows free their textures (T-390)', () => {
  test('dispose frees the supplied-bitmap texture, so a match loaded again leaves none on the device', () => {
    const disposed: string[] = [];
    const spy = spyOn(Texture.prototype, 'dispose').mockImplementation(
      function (this: Texture) {
        const image = this.image as { height?: number; width?: number };

        disposed.push(String(image.width) + 'x' + String(image.height));
      }
    );

    try {
      createProjectedShadows({
        haze: hazeOf,
        lightDirection: lightDown,
        renderer: stubRenderer(),
        scene: new Scene()
      }).dispose();
    } finally {
      spy.mockRestore();
    }

    expect(disposed).toContain('64x64');
  });
});
