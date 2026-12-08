// The float records an instanced effect reads in its vertex stage (particles, smoke trails, the trajectory aid): the
// CPU writes one flat array, the shader reads it by index. On WebGPU the array is a read-only storage buffer. The
// WebGL 2 fallback has no storage buffers a vertex stage can index freely, so there the same array backs a one-channel
// float texture read with `textureLoad` (INV-PLATFORM-001, ADR 0066).
// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
import { int, ivec2, storage, textureLoad } from 'three/tsl';
import {
  type BufferGeometry,
  DataTexture,
  FloatType,
  NearestFilter,
  type Node,
  RedFormat,
  StorageBufferAttribute
} from 'three/webgpu';

import { currentBackend } from '../../engine/backends/backend.ts';

/** The texel width of the WebGL 2 record texture: far under every WebGL 2 size limit, and a row is one cache line run. */
export const RECORD_TEXTURE_WIDTH = 1024;

/** The texture size that holds `length` floats, one per texel. */
export const recordTextureSize = (length: number) => ({
  height: Math.max(1, Math.ceil(length / RECORD_TEXTURE_WIDTH)),
  width: RECORD_TEXTURE_WIDTH
});

/** A flat float array the CPU writes and an instanced vertex stage reads by index. */
export type FloatRecords = {
  /** The floats the CPU writes: exactly `length` of them on both backends. */
  readonly array: Float32Array;
  /** The storage attribute over `array` (WebGPU's source; on WebGL 2 it only keeps the shape other features expect). */
  readonly buffer: StorageBufferAttribute;
  /** The float at `index`, as a node for the vertex stage. */
  readonly element: (index: Node<'uint'>) => Node<'float'>;
  /** Tells the GPU copy that `array` changed. */
  readonly markChanged: () => void;
};

/**
 * Creates the records of one effect. `name` is the attribute name the storage buffer rides on the geometry with, so
 * the geometry's disposer frees it; the WebGL 2 texture is freed on the same `dispose` event.
 */
export const createFloatRecords = (
  length: number,
  geometry: BufferGeometry,
  name: string
): FloatRecords => {
  if (currentBackend() !== 'webgl2') {
    const array = new Float32Array(length);
    const buffer = new StorageBufferAttribute(array, 1);

    geometry.setAttribute(name, buffer);

    const node = storage(buffer, 'float', length).toReadOnly();

    return {
      array,
      buffer,
      /** Reads the storage buffer. */
      element: (index) => node.element(index),
      /** Uploads the storage buffer again. */
      markChanged: () => {
        buffer.needsUpdate = true;
      }
    };
  }

  const { height, width } = recordTextureSize(length);
  // The texture needs whole rows; the CPU sees only the `length` floats it asked for.
  const backing = new Float32Array(width * height);
  const array = backing.subarray(0, length);
  const map = new DataTexture(backing, width, height, RedFormat, FloatType);

  map.minFilter = NearestFilter;
  map.magFilter = NearestFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;

  /** Frees the texture with the geometry that owns the effect. */
  const release = () => {
    geometry.removeEventListener('dispose', release);
    map.dispose();
  };

  geometry.addEventListener('dispose', release);

  return {
    array,
    buffer: new StorageBufferAttribute(array, 1),
    /** Reads the texel that holds the float. */
    element: (index) => {
      const at = int(index);

      return textureLoad(map, ivec2(at.mod(width), at.div(width))).x;
    },
    /** Uploads the texture again. */
    markChanged: () => {
      map.needsUpdate = true;
    }
  };
};
