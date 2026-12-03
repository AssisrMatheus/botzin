// Live texture quality swaps (`world-textures.ts` scene views). A changed texture quality replaces each texture of an
// active scene in place: the `Texture` object every material, TSL node and clone already holds takes the new file's
// pixels, so geometry, materials, skeletons and animation state are untouched and the old pixels stay drawn until the
// new file has decoded. three.js supports a texture used again after `dispose()`: the renderer frees its GPU texture on
// the event and creates a new one from the texture's current source on its next use, and the node observer refreshes
// the materials bound to it (`renderers/common/Textures.js`, `NodeMaterialObserver.js`, r187).
import type { GLTF, GLTFReference } from 'three/addons/loaders/GLTFLoader.js';

import {
  LinearFilter,
  type Material,
  NearestFilter,
  type Object3D,
  type Texture
} from 'three/webgpu';

/** Cache listeners that track the GPU size of each live texture. */
const pixelListeners = new WeakMap<Texture, Set<() => void>>();

/**
 * Subscribes to successful replacements after the new texture data is installed.
 * @param texture the texture whose data is tracked
 * @param notify called with its new source and mip levels available
 * @returns a function that removes this subscription
 */
export const onTexturePixelsReplaced = (
  texture: Texture,
  notify: () => void
): (() => void) => {
  const listeners = pixelListeners.get(texture) ?? new Set<() => void>();
  listeners.add(notify);
  pixelListeners.set(texture, listeners);
  return () => {
    listeners.delete(notify);
  };
};

/** The textures being swapped right now: their `dispose` event is the swap's GPU release, not the owner's. */
const swapping = new WeakSet<Texture>();

/** Textures that copy another's pixels with their own colour space and sampler (`interior-materials.ts` `rawBaseTexture`). */
const followers = new WeakMap<Texture, Set<Texture>>();

/**
 * Whether a texture's `dispose` event comes from a quality swap (the texture stays in use with new pixels). A listener
 * that frees something with the texture must ignore it.
 * @param texture the texture
 * @returns true during the swap's release
 */
export const isTextureSwapping = (texture: Texture) => swapping.has(texture);

/**
 * Makes `copy` follow `texture` through quality swaps: when `texture` takes a new file's pixels, `copy` takes them too,
 * keeping its own colour space, sampler and mip rule. The link ends when either is disposed for good.
 * @param texture the texture the scene's loader owns
 * @param copy a texture sharing its pixels (`texture.clone()`)
 */
export const followTexture = (texture: Texture, copy: Texture) => {
  let set = followers.get(texture);
  if (set === undefined) {
    set = new Set();
    followers.set(texture, set);
  }
  set.add(copy);
  /** Removes the follower when either texture is permanently disposed. */
  const forget = () => {
    if (isTextureSwapping(texture) || isTextureSwapping(copy)) return;
    followers.get(texture)?.delete(copy);
    texture.removeEventListener('dispose', forget);
    copy.removeEventListener('dispose', forget);
  };
  texture.addEventListener('dispose', forget);
  copy.addEventListener('dispose', forget);
};

/** The flags three's uploaders branch on; each is an own property set by its texture class's constructor. */
type Kind = { isCompressedTexture?: boolean; isDataTexture?: boolean };

/** Whether a texture is sampled with a mip chain. */
const mipmapped = (texture: Texture) =>
  texture.minFilter !== LinearFilter && texture.minFilter !== NearestFilter;

/**
 * Gives `target` the pixels of `next` in place: the same object with `next`'s source, mip levels, format and kind, its
 * own colour space, wrap, filters and transform kept. A raw single-level file gets a generated chain when `target` is
 * sampled with mips (`TextureLoader` parity); a compressed or raw file with its own chain keeps it. Followers take the
 * same pixels. The GPU texture is released and created again on its next use.
 * @param target the texture in use
 * @param next the decoded replacement (not in use; only its data is taken)
 */
export const replaceTexturePixels = (target: Texture, next: Texture) => {
  swapping.add(target);
  try {
    target.dispose();
  } finally {
    swapping.delete(target);
  }
  const kind = next as Kind;
  const into = target as unknown as Kind;
  into.isCompressedTexture = kind.isCompressedTexture === true;
  into.isDataTexture = kind.isDataTexture === true;
  target.source = next.source;
  target.format = next.format;
  target.type = next.type;
  target.internalFormat = next.internalFormat;
  target.unpackAlignment = next.unpackAlignment;
  target.premultiplyAlpha = next.premultiplyAlpha;
  target.flipY = false;
  if (kind.isCompressedTexture === true || next.mipmaps.length > 1) {
    target.mipmaps = next.mipmaps;
    target.generateMipmaps = false;
  } else {
    target.mipmaps = [];
    target.generateMipmaps = mipmapped(target);
  }
  target.userData.ktx2ColorSpace = next.userData.ktx2ColorSpace as unknown;
  target.needsUpdate = true;
  for (const notify of pixelListeners.get(target) ?? []) notify();
  for (const copy of followers.get(target) ?? [])
    replaceTexturePixels(copy, next);
};

/** Every texture a material holds, by property (maps and any node-material field holding one). */
const texturesOf = (material: Material) =>
  (Object.values(material) as unknown[]).filter(
    (value): value is Texture =>
      typeof value === 'object' &&
      value !== null &&
      (value as Partial<Texture>).isTexture === true
  );

/**
 * The live textures of a loaded glTF by glTF texture index: each texture the loader associated with an index, and every
 * texture of the scene's and the loader's materials sharing such a texture's pixels (the loader's `texCoord` clones),
 * IFL frame materials included (they are loader dependencies, not scene nodes).
 * @param gltf the loaded asset
 * @returns texture index to the textures holding its pixels
 */
export const gltfTextureSlots = (gltf: GLTF) => {
  const slots = new Map<number, Set<Texture>>();
  const bySource = new Map<unknown, number>();
  const materials = new Set<Material>();
  // GLTFLoader also associates derived materials whose original has no reference.
  const associations: ReadonlyMap<
    Material | Object3D | Texture,
    GLTFReference | undefined
  > = gltf.parser.associations;
  for (const [object, reference] of associations) {
    const index = reference?.textures;
    if (
      (object as Partial<Texture>).isTexture === true &&
      index !== undefined
    ) {
      const texture = object as Texture;
      let set = slots.get(index);
      if (set === undefined) {
        set = new Set();
        slots.set(index, set);
      }
      set.add(texture);
      bySource.set(texture.source, index);
    }
    if ((object as Partial<Material>).isMaterial === true)
      materials.add(object as Material);
  }
  for (const scene of gltf.scenes)
    scene.traverse((node: Object3D) => {
      const material = (node as { material?: Material | Material[] }).material;
      if (material === undefined) return;
      for (const entry of Array.isArray(material) ? material : [material])
        materials.add(entry);
    });
  for (const material of materials)
    for (const texture of texturesOf(material)) {
      const index = bySource.get(texture.source);
      if (index !== undefined) slots.get(index)?.add(texture);
    }
  return slots;
};
