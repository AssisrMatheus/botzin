import { describe, expect, test } from 'bun:test';
import { materialColor } from 'three/tsl';
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import { createSceneLighting } from '../stack/scene-lighting.ts';
import { WORLD_1_SUN } from '../world/world-environment.ts';
import { convertNodeMaterials, createActorFade } from './node-materials.ts';

describe('glTF node materials', () => {
  test('preserves shared maps and alpha while using the standard TSL colour graph', () => {
    const map = new Texture();
    const source = new MeshStandardMaterial({
      map,
      opacity: 0.5,
      transparent: true
    });
    const root = new Group();
    const first = new Mesh(new BoxGeometry(), source);
    const second = new Mesh(new BoxGeometry(), [source, source]);
    root.add(first, second);

    convertNodeMaterials(root);

    expect(first.material).toBeInstanceOf(MeshStandardNodeMaterial);
    expect(first.material.colorNode).toBe(materialColor);
    expect(first.material.map).toBe(map);
    expect(first.material.opacity).toBe(0.5);
    expect(first.material.transparent).toBe(true);
    expect(second.material).toEqual([first.material, first.material]);
  });

  test('teleport fades only the actor and restores its shared materials on removal', () => {
    const actor = new Group();
    const model = new Mesh(
      new BoxGeometry(),
      new MeshStandardMaterial({ opacity: 0.8 })
    );
    actor.add(model);
    const lighting = createSceneLighting(
      { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
      WORLD_1_SUN
    );
    convertNodeMaterials(actor, lighting, 'dynamic');
    const peer = model.clone();
    const shared = model.material;
    const fade = createActorFade();
    fade.update(actor, 0.25);
    expect(model.material.opacity).toBe(0.2);
    expect(peer.material.opacity).toBe(0.8);
    expect(model.material.customProgramCacheKey()).toBe(
      shared.customProgramCacheKey()
    );
    const mounted = peer.clone();
    actor.add(mounted);
    fade.update(actor, 0.5);
    expect(mounted.material.opacity).toBe(0.4);
    fade.dispose();
    expect(model.material).toBe(shared);
    expect(mounted.material).toBe(shared);
    shared.dispose();
    model.geometry.dispose();
    lighting.dispose();
  });

  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  test('a lit shape keeps its Classic program key while baked and gets its own once real-time (T-453)', () => {
    const lighting = createSceneLighting(
      { shadowMap: { enabled: false } } as unknown as WebGPURenderer,
      WORLD_1_SUN
    );
    const root = new Group();

    root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));

    const [material] = convertNodeMaterials(root, lighting);
    // The baked key is the base class's own (`MeshBasicNodeMaterial.prototype.customProgramCacheKey`), as before T-453.
    const classicKey = material?.customProgramCacheKey();

    expect(classicKey).toBe(
      MeshBasicNodeMaterial.prototype.customProgramCacheKey.call(material)
    );
    expect(classicKey).not.toContain('realtime');
    lighting.setModel('realtime');
    expect(material?.customProgramCacheKey()).toBe(
      `${String(classicKey)}:realtime`
    );
    lighting.setModel('baked');
    expect(material?.customProgramCacheKey()).toBe(classicKey);
    material?.dispose();
    expect(lighting.describe()).not.toHaveProperty('model');
    lighting.dispose();
  });
});
