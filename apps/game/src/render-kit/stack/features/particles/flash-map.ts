// The lightning flash map (T-465, time-of-day-weather.md 4.4 "The flash map"): a square half-float map over a window
// of the world centred on the camera, holding the scalar light of the live flashes at each column, written by one 2D
// compute pass (one invocation a texel) on the frames a flash is live and cleared once after. The weather stage reads it
// to light the ground under the storm and the cloud deck in the sky (`weather-stage.ts`). The page's sketch also
// attenuates by the cloud map between the flash and the texel; the Modern clouds do not expose their map to this
// feature, so the falloff is `I x r0^2 / ( d^2 + r0^2 )` alone (normalised to the flash's intensity at its own point;
// `r0` 100 m as the page). Sizes 128, 256 and 512 by level (quality-tiers.md "Particles and weather").
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import {
  float,
  Fn,
  If,
  instanceIndex,
  int,
  ivec2,
  Loop,
  textureStore,
  uint,
  uniform,
  uniformArray,
  vec2,
  vec4
} from 'three/tsl';
import {
  HalfFloatType,
  LinearFilter,
  type Node,
  StorageTexture,
  Vector2,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

/** Flashes the map sums at once (time-of-day-weather.md 4.4: at most 4). */
export const FLASH_SLOTS = 4;

/** The window's side in metres: the storm box of swamp (500 m) and deadcolony (400 m) and the view past it. */
export const FLASH_WINDOW = 2000;

/** The falloff's core radius in metres (`r0`, time-of-day-weather.md 4.4). */
const R0 = 100;

/** Creates the map at `size` texels a side. */
export const createFlashMap = (size: number) => {
  const map = new StorageTexture(size, size);

  map.name = 'weather: flash map';
  map.type = HalfFloatType;
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.generateMipmaps = false;

  // xz of each flash (scene metres), y unused, w its envelope times intensity; 0 is no flash.
  const flashes = uniformArray(
    Array.from({ length: FLASH_SLOTS }, () => new Vector4()),
    'vec4'
  );
  const origin = uniform(new Vector2());
  const count = size * size;
  const kernel = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const cell = ivec2(
        int(instanceIndex.mod(uint(size))),
        int(instanceIndex.div(uint(size)))
      );
      const p = origin.add(
        vec2(cell).add(0.5).div(size).sub(0.5).mul(FLASH_WINDOW)
      );
      const sum = float(0).toVar();

      Loop(FLASH_SLOTS, ({ i }) => {
        const flash = flashes.element(i) as unknown as Node<'vec4'>;
        const d = p.sub(flash.xz);

        sum.addAssign(flash.w.mul(R0 * R0).div(d.dot(d).add(R0 * R0)));
      });
      textureStore(map, cell, vec4(sum, 0, 0, 1));
    });
  })()
    .compute(count)
    .setName('weather: flash map');
  const computeList = [kernel];
  let clear = true;

  return {
    /** Frees the map and the pass. */
    dispose: () => {
      map.dispose();
      kernel.dispose();
    },
    /** Sets slot `index` to a flash at scene `(x, z)` of strength `w` (0 clears it). */
    flash: (index: number, x: number, z: number, w: number) => {
      flashes.array[index] = (flashes.array[index] as Vector4).set(x, 0, z, w);
    },
    map,
    origin: origin.value,
    /** Dispatches while a flash is live, and once more after the last, so the map reads 0 between strikes. */
    run: (renderer: WebGPURenderer, live: boolean) => {
      if (!live && clear) return;
      clear = !live;
      void renderer.compute(computeList);
    },
    size,
    /** The window's centre and side, scene metres, as the stage reads them. */
    window: { origin: origin.value, span: FLASH_WINDOW }
  };
};

/** One flash map. */
export type FlashMap = ReturnType<typeof createFlashMap>;
