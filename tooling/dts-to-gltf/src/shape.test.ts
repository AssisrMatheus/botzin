import { AssetParseError } from '@botzin/asset-headers/reader';
import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMaterialsUnlit } from '@gltf-transform/extensions';
import { describe, expect, test } from 'bun:test';
import { validateBytes } from 'gltf-validator';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { convertShape } from './convert.ts';
import { parseShape } from './shape.ts';

const assets = resolve(import.meta.dirname, '../../../work/assets');
const player = join(assets, 'data/shapes/player/bot01/player.dts');
const octahedron = join(assets, 'data/shapes/markers/octahedron.dts');
const available = existsSync(player) && existsSync(octahedron);

// work/ is git-ignored original data, so these tests only run where the files were copied (spec: docs/specs/release/versions.md#static-release-staging).
describe.skipIf(!available)('DTS reader on the original files', () => {
  test('reads a v24 skinned player shape with every guard intact', () => {
    const shape = parseShape(new Uint8Array(readFileSync(player)));

    expect(shape).not.toBeInstanceOf(AssetParseError);

    if (shape instanceof AssetParseError) {
      return;
    }

    expect(shape.tables.nodeCount).toBe(41);
    expect(shape.tables.meshes).toHaveLength(24);
    expect(shape.tables.meshes.filter((mesh) => mesh?.skin)).toHaveLength(8);
  });

  test('reads the v18 marker through the old reader', () => {
    const shape = parseShape(new Uint8Array(readFileSync(octahedron)));

    expect(shape).not.toBeInstanceOf(AssetParseError);

    if (shape instanceof AssetParseError) {
      return;
    }

    expect(shape.version).toBe(18);
    expect(shape.tables.nodeCount).toBe(2);
    expect(shape.tables.meshes).toHaveLength(1);
  });

  test('converts a player to a valid glb whose skin reproduces the bind pose in Y-up axes', async () => {
    const dsq = join(assets, 'data/shapes/player/bot01/player_root.dsq');
    const result = await convertShape(player, [dsq], 'webp');

    expect(result).not.toBeInstanceOf(Error);

    if (result instanceof Error) {
      return;
    }

    const validation = await validateBytes(result.bytes);

    expect(validation.issues.numErrors).toBe(0);

    const io = new NodeIO().registerExtensions([
      EXTTextureWebP,
      KHRMaterialsUnlit
    ]);
    const root = (await io.readBinary(result.bytes)).getRoot();
    const node = root.listNodes().find((candidate) => candidate.getSkin());
    const skin = node?.getSkin();
    const primitive = node?.getMesh()?.listPrimitives()[0];

    expect(skin).toBeDefined();

    if (!skin || !primitive) {
      return;
    }

    const positions =
      primitive.getAttribute('POSITION')?.getArray() ?? new Float32Array(0);
    const joints =
      primitive.getAttribute('JOINTS_0')?.getArray() ?? new Uint16Array(0);
    const weights =
      primitive.getAttribute('WEIGHTS_0')?.getArray() ?? new Float32Array(0);
    const inverseBind =
      skin.getInverseBindMatrices()?.getArray() ?? new Float32Array(0);
    const jointNodes = skin.listJoints();
    let worst = 0;

    // glTF skinning: sum of weight * jointWorld * inverseBind * v. Torque is Z-up with +Y forward, so the rest pose
    // must come out as the original vertex mapped (x, y, z) -> (-x, z, y): a proper rotation that faces +Z.
    for (let vertex = 0; vertex < positions.length / 3; vertex++) {
      const source = [0, 1, 2].map((axis) => positions[vertex * 3 + axis] ?? 0);
      const skinned = [0, 0, 0];

      for (let slot = 0; slot < 4; slot++) {
        const weight = weights[vertex * 4 + slot] ?? 0;
        const jointIndex = joints[vertex * 4 + slot] ?? 0;

        if (weight === 0) {
          continue;
        }

        const world = jointNodes[jointIndex]?.getWorldMatrix() ?? [];
        const bind = Array.from(
          inverseBind.subarray(jointIndex * 16, jointIndex * 16 + 16)
        );
        /** Applies a column-major 4x4 matrix to a point. */
        const apply = (matrix: readonly number[], point: readonly number[]) =>
          [0, 1, 2].map(
            (row) =>
              (matrix[row] ?? 0) * (point[0] ?? 0) +
              (matrix[4 + row] ?? 0) * (point[1] ?? 0) +
              (matrix[8 + row] ?? 0) * (point[2] ?? 0) +
              (matrix[12 + row] ?? 0)
          );
        const moved = apply(world, apply(bind, source));

        for (let axis = 0; axis < 3; axis++) {
          skinned[axis] = (skinned[axis] ?? 0) + weight * (moved[axis] ?? 0);
        }
      }

      const expected = [-(source[0] ?? 0), source[2] ?? 0, source[1] ?? 0];

      for (let axis = 0; axis < 3; axis++) {
        worst = Math.max(
          worst,
          Math.abs((skinned[axis] ?? 0) - (expected[axis] ?? 0))
        );
      }
    }

    expect(worst).toBeLessThan(1e-3);
  });
});

const swampTree = join(assets, 'data/shapes/scene/tree.dts');

const wallWork = join(assets, 'data/shapes/weapons/wall/wall.dts');
const wallOriginal = resolve(
  import.meta.dirname,
  '../../../originals/game/base/data/shapes/weapons/wall/wall.dts'
);
const wall = existsSync(wallWork) ? wallWork : wallOriginal;
const wallIfl = wall.replace(/\.dts$/u, '.ifl');

// spec: docs/specs/game/engine/render-kit.md#materials
// Stock `TSShapeInstance::animateVisibility` (`tsAnimate.cc:619`) and `MeshObjectInstance::render`
// (`tsShapeInstance.cc:1842-1905`) apply `objectStates[0].vis = 0.2f` via `TSMesh::setFade`, forcing `Translucent`.
test.skipIf(!existsSync(wall) || !existsSync(wallIfl))(
  'the deployed EnergyWall embeds the IFL images on blended 0.2-opacity unlit materials in file order',
  async () => {
    const result = await convertShape(wall, [], 'webp');
    if (result instanceof Error) throw result;

    const expected = readFileSync(wallIfl, 'utf8').trim().split(/\r?\n/u);
    const validation = await validateBytes(result.bytes);
    expect(validation.issues.numErrors).toBe(0);
    const io = new NodeIO().registerExtensions([
      EXTTextureWebP,
      KHRMaterialsUnlit
    ]);
    const root = (await io.readBinary(result.bytes)).getRoot();
    const materials = root.listMaterials();
    const base = materials[0];

    expect(expected).toHaveLength(11);
    expect(
      materials.map((frame) => frame.getBaseColorTexture()?.getName())
    ).toEqual(expected);
    expect(base?.getExtras()).toMatchObject({
      dts: {
        dtsFlags: 0x08000063,
        ifl: 'wall.ifl',
        iflIndex: 0,
        iflOffTimes: expected.map((_, index) =>
          Math.fround(Math.fround(1 / 30) * (index + 1))
        )
      }
    });
    for (const frame of materials) {
      expect(frame.getExtension('KHR_materials_unlit')).toBeDefined();
      expect(frame.getAlphaMode()).toBe('BLEND');
      expect(frame.getBaseColorFactor()[3]).toBeCloseTo(0.2, 5);
      expect(frame.getBaseColorTextureInfo()?.getWrapS()).toBe(10497);
      expect(frame.getBaseColorTextureInfo()?.getWrapT()).toBe(10497);
    }
    const visual = root
      .listNodes()
      .filter((node) => node.getExtras().role === 'visual');
    expect(visual).toHaveLength(4);
    expect(
      visual.every(
        (node) =>
          Math.abs(Number(node.getExtras().dtsVisibility) - 0.2) < 1e-5 &&
          node
            .getMesh()
            ?.listPrimitives()
            .every((primitive) => primitive.getMaterial() === base)
      )
    ).toBe(true);
    const ambient = root
      .listAnimations()
      .find((animation) => animation.getName() === 'ambient');
    expect(ambient?.getExtras()).toMatchObject({
      dts: {
        cyclic: true,
        duration: 0.3666676878929138,
        iflNodes: [0],
        toolBegin: 0
      }
    });
  }
);

test.skipIf(!existsSync(swampTree))(
  'Swamp leaves write depth through a glTF alpha mask',
  async () => {
    const result = await convertShape(swampTree, [], 'webp');

    if (result instanceof Error) throw result;

    const io = new NodeIO().registerExtensions([
      EXTTextureWebP,
      KHRMaterialsUnlit
    ]);
    const root = (await io.readBinary(result.bytes)).getRoot();
    const materials = Object.fromEntries(
      root
        .listMaterials()
        .map((material) => [material.getName(), material.getAlphaMode()])
    );

    expect(materials).toEqual({ tree: 'OPAQUE', treeleafes: 'MASK' });
  }
);
