import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMaterialsUnlit } from '@gltf-transform/extensions';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

import { parseShape } from './shape.ts';

const assets = resolve(import.meta.dirname, '../../../work/assets');
const converted = resolve(import.meta.dirname, '../../../work/converted');
const folder = 'data/shapes/player/bot01';
const dts = join(assets, folder, 'player.dts');
const glb = join(converted, folder, 'player.glb');

/** Decodes an image to raw RGBA and returns a sampler by pixel column and row from the top. */
const decode = async (input: Buffer | Uint8Array) => {
  const { data, info } = await sharp(input)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  /** RGBA of the texel at `(column, row)`, row 0 being the top scanline (GBitmap row 0, glTF v = 0). */
  const texel = (column: number, row: number) => {
    const start = (row * info.width + column) * 4;

    return Array.from(data.subarray(start, start + 4));
  };

  return { height: info.height, texel, width: info.width };
};

// work/ is git-ignored original data (spec: docs/specs/release/versions.md#static-release-staging), so this only runs where the files were copied and converted.
describe.skipIf(!existsSync(dts) || !existsSync(glb))(
  'texture V convention',
  () => {
    test('glTF TEXCOORD_0 equals the stored DTS tvert, and the converted texture sampled there is the source texel', async () => {
      const shape = parseShape(new Uint8Array(readFileSync(dts)));

      expect(shape).not.toBeInstanceOf(Error);

      if (shape instanceof Error) {
        return;
      }

      const io = new NodeIO().registerExtensions([
        EXTTextureWebP,
        KHRMaterialsUnlit
      ]);
      const root = (await io.read(glb)).getRoot();
      const node = root
        .listNodes()
        .find((candidate) => candidate.getSkin() && candidate.getMesh());
      const primitive = node?.getMesh()?.listPrimitives()[0];
      const texture = primitive?.getMaterial()?.getBaseColorTexture();
      const uv = primitive?.getAttribute('TEXCOORD_0')?.getArray();
      const meshIndex = Number(
        (node?.getExtras() as undefined | { dtsMesh?: number })?.dtsMesh
      );
      const source = shape.tables.meshes[meshIndex]?.texCoords;
      const textureName = String(
        (
          primitive?.getMaterial()?.getExtras() as
            undefined | { dts?: { texture?: string } }
        )?.dts?.texture
      );

      expect(uv).toBeDefined();
      expect(source).toBeDefined();
      expect(texture).not.toBeNull();

      const image = texture?.getImage();

      if (!uv || !source || !image) {
        return;
      }

      const converted = await decode(image);
      const original = await decode(
        readFileSync(join(assets, folder, textureName))
      );

      expect(converted.width).toBe(original.width);
      expect(converted.height).toBe(original.height);

      // A fixed spread of vertices; both texels are read with v measured from the top scanline.
      const vertices = uv.length / 2;
      let sampled = 0;

      for (
        let vertex = 0;
        vertex < vertices;
        vertex += Math.ceil(vertices / 40)
      ) {
        const u = source[vertex * 2] ?? 0;
        const v = source[vertex * 2 + 1] ?? 0;

        // No flip: the glTF coordinate is the DTS coordinate.
        expect(uv[vertex * 2]).toBe(u);
        expect(uv[vertex * 2 + 1]).toBe(v);

        // Repeat wrap, then the texel at (u * w, v * h) counted from the top, as GBitmap rows are uploaded.
        /** Repeat wrap of one coordinate into [0, 1). */
        const wrap = (value: number) => value - Math.floor(value);
        const column = Math.min(
          converted.width - 1,
          Math.floor(wrap(u) * converted.width)
        );
        const row = Math.min(
          converted.height - 1,
          Math.floor(wrap(v) * converted.height)
        );

        expect(converted.texel(column, row)).toEqual(
          original.texel(column, row)
        );
        sampled++;
      }

      expect(sampled).toBeGreaterThan(20);
    });
  }
);
