// The overlay layers the output stage composites over the encoded frame: a scene's 2D-over-3D elements (the match's
// nameplates, wind arrow and radar) each render into their own target, and the frame takes them as texture samples in
// the output pass instead of one extra full-screen draw each. A layer whose input did not change keeps its target, so
// it costs no render at all that frame (T-374; work/t-360/alloc/report.md E1).

import type { Node, Texture } from 'three/webgpu';

import {
  float,
  screenCoordinate,
  select,
  texture,
  uniform,
  vec2,
  vec4
} from 'three/tsl';
import { DataTexture, Vector4 } from 'three/webgpu';

/** How many overlay layers every render stack has (the match uses three: nameplates, wind arrow, radar). */
export const OVERLAY_LAYERS = 3;

/** One layer: what its owner writes. Nothing here allocates. */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export type OverlayLayer = {
  /** Hides the layer: the output stage samples nothing for it. */
  readonly hide: () => void;
  /**
   * Shows `source` (premultiplied alpha, display values, first row on top) over the device-pixel rectangle at
   * (`x`, `y`) of size `width` by `height` of the output. The texture is bound once; a later call with the same
   * texture only moves the rectangle.
   */
  readonly show: (
    source: Texture,
    x: number,
    y: number,
    width: number,
    height: number
  ) => void;
  /** Whether the layer is shown now. */
  readonly visible: () => boolean;
};

/** The layers and the composite the output stage applies. */
export type OverlayLayers = {
  /** Composites every shown layer, in index order, over `color` (the encoded frame) with premultiplied source-over. */
  readonly composite: (color: Node<'vec4'>) => Node<'vec4'>;
  /** Frees the placeholder texture. */
  readonly dispose: () => void;
  /** The layers, bottom first. */
  readonly layers: readonly [OverlayLayer, OverlayLayer, OverlayLayer];
  /**
   * Shows only the layers whose bit is set in `mask` until `restore` (a capture that defines its own content, such as
   * the match's read-back with only the nameplates). Returns the mask of the layers that were visible.
   */
  readonly only: (mask: number) => number;
  /** Puts back the visibility `only` returned. */
  readonly restore: (mask: number) => void;
};

/**
 * Makes `count` overlay layers. Each samples its texture where the output fragment lies inside its rectangle and
 * blends `src + dst * (1 - src.a)` with the destination's alpha kept, the blend the overlays' own composite draws used
 * (`OneFactor`, `OneMinusSrcAlphaFactor`; alpha `ZeroFactor`, `OneFactor`).
 */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export const createOverlayLayers = (): OverlayLayers => {
  const placeholder = new DataTexture(new Uint8Array(4), 1, 1);

  placeholder.needsUpdate = true;

  /** Makes one layer's nodes and its write methods. */
  const makeSlot = () => {
    const box = uniform(new Vector4(0, 0, 1, 1));
    const on = uniform(0);
    // The fragment's place in the rectangle, 0 to 1 from its top-left corner (the target's first row is its top).
    const local = vec2(
      screenCoordinate.x.sub(box.x).div(box.z),
      screenCoordinate.y.sub(box.y).div(box.w)
    );
    // One node per layer, built with its coordinate: `show` rebinds this node's texture, so the graph never changes.
    const sample = texture(placeholder, local);
    const inside = local.x
      .greaterThanEqual(0)
      .and(local.x.lessThan(1))
      .and(local.y.greaterThanEqual(0))
      .and(local.y.lessThan(1))
      .and(on.greaterThan(0.5));
    let shown = false;
    let bound: Texture = placeholder;

    const layer: OverlayLayer = {
      /** Turns the layer off. */
      hide: () => {
        shown = false;
        on.value = 0;
      },
      /** Binds the texture if it changed and places the layer's rectangle. */
      show: (source, x, y, width, height) => {
        if (source !== bound) {
          bound = source;
          sample.value = source;
        }

        const rect = box.value;

        rect.x = x;
        rect.y = y;
        rect.z = width;
        rect.w = height;
        shown = true;
        on.value = 1;
      },
      /** Whether the layer is shown. */
      visible: () => shown
    };

    return { inside, layer, on, sample };
  };
  const slots = [makeSlot(), makeSlot(), makeSlot()] as const;

  /** One layer over `color`: the sample inside the rectangle while the layer is on, else nothing. */
  /**
   * One layer over `color`: inside its rectangle, `src + dst * (1 - src.a)` (the overlays' former composite draws' blend),
   * computed in the shader on the unquantised frame; outside it the colour passes through untouched.
   */
  const over = (
    color: Node<'vec4'>,
    slot: (typeof slots)[number]
  ): Node<'vec4'> => {
    const keep = float(1).sub(slot.sample.a);
    const blended = slot.sample.rgb.add(color.rgb.mul(keep));

    return vec4(select(slot.inside, blended, color.rgb), color.a);
  };

  return {
    /** Every layer over the encoded colour, bottom first. */
    composite: (color) => slots.reduce<Node<'vec4'>>(over, color),
    /** Frees the placeholder texture. */
    dispose: () => {
      placeholder.dispose();
    },
    layers: [slots[0].layer, slots[1].layer, slots[2].layer],
    /** Turns on only the masked layers that are shown; returns the shown mask. */
    only: (mask) => {
      let was = 0;

      for (let index = 0; index < slots.length; index += 1) {
        const slot = slots[index];

        if (slot === undefined) {
          continue;
        }

        if (slot.layer.visible()) {
          was |= 1 << index;
        }

        slot.on.value =
          (mask & (1 << index)) !== 0 && slot.layer.visible() ? 1 : 0;
      }

      return was;
    },
    /** Turns the layers of `mask` back on. */
    restore: (mask) => {
      for (let index = 0; index < slots.length; index += 1) {
        const slot = slots[index];

        if (slot !== undefined) {
          slot.on.value = (mask & (1 << index)) !== 0 ? 1 : 0;
        }
      }
    }
  };
};
