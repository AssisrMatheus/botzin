// World-anchored labels, drawn in the WebGPU canvas (docs/specs/game/shell.md, "World labels"). A label is a
// camera-facing sprite at a world position with a constant size on screen, in device pixels, so it never grows
// with distance and never lives in the DOM. Text is rasterised once per string and pixel ratio.
import { materialColor } from 'three/tsl';
import {
  type Camera,
  CanvasTexture,
  LinearFilter,
  type Object3D,
  PerspectiveCamera,
  Sprite,
  SpriteNodeMaterial,
  SRGBColorSpace
} from 'three/webgpu';

import { markScreenAnchored } from '../../../render-kit/stack/features/hud-velocity.ts';

/** Label look, in CSS pixels; each is multiplied by the pixel ratio when drawn. */
const LOOK = {
  fontPx: 14,
  gapPx: 24,
  padX: 8,
  padY: 5
} as const;

/** Pill colour; `frame-probe.ts` finds the label by it. */
const PILL = '#ff00ff';

/** Rasterises text on a pill to a canvas texture, one texel per device pixel. */
const drawLabel = (text: string, dpr: number) => {
  const canvas = document.createElement('canvas');
  // WHY: a software canvas. On the real-GPU Chrome 156 harness (Wayland, Vulkan) an accelerated 2D canvas reads back
  // and uploads as all zeros (a bare `fillRect` then `getImageData` returned [0,0,0,0] on a data: page too, 2026-11-17), so the label
  // texture was empty; `willReadFrequently` keeps the canvas on the CPU, as `gui-font.ts` does.
  const context = canvas.getContext('2d', { willReadFrequently: true });

  if (context === null) {
    throw new Error('2D canvas is unavailable');
  }

  const font = `${String(LOOK.fontPx * dpr)}px system-ui, sans-serif`;

  context.font = font;

  const width = Math.ceil(
    context.measureText(text).width + LOOK.padX * 2 * dpr
  );
  const height = Math.ceil((LOOK.fontPx + LOOK.padY * 2) * dpr);

  canvas.width = width;
  canvas.height = height;
  // Resizing a canvas resets its context state, so the font is set again.
  context.font = font;
  context.fillStyle = PILL;
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#ffffff';
  context.textBaseline = 'middle';
  context.fillText(text, LOOK.padX * dpr, height / 2 + dpr * 0.5);

  const texture = new CanvasTexture(canvas);

  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;

  return { height, texture, width };
};

/** Creates the label layer for one scene. */
export const createWorldLabels = () => {
  type Label = {
    drawn: ReturnType<typeof drawLabel>;
    sprite: Sprite;
    text: string;
  };
  const labels = new Map<string, Label>();
  // The same labels in insertion order, for the per-frame loop: a Map iterator would be allocated every pass.
  const labelList: Label[] = [];
  let dpr = 1;
  let visible = true;

  /** Adds a label that follows `anchor`; replaces any label with the same id. */
  const add = (id: string, text: string, anchor: Object3D) => {
    remove(id);

    const drawn = drawLabel(text, dpr);
    const material = new SpriteNodeMaterial({
      depthTest: false,
      map: drawn.texture,
      sizeAttenuation: false,
      transparent: true
    });
    const sprite = new Sprite(material);

    sprite.material.colorNode = materialColor;
    // A billboard: no motion in the velocity attachment, so motion blur leaves the tag sharp (T-457).
    markScreenAnchored(material);
    sprite.renderOrder = 1000;
    sprite.visible = visible;
    anchor.add(sprite);
    const label: Label = { drawn, sprite, text };

    labels.set(id, label);
    labelList.push(label);
  };

  /** Removes a label and frees its texture. */
  const remove = (id: string) => {
    const label = labels.get(id);

    if (label === undefined) {
      return;
    }

    label.sprite.removeFromParent();
    label.sprite.material.dispose();
    label.drawn.texture.dispose();
    labels.delete(id);
    labelList.splice(labelList.indexOf(label), 1);
  };

  /** Redraws every label's text for a new pixel ratio. */
  const setPixelRatio = (next: number) => {
    if (next === dpr) {
      return;
    }

    dpr = next;

    for (const label of labels.values()) {
      label.drawn.texture.dispose();
      label.drawn = drawLabel(label.text, dpr);
      label.sprite.material.map = label.drawn.texture;
      label.sprite.material.needsUpdate = true;
    }
  };

  /** Shows or hides every label. */
  const setVisible = (next: boolean) => {
    visible = next;

    for (const label of labels.values()) {
      label.sprite.visible = next;
    }
  };

  /**
   * Sets each sprite's scale so its texels land 1:1 on device pixels. With `sizeAttenuation: false` a unit quad
   * spans `projection[1][1] * scale.y` NDC height in perspective, so the scale is `2 * px / (H * P11)`.
   * Per-frame work: it writes into the sprites in place.
   */
  const update = (camera: Camera, deviceHeight: number) => {
    if (!(camera instanceof PerspectiveCamera)) {
      return;
    }

    const perPixel = 2 / (deviceHeight * camera.projectionMatrix.elements[5]);

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop: `for...of` allocates an iterator and a result object per step in V8's baseline optimising tier (`work/t-327/bench`).
    for (let index = 0; index < labelList.length; index += 1) {
      const label = labelList[index];

      if (label === undefined) {
        continue;
      }

      const { drawn, sprite } = label;

      sprite.scale.set(drawn.width * perPixel, drawn.height * perPixel, 1);
      // Bottom edge sits `gapPx` above the anchor, centred horizontally.
      sprite.center.set(0.5, -(LOOK.gapPx * dpr) / drawn.height);
    }
  };

  /** Frees every label. */
  const dispose = () => {
    for (const id of [...labels.keys()]) {
      remove(id);
    }
  };

  return { add, dispose, remove, setPixelRatio, setVisible, update };
};
