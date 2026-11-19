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
