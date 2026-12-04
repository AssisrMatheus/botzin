import { describe, expect, test } from 'bun:test';
import { materialColor } from 'three/tsl';
import {
  AddEquation,
  AdditiveBlending,
  Bone,
  BoxGeometry,
  CustomBlending,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  NodeFrame,
  NormalBlending,
  OneMinusSrcColorFactor,
  Skeleton,
  SkinnedMesh,
  Texture,
  type WebGPURenderer,
  ZeroFactor
} from 'three/webgpu';

import { createSceneLighting } from '../stack/scene-lighting.ts';
import { WORLD_1_SUN } from '../world/world-environment.ts';
import {
  applyDtsMaterialFlags,
  convertNodeMaterials,
  createActorFade,
  FADE_TWIN_OF,
  mappedSurface
} from './node-materials.ts';

describe('glTF node materials', () => {
  test('generated maps share the base UV channel and live matrix, including a manually authored transform', () => {
    const base = new Texture();
    base.channel = 1;
    const detail = new Texture();
    const surface = mappedSurface({ roughness: detail }, base);
    const graph = surface?.roughness;
    if (!graph) throw new Error('no roughness graph');
    const values = new Set<unknown>();
    const names = new Set<unknown>();
    graph.traverse((node) => {
      if ('value' in node && node.value === base.matrix) {
        base.repeat.set(2, 3);
        base.offset.set(0.25, 0.5);
        base.rotation = 0.4;
        base.center.set(0.5, 0.5);
        node.update(new NodeFrame());
        expect(base.matrix.elements).not.toEqual(detail.matrix.elements);
        base.matrixAutoUpdate = false;
        base.matrix.identity();
        node.update(new NodeFrame());
        expect(base.matrix.elements).toEqual(detail.matrix.elements);
      }
      if ('value' in node) values.add(node.value);
      if ('_attributeName' in node) names.add(node._attributeName);
    });
    expect(values.has(base.matrix)).toBe(true);
    expect(names.has('uv1')).toBe(true);
  });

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

  // T-552: a faded twin draws for each mesh, kept from one fade to the next, so no render object changes state.
  test('teleport fades only the actor through kept twins and restores its shared materials', () => {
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
    const twin = model.children[0] as Mesh<BoxGeometry, MeshStandardMaterial>;
    expect(twin.userData[FADE_TWIN_OF]).toBe(model);
    expect(twin.geometry).toBe(model.geometry);
    expect(twin.visible).toBe(true);
    expect(twin.material.opacity).toBe(0.2);
    expect(twin.material.transparent).toBe(true);
    expect(twin.material.customProgramCacheKey()).toBe(
      shared.customProgramCacheKey()
    );
    // The mesh itself wears a never-drawn stand-in; the peer keeps the shared material.
    expect(model.material.visible).toBe(false);
    expect(peer.material).toBe(shared);
    const mounted = peer.clone();
    actor.add(mounted);
    fade.update(actor, 0.5);
    expect(twin.material.opacity).toBe(0.4);
    expect(
      (mounted.children[0] as Mesh<BoxGeometry, MeshStandardMaterial>).material
        .opacity
    ).toBe(0.4);
    // The fade ends: the meshes draw themselves, the twins wait hidden and come back unchanged at the next fade.
    fade.end();
    expect(model.material).toBe(shared);
    expect(mounted.material).toBe(shared);
    expect(twin.visible).toBe(false);
    const faded = twin.material;
    fade.update(actor, 0.5);
    expect(model.children).toEqual([twin]);
    expect(twin.material).toBe(faded);
    expect(twin.visible).toBe(true);
    fade.dispose();
    expect(model.material).toBe(shared);
    expect(mounted.material).toBe(shared);
    expect(model.children).toEqual([]);
    expect(mounted.children).toEqual([]);
    shared.dispose();
    model.geometry.dispose();
    lighting.dispose();
  });

  // T-552: a projected-shadow slot draws its caster's meshes by a layer; the twin follows the mesh's layers.
  test('a fade twin takes the layers of its mesh, also those set after it was made', () => {
    const actor = new Group();
    const model = new Mesh(
      new BoxGeometry(),
      new MeshStandardMaterial({ opacity: 0.8 })
    );

    actor.add(model);
    model.layers.enable(5);
    const fade = createActorFade();

    fade.update(actor, 0.5);
    const twin = model.children[0] as Mesh;

    expect(twin.layers.isEnabled(5)).toBe(true);
    fade.end();
    model.layers.enable(7);
    fade.update(actor, 0.5);
    expect(twin.layers.isEnabled(7)).toBe(true);
    fade.dispose();
    model.material.dispose();
  });

  test('a skinned twin binds the same skeleton and bind matrix', () => {
    const bone = new Bone();
    const skeleton = new Skeleton([bone]);
    const body = new SkinnedMesh(new BoxGeometry(), new MeshStandardMaterial());
    const actor = new Group();
    body.add(bone);
    body.bind(skeleton);
    actor.add(body);
    const fade = createActorFade();
    fade.update(actor, 0.5);
    const twin = body.children.find(
      (child) => child.userData[FADE_TWIN_OF] === body
    ) as SkinnedMesh;
    expect(twin).toBeInstanceOf(SkinnedMesh);
    expect(twin.skeleton).toBe(skeleton);
    expect(twin.bindMatrix.equals(body.bindMatrix)).toBe(true);
    fade.dispose();
    body.geometry.dispose();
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

  // spec: docs/specs/game/engine/render-kit.md#materials
  // Stock `TSMesh::setMaterial` (`vendor/Torque-Marble-Blast-Gold/engine/ts/tsMesh.cc:776-852`):
  // translucent, additive and subtractive DTS flags set GL blend state and disable depth writes.
  test('maps DTS material flags and fractional object visibility to stock blend state', () => {
    const translucent = new MeshBasicNodeMaterial();
    translucent.userData = { dts: { dtsFlagNames: ['translucent'] } };
    applyDtsMaterialFlags(translucent);
    expect(translucent.transparent).toBe(true);
    expect(translucent.depthWrite).toBe(false);
    expect(translucent.blending).toBe(NormalBlending);

    // Binary cutout (alphaMode MASK -> alphaTest > 0) stays opaque with depth writes.
    const cutout = new MeshBasicNodeMaterial({ alphaTest: 0.5 });
    cutout.userData = { dts: { dtsFlagNames: ['translucent'] } };
    applyDtsMaterialFlags(cutout);
    expect(cutout.transparent).toBe(false);
    expect(cutout.depthWrite).toBe(true);

    const additive = new MeshBasicNodeMaterial();
    additive.userData = { dts: { dtsFlagNames: ['additive', 'translucent'] } };
    applyDtsMaterialFlags(additive);
    expect(additive.transparent).toBe(true);
    expect(additive.depthWrite).toBe(false);
    expect(additive.blending).toBe(AdditiveBlending);

    const subtractive = new MeshBasicNodeMaterial();
    subtractive.userData = { dts: { dtsFlagNames: ['subtractive'] } };
    applyDtsMaterialFlags(subtractive);
    expect(subtractive.transparent).toBe(true);
    expect(subtractive.depthWrite).toBe(false);
    expect(subtractive.blending).toBe(CustomBlending);
    expect(subtractive.blendEquation).toBe(AddEquation);
    expect(subtractive.blendSrc).toBe(ZeroFactor);
    expect(subtractive.blendDst).toBe(OneMinusSrcColorFactor);

    // Stock `MeshObjectInstance::render` (`tsShapeInstance.cc:1842-1905`) + `TSMesh::setFade` (`tsMesh.cc:1038-1048`):
    // a mesh with default visibility in `(0.01, 0.99]` blends at that opacity without writing depth, while an opaque
    // sibling sharing the same source material stays opaque.
    const shared = new MeshBasicMaterial();
    shared.userData = { dts: { dtsFlagNames: ['selfIlluminating'] } };
    const fadedMesh = new Mesh<BoxGeometry, Material>(
      new BoxGeometry(),
      shared
    );
    fadedMesh.userData = { dtsVisibility: 0.2 };
    const opaqueMesh = new Mesh<BoxGeometry, Material>(
      new BoxGeometry(),
      shared
    );
    const root = new Group();
    root.add(fadedMesh, opaqueMesh);

    const [fadedMat, opaqueMat] = convertNodeMaterials(root);
    if (fadedMat === undefined || opaqueMat === undefined) {
      throw new Error('missing converted materials');
    }

    expect(fadedMat).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(opaqueMat).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(fadedMesh.material).toBe(fadedMat);
    expect(opaqueMesh.material).toBe(opaqueMat);
    expect(fadedMat).not.toBe(opaqueMat);
    expect(fadedMat.opacity).toBeCloseTo(0.2, 5);
    expect(fadedMat.transparent).toBe(true);
    expect(fadedMat.depthWrite).toBe(false);
    expect(fadedMat.blending).toBe(NormalBlending);
    expect(opaqueMat.opacity).toBe(1);
    expect(opaqueMat.transparent).toBe(false);
    expect(opaqueMat.depthWrite).toBe(true);
  });
});
