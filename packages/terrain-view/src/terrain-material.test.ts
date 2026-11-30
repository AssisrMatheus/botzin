// T-517: terrain real-time material uses a diffuse-only Lambert model (no GGX specular lobe or dielectric sheen)
// while keeping the `MeshStandardNodeMaterial` contract expected by `scene-lighting.ts` and `e2e/materials.ts`.
// spec: docs/modern-rendering/lighting-shadows.md#terrain-diffuse-lighting-t-517
import { describe, expect, test } from 'bun:test';
import {
  MeshStandardNodeMaterial,
  PhongLightingModel,
  Texture
} from 'three/webgpu';

import {
  createTerrainMaterial,
  TerrainLambertModel
} from './terrain-material.ts';
import { BLOCK_SIZE } from './terrain-mesh.ts';

describe('createTerrainMaterial (T-517 diffuse-only terrain)', () => {
  test('keeps the MeshStandardNodeMaterial contract and swaps in diffuse-only TerrainLambertModel', () => {
    const material = createTerrainMaterial(
      [new Uint8Array(BLOCK_SIZE * BLOCK_SIZE).fill(255)],
      [new Texture()]
    );

    expect(material).toBeInstanceOf(MeshStandardNodeMaterial);
    expect(material.type).toBe('MeshStandardNodeMaterial');
    expect(material.lights).toBe(true);

    const model: unknown = material.setupLightingModel();

    expect(model).toBeInstanceOf(TerrainLambertModel);
    expect(model).toBeInstanceOf(PhongLightingModel);
    if (!(model instanceof TerrainLambertModel)) {
      throw new Error('expected TerrainLambertModel');
    }
    expect(model.specular).toBe(false);
    expect(material.setupEnvironment()).toBeNull();

    material.dispose();
  });
});
