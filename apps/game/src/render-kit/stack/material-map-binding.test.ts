import { TerrainMaterial } from '@botzin/terrain-view/terrain-material';
// spec: docs/specs/game/engine/scene-levers.md#generated-material-maps
import { describe, expect, test } from 'bun:test';
import { materialColor } from 'three/tsl';
import {
  AdditiveBlending,
  BoxGeometry,
  CompressedTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import type {
  MaterialMapBinder,
  MaterialMapTarget
} from '../../engine/textures/material-maps.ts';

import { convertNodeMaterials } from '../shapes/node-materials.ts';
import { convertLightmappedMaterials } from '../world/interior-materials.ts';
import { WORLD_1_SUN } from '../world/world-environment.ts';
import { createSceneLighting } from './scene-lighting.ts';
import { createTerrainMapPacker } from './terrain-map-pack.ts';

/** A binder recording its bound targets and their unbinds. */
const recordingBinder = () => {
  const bound = new Set<MaterialMapTarget>();
  const binder: MaterialMapBinder = {
    /** Records the target until its unbind. */
    bind: (target) => {
      bound.add(target);
      return () => {
        bound.delete(target);
      };
    }
  };
  return { binder, bound };
};

/** A scene lighting without a GPU. */
const lighting = () =>
  createSceneLighting(
    { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
    WORLD_1_SUN
  );

/** A compressed map texture, as the loader returns one. */
const map = () => new CompressedTexture([], 4, 4);

describe('generated material maps on lit world materials', () => {
  test('a lit shape binds its base texture; maps change its program, and none restores the authored one', () => {
    const scene = lighting();
    const { binder, bound } = recordingBinder();
    const base = new Texture();
    const root = new Group();
    root.add(
      new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: base }))
    );
    const [material] = convertNodeMaterials(root, scene);
    if (material === undefined) throw new Error('no material');
    const authoredKey = material.customProgramCacheKey();
    const authoredNormal = material.setupNormal();

    expect(bound.size).toBe(0);
    scene.setMaterialMapBinder(binder);
    expect(bound.size).toBe(1);
    const [target] = bound;
    if (target === undefined) throw new Error('not bound');
    expect(target.materialMapBases()).toEqual([base]);
    expect([...target.authoredMapChannels()]).toEqual([]);

    const version = material.version;
    target.applyMaterialMaps([
      { height: map(), normal: map(), roughness: map() }
    ]);
    expect(material.version).toBeGreaterThan(version);
    expect(material.customProgramCacheKey()).not.toBe(authoredKey);
    expect(material.customProgramCacheKey()).toContain(':maps-');
    expect(material.setupNormal()).not.toBe(authoredNormal);

    target.applyMaterialMaps(undefined);
    expect(material.customProgramCacheKey()).toBe(authoredKey);

    material.dispose();
    expect(bound.size).toBe(0);
    scene.dispose();
  });

  test('authored normal, bump and roughness channels are reported, so they are never replaced', () => {
    const scene = lighting();
    const { binder, bound } = recordingBinder();
    scene.setMaterialMapBinder(binder);
    const root = new Group();
    root.add(
      new Mesh(
        new BoxGeometry(),
        new MeshStandardMaterial({
          map: new Texture(),
          normalMap: new Texture()
        })
      ),
      new Mesh(
        new BoxGeometry(),
        new MeshStandardMaterial({
          map: new Texture(),
          roughnessMap: new Texture()
        })
      )
    );
    convertNodeMaterials(root, scene);
    const channels = [...bound].map((target) =>
      [...target.authoredMapChannels()].sort()
    );
    expect(channels).toEqual([['height', 'normal'], ['roughness']]);
    scene.dispose();
  });

  test('unlit and glow materials never bind', () => {
    const scene = lighting();
    const { binder, bound } = recordingBinder();
    scene.setMaterialMapBinder(binder);
    const glow = new MeshStandardMaterial({ map: new Texture() });
    glow.userData = { dts: { dtsFlagNames: ['additive'] } };
    const root = new Group();
    root.add(
      new Mesh(
        new BoxGeometry(),
        new MeshBasicMaterial({ map: new Texture() })
      ),
      new Mesh(new BoxGeometry(), glow)
    );
    const converted = convertNodeMaterials(root, scene);
    expect(converted.some((m) => m.blending === AdditiveBlending)).toBe(true);
    expect(bound.size).toBe(0);
    scene.dispose();
  });

  test("the terrain packs its layers' maps into one array, blends them into both materials, and frees it on unbind", () => {
    const drawnLayers: number[] = [];
    let target: unknown = null;
    // A renderer that records the pack's passes (no GPU): each pass draws one array layer.
    const renderer = {
      /** No cube face or layer. */
      getActiveCubeFace: () => 0,
      /** Level 0. */
      getActiveMipmapLevel: () => 0,
      /** The target set last. */
      getRenderTarget: () => target,
      /** Draws nothing. */
      render: () => undefined,
      /** Records the layer each pass draws. */
      setRenderTarget: (next: unknown, layer = 0) => {
        target = next;
        if (next !== null) drawnLayers.push(layer);
      },
      shadowMap: { enabled: false }
    } as unknown as WebGPURenderer;
    const scene = createSceneLighting(renderer, WORLD_1_SUN);
    const { binder, bound } = recordingBinder();
    scene.setMaterialMapBinder(binder);
    const source = new TerrainMaterial();
    source.colorNode = materialColor;
    const mesh = new Mesh(new PlaneGeometry(), source);
    const layers = [new Texture(), new Texture()];
    scene.applyTerrainLightmap(
      mesh,
      new Texture(),
      [new Uint8Array(256 * 256), new Uint8Array(256 * 256)],
      layers
    );
    const baked = mesh.material;
    const bakedColour = baked.colorNode;
    const [bound0] = bound;
    if (bound0 === undefined) throw new Error('terrain not bound');
    expect(bound0.materialMapBases()).toEqual(layers);

    bound0.applyMaterialMaps([{ normal: map(), roughness: map() }, undefined]);
    // Normals in layers 0 and 1, height and roughness in layers 2 and 3; the previous target comes back.
    expect(drawnLayers).toEqual([0, 2, 1, 3]);
    expect(target).toBeNull();
    expect(baked.colorNode).not.toBe(bakedColour);
    expect(source.normalNode).not.toBeNull();
    expect(source.roughnessNode).not.toBeNull();
    expect(source.sunSpecular).toBeFunction();
    expect(source.emissiveNode).toBeNull();

    bound0.applyMaterialMaps([{ height: map() }, undefined]);
    expect(source.normalNode).not.toBeNull();
    expect(source.emissiveNode).toBeNull();

    bound0.applyMaterialMaps(undefined);
    expect(baked.colorNode).toBe(bakedColour);
    expect(source.normalNode).toBeNull();
    expect(source.roughnessNode).toBeNull();
    expect(source.sunSpecular).toBeUndefined();
    expect(source.emissiveNode).toBeNull();

    scene.dispose();
    expect(bound.size).toBe(0);
  });

  test('a pack pass that throws frees its pass material and the array, and restores the target', () => {
    const disposed: string[] = [];
    let target: unknown = null;
    const renderer = {
      /** No cube face or layer. */
      getActiveCubeFace: () => 0,
      /** Level 0. */
      getActiveMipmapLevel: () => 0,
      /** The target set last. */
      getRenderTarget: () => target,
      /** Fails the draw. */
      render: () => {
        throw new Error('device lost');
      },
      /** Records the target, and the array's release. */
      setRenderTarget: (next: unknown) => {
        target = next;
        if (next !== null)
          (
            next as {
              addEventListener: (type: string, listener: () => void) => void;
            }
          ).addEventListener('dispose', () => disposed.push('array'));
      },
      shadowMap: { enabled: false }
    } as unknown as WebGPURenderer;
    const pack = createTerrainMapPacker(renderer);
    expect(() => pack?.([{ normal: map() }], 1)).toThrow('device lost');
    expect(disposed).toEqual(['array']);
    expect(target).toBeNull();
  });

  test('without a renderer that can draw, the terrain keeps its authored materials', () => {
    const scene = lighting();
    const { binder, bound } = recordingBinder();
    scene.setMaterialMapBinder(binder);
    const source = new MeshStandardNodeMaterial();
    source.colorNode = materialColor;
    const mesh = new Mesh(new PlaneGeometry(), source);
    scene.applyTerrainLightmap(
      mesh,
      new Texture(),
      [new Uint8Array(256 * 256)],
      [new Texture()]
    );
    const bakedColour = mesh.material.colorNode;
    [...bound][0]?.applyMaterialMaps([{ normal: map() }]);
    expect(mesh.material.colorNode).toBe(bakedColour);
    expect(source.normalNode).toBeNull();
    scene.dispose();
  });

  test('a lightmapped interior binds the glTF base texture, not its byte-domain copy', () => {
    const scene = lighting();
    const { binder, bound } = recordingBinder();
    scene.setMaterialMapBinder(binder);
    const base = new Texture({ height: 1, width: 1 });
    const root = new Group();
    root.add(
      new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: base }))
    );
    const [material] = convertLightmappedMaterials(
      root,
      new Texture(),
      undefined,
      undefined,
      scene
    );
    if (material === undefined) throw new Error('no material');
    const [target] = bound;
    expect(target?.materialMapBases()).toEqual([base]);
    const authoredKey = material.customProgramCacheKey();
    target?.applyMaterialMaps([{ normal: map() }]);
    expect(material.customProgramCacheKey()).not.toBe(authoredKey);
    material.dispose();
    expect(bound.size).toBe(0);
    scene.dispose();
  });

  test('switching the binder re-binds every target; none leaves them authored', () => {
    const scene = lighting();
    const first = recordingBinder();
    const second = recordingBinder();
    scene.setMaterialMapBinder(first.binder);
    const root = new Group();
    root.add(
      new Mesh(
        new BoxGeometry(),
        new MeshStandardMaterial({ map: new Texture() })
      )
    );
    convertNodeMaterials(root, scene);
    expect(first.bound.size).toBe(1);
    scene.setMaterialMapBinder(second.binder);
    expect(first.bound.size).toBe(0);
    expect(second.bound.size).toBe(1);
    scene.setMaterialMapBinder(undefined);
    expect(second.bound.size).toBe(0);
    scene.dispose();
  });
});
