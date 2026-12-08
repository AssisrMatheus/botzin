import { afterEach, expect, test } from 'bun:test';
import { BufferGeometry } from 'three/webgpu';

import {
  selectBackend,
  setRendererPreference
} from '../../engine/backends/backend.ts';
import {
  createFloatRecords,
  RECORD_TEXTURE_WIDTH,
  recordTextureSize
} from './float-records.ts';

afterEach(() => {
  setRendererPreference('auto');
  Reflect.deleteProperty(globalThis, 'document');
});

// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
test('the record texture holds every float in whole rows', () => {
  expect(recordTextureSize(1)).toEqual({
    height: 1,
    width: RECORD_TEXTURE_WIDTH
  });
  expect(recordTextureSize(RECORD_TEXTURE_WIDTH + 1).height).toBe(2);
  expect(recordTextureSize(0).height).toBe(1);
});

test('on WebGPU the records are a storage buffer on the geometry', () => {
  const geometry = new BufferGeometry();
  const records = createFloatRecords(24, geometry, 'records');

  expect(records.array).toHaveLength(24);
  expect(geometry.getAttribute('records')).toBe(records.buffer);
  expect(records.buffer.array).toBe(records.array);
});

test('on the WebGL 2 fallback the records are a texture, and the CPU still sees exactly its floats', async () => {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      /** A browser that has WebGL 2: the probe's scratch canvas gets a context. */
      createElement: () => ({
        /** The scratch context, with no extension to lose it with. */
        getContext: () => ({
          /** No `WEBGL_lose_context`. */
          getExtension: () => null
        })
      })
    }
  });
  setRendererPreference('webgl2');
  expect(await selectBackend()).toBe('webgl2');

  const geometry = new BufferGeometry();
  const records = createFloatRecords(
    RECORD_TEXTURE_WIDTH + 8,
    geometry,
    'records'
  );

  expect(records.array).toHaveLength(RECORD_TEXTURE_WIDTH + 8);
  // Nothing rides on the geometry as a vertex attribute: WebGL 2 would read it per vertex.
  expect(geometry.getAttribute('records')).toBeUndefined();
  // The texture's backing store is the padded buffer the CPU view writes into.
  expect(records.array.buffer.byteLength).toBe(RECORD_TEXTURE_WIDTH * 2 * 4);
  records.array[3] = 7;
  expect(new Float32Array(records.array.buffer)[3]).toBe(7);
  geometry.dispose();
});
