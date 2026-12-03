// T-264: interiors are placed as a `TSStatic` is placed, read from the content's `interiors` list, drawn from shared models, and
// a restart frees what the draw owns.
import { describe, expect, test } from 'bun:test';
import { vec3 } from 'three/tsl';
import {
  BoxGeometry,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Node,
  Object3D,
  Quaternion,
  Vector3
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';

import {
  createMatchInteriors,
  interiorModelUrl,
  readInteriorEntries
} from './interior-view.ts';
import { placeStatic } from './static-view.ts';

const entry = {
  interior: 'buildings/pier/pier.dif',
  name: 'pier',
  position: [26.8192, -324.26, 34.9519],
  rotation: [0, 0, 1, 89.9544],
  scale: [0.5, 0.5, 0.5]
};

/** A model with one mesh, as `dif-to-gltf` writes one. */
const model = () => {
  const root = new Object3D();

  root.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));

  return root;
};

describe('readInteriorEntries', () => {
  test('reads a map list, and none for a map without one', () => {
    const content = { maps: { a: { interiors: [entry] }, b: {} } };

    expect(readInteriorEntries(content, 'a')).toEqual([entry]);
    expect(readInteriorEntries(content, 'b')).toEqual([]);
  });

  test('refuses a path that could leave the interiors folder and a bad transform', () => {
    for (const bad of [
      { ...entry, interior: '../x.dif' },
      { ...entry, interior: 'a/b.glb' },
      { ...entry, position: [1, 2] }
    ]) {
      expect(
        readInteriorEntries({ maps: { a: { interiors: [bad] } } }, 'a')
      ).toBeInstanceOf(Error);
    }
  });

  test('names the converted model beside the original file', () => {
    expect(interiorModelUrl('buildings/pier/pier.dif')).toBe(
      '/__dev/interiors/buildings/pier/pier.glb'
    );
  });
});

describe('createMatchInteriors', () => {
  test('places each holder as the static draw places the same transform', () => {
    const drawn = createMatchInteriors(
      [entry],
      new Map([[entry.interior, model()]])
    );

    if (drawn instanceof Error) throw drawn;
    const placed = placeStatic({ ...entry, shape: entry.interior });
    const holder = drawn.group.children[0];
    const want = new Quaternion().setFromAxisAngle(
      new Vector3(...placed.axis).normalize(),
      placed.angle
    );

    expect(holder?.position.toArray()).toEqual([...placed.position]);
    expect(holder?.scale.toArray()).toEqual([...placed.scale]);
    expect(holder?.quaternion.angleTo(want)).toBeLessThan(1e-6);
    expect(drawn.describe()[0]?.interior).toBe(entry.interior);
  });

  test('shares geometry between instances and frees it once on dispose', () => {
    const shared = model();
    let disposed = 0;
    const mesh = shared.children[0] as Mesh;

    mesh.geometry.addEventListener('dispose', () => {
      disposed += 1;
    });
    const drawn = createMatchInteriors(
      [entry, { ...entry, name: 'again' }],
      new Map([[entry.interior, shared]])
    );

    if (drawn instanceof Error) throw drawn;
    const meshes: Mesh[] = [];

    drawn.group.traverse((node) => {
      if (node instanceof Mesh) meshes.push(node as Mesh);
    });
    expect(meshes).toHaveLength(2);
    expect(meshes[0]?.geometry).toBe(meshes[1]?.geometry);
    drawn.dispose();
    expect(disposed).toBe(1);
    expect(drawn.group.children).toHaveLength(0);
  });

  test('reports a file with no model', () => {
    expect(createMatchInteriors([entry], new Map())).toBeInstanceOf(Error);
  });

  test('draws an instance with an atlas through its own lightmapped materials, and frees them and the atlas', () => {
    const shared = new Object3D();
    const standard = new MeshStandardMaterial();

    shared.add(new Mesh(new BoxGeometry(1, 1, 1), standard));
    const atlas = new DataTexture(new Uint8Array([51, 64, 51, 255]), 1, 1);
    let freed = 0;
    let materialsFreed = 0;

    atlas.addEventListener('dispose', () => {
      freed += 1;
    });
    // `lighting` is read only for an instance without an atlas.
    const drawn = createMatchInteriors(
      [entry, { ...entry, name: 'again' }],
      new Map([[entry.interior, shared]]),
      {
        atlases: [atlas, undefined],
        lighting: {
          /** The fixture's `model`. */
          model: () => 'baked',
          /** The fixture's generated-map registration (no binder: nothing binds). */
          trackMaterialMaps: () => undefined,
          /** Baked-only fixtures have no dynamic materials to register. */
          trackModelMaterial: () => undefined,
          /** The fixture's generated-map release. */
          untrackMaterialMaps: () => undefined
        } as unknown as SceneLighting
      }
    );

    if (drawn instanceof Error) throw drawn;
    const meshes: Mesh[] = [];

    drawn.group.traverse((node) => {
      if (node instanceof Mesh) meshes.push(node as Mesh);
    });
    const lit = meshes[0]?.material as MeshStandardMaterial;

    expect(lit).not.toBe(standard);
    expect((lit as unknown as { lightmap: unknown }).lightmap).toBe(atlas);
    expect(standard.map).toBeNull();
    lit.addEventListener('dispose', () => {
      materialsFreed += 1;
    });
    drawn.dispose();
    expect(freed).toBe(1);
    expect(materialsFreed).toBe(1);
  });
});

describe('interior shadow receiver (T-324)', () => {
  test('a lightmapped interior takes the projected shadows receiver; stock smShadowMask holds InteriorObjectType', () => {
    const shared = new Object3D();

    shared.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
    const receiver = vec3(0.5, 0.5, 0.5) as Node<'vec3'>;
    const atlas = new DataTexture(new Uint8Array([51, 64, 51, 255]), 1, 1);
    const drawn = createMatchInteriors(
      [entry],
      new Map([[entry.interior, shared]]),
      {
        atlases: [atlas],
        lighting: {
          /** The fixture's `model`. */
          model: () => 'baked',
          /** The fixture's generated-map registration (no binder: nothing binds). */
          trackMaterialMaps: () => undefined,
          /** Baked-only fixtures have no dynamic materials to register. */
          trackModelMaterial: () => undefined,
          /** The fixture's generated-map release. */
          untrackMaterialMaps: () => undefined
        } as unknown as SceneLighting,
        shadow: receiver
      }
    );

    if (drawn instanceof Error) throw drawn;
    const meshes: Mesh[] = [];

    drawn.group.traverse((node) => {
      if (node instanceof Mesh) meshes.push(node as Mesh);
    });
    expect((meshes[0]?.material as unknown as { shadow: unknown }).shadow).toBe(
      receiver
    );
    drawn.dispose();
  });
});

describe('rawBaseTexture (T-270)', () => {
  test('is the same image as plain bytes with a mip chain, one per source, freed with it', async () => {
    const { NoColorSpace, SRGBColorSpace, Texture } =
      await import('three/webgpu');
    const { rawBaseTexture } = await import('./interior-materials.ts');
    const image = { height: 1, width: 1 };
    const map = new Texture(image as unknown as HTMLImageElement);

    map.colorSpace = SRGBColorSpace;

    const raw = rawBaseTexture(map);

    expect(raw.image).toBe(image as unknown as HTMLImageElement);
    expect(raw.colorSpace).toBe(NoColorSpace);
    expect(raw.generateMipmaps).toBe(true);
    expect(rawBaseTexture(map)).toBe(raw);

    let freed = false;

    raw.addEventListener('dispose', () => {
      freed = true;
    });
    map.dispose();
    expect(freed).toBe(true);
  });
});
