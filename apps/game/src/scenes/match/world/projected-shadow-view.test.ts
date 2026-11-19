import type { WebGPURenderer } from 'three/webgpu';

// T-254: the projected shadow is faded by the raw haze, not the shape's cut-off one. `ShapeBase::renderObject` hands the
// `getHazeAndFog` result to `renderShadow(dist, fogAmount)` unchanged (`bin:0x4ce3e9` stored, `bin:0x4ce51a` reloaded,
// `bin:0x4ce52e` the call); only `TSShapeInstance::setupFog` (`bin:0x644e40`) drops a haze at or under 1/64. The T-244 second
// validation reverted the view to `shapeFogAmount` and every test still passed (`work/t-244-val2/mutation.log`), so this
// drives the real view through `acquire`/`update` with a stub renderer and a haze inside (0, 1/64] and reads the fog the
// slot chose: the raw haze, where the shape's amount would have read 0.
import { describe, expect, spyOn, test } from 'bun:test';
import { Object3D, PerspectiveCamera, Scene, Texture } from 'three/webgpu';

import { detailScale } from '../../../render-kit/shapes/static-detail.ts';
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
// T-400: the projection scale reaches the slot through record fields; the slot's pixel size is the engine's formula.
describe('the projected shadow sizes its slot by the detail scale of the camera (T-400)', () => {
  /** Runs one frame at a camera and reads the slot's pixel size. */
  const pixelSizeFor = (aspect: number, fov: number) => {
    const system = createProjectedShadows({
      haze: hazeOf,
      lightDirection: lightDown,
      renderer: stubRenderer(),
      scene: new Scene()
    });
    const holder = new Object3D();
    const camera = new PerspectiveCamera(fov, aspect, 0.1, 1000);

    state.amount = 0;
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

    const size = handle?.readout().pixelSize;

    handle?.release();
    system.dispose();

    return size;
  };

  test('the pixel size is radius over distance times detailScale(800, 800 / aspect, fov), for each camera', () => {
    for (const [aspect, fov] of [
      [1, 90],
      [16 / 9, 60],
      [0.75, 37.5]
    ] as const) {
      expect(pixelSizeFor(aspect, fov)).toBe(
        (1.5 / 10) * detailScale(800, 800 / aspect, fov)
      );
    }
  });
});

// T-400: `update` computes the scale only when the camera's aspect or fov changed, and restores the clear alpha it found.
describe('the projected shadow keeps its state in fields across frames (T-400)', () => {
  /** Frames over one system: each camera in turn, and the clear alphas and bitmap radii the renderer saw. */
  const run = (cameras: readonly [number, number][], alpha: number) => {
    const alphas: number[] = [];
    const radii: number[] = [];
    /** The alpha the renderer reports. */
    const getClearAlpha = () => alpha;
    /** Records the alpha `update` restores. */
    const setClearColor = (_colour: unknown, restored?: number) => {
      alphas.push(restored ?? Number.NaN);
    };
    /** Records the radius of each camera that draws. */
    const draw = (_scene?: unknown, camera?: unknown) => {
      radii.push((camera as { right: number }).right);
    };
    const renderer = Object.assign(stubRenderer(draw), {
      getClearAlpha,
      setClearColor
    });
    const scene = new Scene();
    const system = createProjectedShadows({
      haze: hazeOf,
      lightDirection: lightDown,
      renderer,
      scene
    });
    const holder = new Object3D();

    scene.add(holder);
    const camera = new PerspectiveCamera(90, 1, 0.1, 1000);

    state.amount = 0;
    holder.position.set(0, 0, -10);
    holder.updateMatrixWorld();
    camera.position.set(0, 0, 0);
    camera.updateMatrixWorld();

    const handle = system.acquire(holder, {
      bounds: { center: [0, 0, 1], max: [1, 1, 2], min: [-1, -1, 0] },
      radius: 1.5,
      smallestVisibleSize: 0
    });
    const sizes = cameras.map(([aspect, fov]) => {
      camera.aspect = aspect;
      camera.fov = fov;
      system.update(camera, new Float64Array(WORLD_VIEW_CELLS));

      return handle?.readout().pixelSize;
    });
    const radius = handle?.readout().radius;

    system.dispose();

    return { alphas, radii, radius, sizes };
  };

  test('a camera whose fov or aspect changes between frames gets its own scale, an unchanged one keeps it', () => {
    const cameras: [number, number][] = [
      [1, 90],
      [1, 60],
      [2, 60],
      [2, 60]
    ];
    const { sizes } = run(cameras, 1);

    cameras.forEach(([aspect, fov], index) => {
      expect(sizes[index]).toBe(
        (1.5 / 10) * detailScale(800, 800 / aspect, fov)
      );
    });
  });

  test('the clear alpha found is the one restored, alpha 1 and any other', () => {
    expect(run([[1, 90]], 1).alphas.at(-1)).toBe(1);
    expect(run([[1, 90]], 0.25).alphas.at(-1)).toBe(0.25);
  });

  test('the silhouette pass draws at the radius it was set for: the caster radius at the warm-up, then the prepared one', () => {
    const { radii, radius } = run([[1, 90]], 1);

    expect(radii[0]).toBe(1.5);
    expect(radii[1]).toBe(radius);
  });
});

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
