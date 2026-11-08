// T-154: the projectile's materials against the flags of `projectile.dts`. The flags are the glTF extras the converter
// writes from the shape's material list (`work/converted/data/shapes/weapons/singlecannon/projectile.glb`):
// `blue` flags 99 = selfIlluminating | sWrap | tWrap, `lenz` flags 79 = additive | translucent | sWrap | tWrap
// (`TSMaterialList` bits, `tooling/dts-to-gltf/src/gltf.ts` `MATERIAL_FLAGS`). GLTFLoader gives `blue` (unlit extension)
// a `MeshBasicMaterial` and `lenz` a `MeshStandardMaterial`.
import { describe, expect, test } from 'bun:test';
import {
  AdditiveBlending,
  Color,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NormalBlending,
  Texture
} from 'three/webgpu';

import { unlitEffectMaterial } from './effect-shapes.ts';

describe('the projectile materials', () => {
  test('lenz blends additively with its texture, draws translucent and writes no depth', () => {
    const map = new Texture();
    const source = new MeshStandardMaterial({ map, transparent: true });

    source.userData = {
      dts: { dtsFlagNames: ['additive', 'sWrap', 'translucent', 'tWrap'] }
    };

    const made = unlitEffectMaterial(source);

    expect(made.map).toBe(map);
    expect(made.blending).toBe(AdditiveBlending);
    expect(made.transparent).toBe(true);
    expect(made.depthWrite).toBe(false);
    expect(made.color.equals(new Color(1, 1, 1))).toBe(true);
  });

  test('blue is the self-lit opaque sphere with its texture', () => {
    const map = new Texture();
    const source = new MeshBasicMaterial({ map });

    source.userData = {
      dts: { dtsFlagNames: ['selfIlluminating', 'sWrap', 'tWrap'] }
    };

    const made = unlitEffectMaterial(source);

    expect(made.map).toBe(map);
    expect(made.blending).toBe(NormalBlending);
    expect(made.transparent).toBe(false);
    expect(made.depthWrite).toBe(true);
  });
});
