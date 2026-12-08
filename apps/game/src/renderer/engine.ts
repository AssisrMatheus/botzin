// The renderer side of the shell: boots three.js on WebGPU, owns the frame loop and the demo scene, and talks to
// the HUD only through the bus. It is imported dynamically after mount, so three.js stays out of the first chunk.
import { createLogger } from '@botzin/log/logger';
import { RenderTarget, SRGBColorSpace, UnsignedByteType } from 'three/webgpu';

import type { GameBus } from '../shell/game-bus.ts';

import { backendIdOf } from '../engine/backends/backend.ts';
import { createRenderer } from '../engine/backends/create-renderer.ts';
import { readTargetPixels } from '../engine/backends/read-pixels.ts';
import { lapAt, positionAt } from './demo-motion.ts';
import { createDemoScene } from './demo-scene.ts';
import { probeFrame } from './frame-probe.ts';
import { bindRenderer } from './renderer-binding.ts';

/** Frames a manual-clock scene keeps drawing after a change, so textures and the swap chain settle. */
const SETTLE_FRAMES = 4;

const log = createLogger().scope('engine');

/**
 * Creates the engine on a canvas the shell owns. `manualClock` freezes scene time until `setTime` moves it,
 * which is how the browser test places the object exactly.
 */
export const createEngine = async ({
  bus,
  canvas,
  manualClock
}: {
  readonly bus: GameBus;
  readonly canvas: HTMLCanvasElement;
  readonly manualClock: boolean;
}) => {
  const renderer = await createRenderer(canvas);

  if (renderer instanceof Error) {
    return renderer;
  }

  const backend = backendIdOf(renderer);

  bus.dispatch({ status: 'loading', type: 'renderer/loading' });

  // The terrain exists only in dev: the branch and its import vanish from production builds.
  const terrain = import.meta.env.DEV
    ? await (await import('./demo-terrain.ts')).loadDemoTerrain()
    : undefined;

  if (terrain instanceof Error) {
    void renderer.dispose();

    return terrain;
  }

  const demo = createDemoScene(terrain);
  let sceneSeconds = 0;
  let lastMs: number | undefined;
  let lap = 0;
  let paused = false;
  let viewport = bus.getState().viewport;
  // A manual-clock scene changes only when the test moves it, so a still scene stops drawing after this many frames
  // (T-138): an idle second page would otherwise keep the shared software GPU busy and halve another page's frame rate.
  let redraws = SETTLE_FRAMES;

  /** Resizes the backing store and camera to the device size the viewport tracker measured. */
  const applyViewport = () => {
    viewport = bus.getState().viewport;

    if (viewport.deviceWidth === 0 || viewport.deviceHeight === 0) {
      return;
    }

    // updateStyle is false: CSS sizes the canvas, the renderer only owns the backing store.
    renderer.setSize(viewport.deviceWidth, viewport.deviceHeight, false);
    demo.camera.aspect = viewport.deviceWidth / viewport.deviceHeight;
    demo.camera.updateProjectionMatrix();
    demo.labels.setPixelRatio(viewport.dpr);
    redraws = SETTLE_FRAMES;
  };

  /** Moves the object to where the scene clock says it is and keeps the label layer's pixel scale. */
  const updateScene = () => {
    demo.object.position.set(...positionAt(sceneSeconds, demo.objectHeight));
    demo.labels.update(demo.camera, viewport.deviceHeight);

    const nextLap = lapAt(sceneSeconds);

    if (nextLap !== lap) {
      lap = nextLap;
      bus.emit({ lap, type: 'object/lap' });
    }
  };

  /** One animation frame: advances scene time unless paused or manual, then draws. */
  const frame = (milliseconds: number) => {
    const delta = lastMs === undefined ? 0 : (milliseconds - lastMs) / 1000;

    lastMs = milliseconds;

    if (!manualClock && !paused) {
      sceneSeconds += delta;
    }

    if (manualClock && redraws <= 0) {
      return;
    }

    redraws -= 1;
    updateScene();
    renderer.render(demo.scene, demo.camera);
  };

  const detach = bindRenderer(bus, {
    /** Restarts scene time and the lap count. */
    reset: () => {
      sceneSeconds = 0;
      lap = 0;
      redraws = SETTLE_FRAMES;
    },
    /** Shows or hides the labels and draws the change. */
    setLabelsVisible: (visible) => {
      demo.labels.setVisible(visible);
      redraws = SETTLE_FRAMES;
    },
    /** Freezes or resumes scene time. */
    setPaused: (next) => {
      paused = next;
      redraws = SETTLE_FRAMES;
    }
  });
  const stopResize = bus.subscribe(() => {
    if (bus.getState().viewport !== viewport) {
      applyViewport();
    }
  });

  applyViewport();
  void renderer.setAnimationLoop(frame);
  bus.dispatch({
    backend,
    sceneTerrain: terrain !== undefined,
    type: 'renderer/ready'
  });
  log.debug('engine ready', { backend, terrain: terrain !== undefined });

  /** Renders the current state offscreen and reads it back, which works where screenshots of WebGPU do not. */
  const readFrame = async () => {
    const { deviceHeight, deviceWidth } = viewport;
    const target = new RenderTarget(deviceWidth, deviceHeight, {
      type: UnsignedByteType
    });

    target.texture.colorSpace = SRGBColorSpace;
    updateScene();
    renderer.setRenderTarget(target);
    renderer.render(demo.scene, demo.camera);
    renderer.setRenderTarget(null);

    const pixels = await readTargetPixels(
      renderer,
      target,
      deviceWidth,
      deviceHeight
    );

    target.dispose();

    return {
      height: deviceHeight,
      pixels,
      width: deviceWidth
    };
  };

  return {
    backend,
    /** Releases the loop, the bus bindings, the label textures and the GPU device. */
    dispose: () => {
      void renderer.setAnimationLoop(null);
      stopResize();
      detach();
      demo.labels.dispose();
      void renderer.dispose();
    },
    /** Test seam behind `?debug`: scene time, and a probe of where the label and object are on screen. */
    probe: async () => {
      const { height, pixels, width } = await readFrame();

      return probeFrame(pixels, width, height);
    },
    /** Sets scene time; the test seam for placing the object exactly. */
    setTime: (seconds: number) => {
      sceneSeconds = seconds;
      redraws = SETTLE_FRAMES;
    }
  };
};

/** A running engine: the success value of {@link createEngine}. */
export type Engine = Exclude<Awaited<ReturnType<typeof createEngine>>, Error>;
