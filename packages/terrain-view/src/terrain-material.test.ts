// T-517: terrain real-time material uses a diffuse-only Lambert model (no GGX specular lobe or dielectric sheen)
// while keeping the `MeshStandardNodeMaterial` contract expected by `scene-lighting.ts` and `e2e/materials.ts`.
// spec: docs/modern-rendering/lighting-shadows.md#terrain-diffuse-lighting-t-517
import { describe, expect, test } from 'bun:test';
import { float, vec3 } from 'three/tsl';
import {
  MeshStandardNodeMaterial,
  type Node,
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
  test('the optional sun highlight receives the attenuated sun contribution and skips other lights', () => {
    const shadedSun = vec3(0);
    const lobe = vec3(0.2);
    const result: Node<'vec3'>[] = [];
    const model = new TerrainLambertModel(
      float(0.4),
      (_normal, _roughness, _direction, light) => {
        expect(light).toBe(shadedSun);
        return lobe;
      }
    );
    const light = { isDirectionalLight: true };
    const input = {
      lightColor: vec3(1),
      lightDirection: vec3(0, 1, 0),
      lightNode: { light },
      reflectedLight: {
        directDiffuse: {
          /** Ignores the shared diffuse term. */
          addAssign: () => undefined
        },
        directSpecular: {
          /** Records direct reflection in the lighting accumulator. */
          addAssign: (node: Node<'vec3'>) => result.push(node)
        }
      }
    } as unknown as Parameters<TerrainLambertModel['direct']>[0];
    const builder = {
      context: {
        /** Fully attenuates the incoming sun. */
        getSunTerm: () => shadedSun
      }
    };
    model.direct(input, builder);
    expect(result).toEqual([lobe]);
    light.isDirectionalLight = false;
    model.direct(input, builder);
    expect(result).toEqual([lobe]);
  });
});
