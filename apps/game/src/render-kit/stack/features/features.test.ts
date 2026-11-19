import { describe, expect, test } from 'bun:test';
import { materialColor, renderOutput } from 'three/tsl';
import {
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import type { FeatureInstance } from './feature.ts';

import { fogFeature } from './fog.ts';
import { lightingFeature } from './lighting.ts';
import { outputFeature } from './output.ts';
import { scenePassFeature } from './scene-pass.ts';

describe('Classic pipeline feature lifecycle', () => {
  test('scene passes release their targets on every create and disposal', () => {
    for (let index = 0; index < 3; index += 1) {
      const feature = scenePassFeature.create(
        { camera: new PerspectiveCamera(), scene: new Scene() },
        { msaaSamples: 4 }
      );
      let releases = 0;
      feature.scenePass.renderTarget.addEventListener('dispose', () => {
        releases += 1;
      });
      expect(feature.describe()).toEqual({ samples: 4 });
      expect(feature.update({ msaaSamples: 4 })).toBeUndefined();
      expect(feature.update({ msaaSamples: 0 })).toBeInstanceOf(Error);
      feature.dispose();
      feature.dispose();
      expect(releases).toBe(1);
    }
  });
  // spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
  // T-374: three destroys a target's GPU textures from `target.textures` when its dispose event fires, so the emissive
  // attachment must still be listed then; spliced out first it stays a live screen-sized texture after each switch.
  test('turning emissive off fires the target dispose while the attachment is still listed', () => {
    const feature = scenePassFeature.create(
      { camera: new PerspectiveCamera(), scene: new Scene() },
      { emissive: true, msaaSamples: 4 }
    );
    const { renderTarget } = feature.scenePass;
    const emissive = renderTarget.textures[1];
    const listed: boolean[] = [];

    expect(emissive).toBeDefined();
    renderTarget.addEventListener('dispose', () => {
      listed.push(
        emissive !== undefined && renderTarget.textures.includes(emissive)
      );
    });
    feature.setEmissive(false);
    expect(listed).toEqual([true]);
    expect(renderTarget.textures).not.toContain(emissive);
    feature.dispose();
  });
  test('fog releases only the node it installed', () => {
    const feature = fogFeature.create();
    const scene = new Scene();
    feature.install(scene);
    expect(scene.fogNode).not.toBeNull();
    expect(feature.describe()).toEqual({ model: 'original' });
    feature.dispose();
    feature.dispose();
    expect(scene.fogNode).toBeNull();
  });
  test('the output feature describes its operator on every create and disposal', () => {
    for (let index = 0; index < 3; index += 1) {
      const feature = outputFeature.create(renderOutput, {
        toneMapping: 'none'
      });
      expect(feature.describe()).toEqual({ toneMapping: 'none' });
      expect(feature.update()).toBeUndefined();
      feature.dispose();
    }
  });
});

test('every Classic feature satisfies the shared lifecycle contract across three switches', () => {
  // The contract only reads the renderer shadow flag; no GPU is needed for these ownership checks.
  const renderer = {
    shadowMap: { enabled: false }
  } as unknown as WebGPURenderer;
  const factories: (() => {
    readonly change: () => Error | undefined;
    readonly cleanup?: () => void;
    readonly feature: Pick<
      FeatureInstance<never>,
      'describe' | 'dispose' | 'ownedResources'
    >;
  })[] = [
    () => {
      const scene = new Scene();
      const feature = scenePassFeature.create(
        { camera: new PerspectiveCamera(), scene },
        { msaaSamples: 4 }
      );
      return {
        /** Applies the current settings. */
        change: () => feature.update({ msaaSamples: 4 }),
        feature
      };
    },
    () => {
      const feature = fogFeature.create();
      feature.install(new Scene());
      return {
        /** Applies the current settings. */
        change: () => feature.update(),
        feature
      };
    },
    () => {
      const feature = outputFeature.create(renderOutput, {
        toneMapping: 'none'
      });
      return {
        /** Applies the current settings. */
        change: () => feature.update(),
        feature
      };
    },
    () => {
      const feature = lightingFeature.create(renderer);
      const material = new MeshStandardNodeMaterial();
      material.colorNode = materialColor;
      const mesh = new Mesh(new PlaneGeometry(), material);
      const texture = new Texture();
      feature.applyTerrainLightmap(
        mesh,
        texture,
        [new Uint8Array(256 * 256)],
        [texture]
      );
      expect(feature.ownedResources()).toBe(4);
      return {
        /** Applies the current settings. */
        change: () => feature.update(),
        /** Releases the fixture-owned resources. */
        cleanup: () => {
          mesh.geometry.dispose();
          material.dispose();
          texture.dispose();
        },
        feature
      };
    }
  ];
  for (const factory of factories) {
    for (let index = 0; index < 3; index += 1) {
      const { change, cleanup, feature } = factory();
      expect(feature.describe()).toBeDefined();
      expect(change()).toBeUndefined();
      feature.dispose();
      feature.dispose();
      expect(feature.ownedResources()).toBe(0);
      cleanup?.();
    }
  }
});
