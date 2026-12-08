import { materialColor, renderOutput } from 'three/tsl';
import {
  DataTexture,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RenderPipeline,
  Scene
} from 'three/webgpu';

import { createRenderer } from '../../../engine/backends/create-renderer.ts';
import { fogFeature } from './fog.ts';
import { lightingFeature } from './lighting.ts';
import { outputFeature } from './output.ts';
import { scenePassFeature } from './scene-pass.ts';

/** Checks the real renderer's allocations across repeated Classic feature lifecycles. */
export const checkGpuFeatureContract = async (canvas: HTMLCanvasElement) => {
  const renderer = await createRenderer(canvas);
  if (renderer instanceof Error) throw renderer;
  try {
    renderer.setSize(16, 16, false);
    const camera = new PerspectiveCamera(55, 1, 0.1, 100);
    camera.position.z = 4;
    const blank = new Scene();
    renderer.render(blank, camera);
    /** Snapshots all renderer memory counters after the current draw. */
    const memory = () => ({ ...renderer.info.memory });
    // The first pipeline draw initializes three.js's shared fullscreen-quad attribute. Exclude that one-time renderer
    // cache from the baseline; it remains owned by the renderer across all feature lifecycles.
    let baseline: ReturnType<typeof memory> | undefined;
    const cycles = [];

    for (let index = -1; index < 3; index += 1) {
      const scene = new Scene();
      const lighting = lightingFeature.create(renderer);
      const fog = fogFeature.create();
      fog.install(scene);
      const pass = scenePassFeature.create(
        { camera, scene },
        { msaaSamples: 4 }
      );
      const output = outputFeature.create(renderOutput, {
        toneMapping: 'none'
      });
      const pipeline = new RenderPipeline(renderer);
      pipeline.outputColorTransform = false;
      pipeline.outputNode = output.stage.build(pass.scenePass);
      const geometry = new PlaneGeometry();
      const material = new MeshStandardNodeMaterial();
      material.colorNode = materialColor;
      const mesh = new Mesh(geometry, material);
      const lightmap = new DataTexture(
        new Uint8Array([255, 255, 255, 255]),
        1,
        1
      );
      const layer = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      lightmap.needsUpdate = true;
      layer.needsUpdate = true;
      lighting.applyTerrainLightmap(
        mesh,
        lightmap,
        [new Uint8Array(256 * 256)],
        [layer]
      );
      scene.add(mesh, ...lighting.objects);
      pipeline.render();
      const during = memory();
      const ownedBefore = [
        pass.ownedResources(),
        lighting.ownedResources(),
        fog.ownedResources(),
        output.ownedResources()
      ];
      const descriptions = [
        pass.describe(),
        lighting.describe(),
        fog.describe(),
        output.describe()
      ];
      const updates = [
        pass.update({ msaaSamples: 4 }),
        lighting.update(),
        fog.update(),
        output.update()
      ];
      pipeline.dispose();
      pass.dispose();
      fog.dispose();
      lighting.dispose();
      geometry.dispose();
      material.dispose();
      lightmap.dispose();
      layer.dispose();
      const owned = [
        pass.ownedResources(),
        lighting.ownedResources(),
        fog.ownedResources(),
        output.ownedResources()
      ];
      renderer.render(blank, camera);
      const after = memory();
      if (index < 0) {
        baseline = after;
      } else {
        if (JSON.stringify(after) !== JSON.stringify(baseline))
          throw new Error(
            `GPU memory did not return to baseline on cycle ${String(index)}`
          );
        if (
          owned.join(',') !== '0,0,0,0' ||
          ownedBefore.join(',') !== '1,4,1,0' ||
          updates.some((value) => value instanceof Error)
        ) {
          throw new Error(`feature lifecycle failed on cycle ${String(index)}`);
        }
        cycles.push({ after, descriptions, during, owned, ownedBefore });
      }
    }
    return { baseline, cycles };
  } finally {
    await renderer.dispose();
  }
};
