// three.js WebGPU viewer for one terrain block (T-014). The mesh and material are built from the arrays that
// the Rust module returned (`@botzin/terrain`); WebGPU is the only backend (INV-PLATFORM-001).
import type { TerrainData } from '@botzin/terrain/terrain-wasm';

import {
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  RenderTarget,
  Scene,
  SRGBColorSpace,
  UnsignedByteType,
  WebGPURenderer
} from 'three/webgpu';

import { createTerrainMesh } from './terrain-factory.ts';

/** Where the block sits and how it is drawn; defaults are world_1's `TerrainBlock` (`world_1.mis`). */
export type TerrainViewOptions = {
  /** Parent element that receives the canvas. */
  container: HTMLElement;
  /** Terrain data from the WebAssembly loader. */
  data: TerrainData;
  /** `TerrainBlock.position` in Torque space, x and y only. */
  position?: readonly [number, number];
  /** Grid spacing in world units (`squareSize`). */
  squareSize?: number;
  /** Maps a material path (`base/data/terrains/stone`) to a texture URL. */
  textureUrl: (material: string) => string;
};

/** Indicates that the browser offers no WebGPU, or the renderer fell back to another backend. */
export class WebGpuUnavailableError extends Error {
  readonly code = 'webgpu-unavailable' as const;
  readonly name = 'WebGpuUnavailableError';
}

/** Sky colour behind the terrain; the snapshot compares against it to prove the frame is not empty. */
const SKY = 0x7aa7d6;

/** Creates the renderer, scene and terrain mesh, and returns handles to render and read the frame back. */
export const createTerrainView = async ({
  container,
  data,
  position = [-1024, -1024],
  squareSize = 8,
  textureUrl
}: TerrainViewOptions) => {
  if (!('gpu' in navigator)) {
    return new WebGpuUnavailableError(
      'navigator.gpu is missing (WebGPU only, INV-PLATFORM-001)'
    );
  }

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL: false });

  renderer.setPixelRatio(1);
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.append(renderer.domElement);
  await renderer.init();

  const backend = renderer.backend.constructor.name;

  if (!('isWebGPUBackend' in renderer.backend)) {
    return new WebGpuUnavailableError(`renderer backend is ${backend}`);
  }

  const [originX, originY] = position;
  const { lod, mesh } = await createTerrainMesh({
    data,
    position: [originX, originY],
    squareSize,
    textureUrl
  });

  const scene = new Scene();

  const sun = new DirectionalLight(0xffffff, 2.5);

  sun.position.set(300, 800, 400);
  scene.background = new Color(SKY);
  scene.add(mesh, new HemisphereLight(0xffffff, 0x556677, 2), sun);

  const camera = new PerspectiveCamera(
    55,
    container.clientWidth / container.clientHeight,
    1,
    20_000
  );

  camera.position.set(0, 900, 1100);
  camera.lookAt(0, 0, -200);

  /** Draws the frame to the canvas. */
  const render = () => {
    lod?.update(
      camera.position,
      renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360))
    );
    renderer.render(scene, camera);
  };

  /** Renders to an offscreen target and reads the RGBA bytes back, which works where screenshots do not. */
  const readPixels = async () => {
    const { height, width } = renderer.domElement;
    const target = new RenderTarget(width, height, { type: UnsignedByteType });

    target.texture.colorSpace = SRGBColorSpace;
    renderer.setRenderTarget(target);
    lod?.update(
      camera.position,
      height / (2 * Math.tan((camera.fov * Math.PI) / 360))
    );
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);

    const pixels = await renderer.readRenderTargetPixelsAsync(
      target,
      0,
      0,
      width,
      height
    );

    target.dispose();

    return { height, pixels: Uint8Array.from(pixels), width };
  };

  render();

  return { backend, readPixels, render, sky: SKY };
};
