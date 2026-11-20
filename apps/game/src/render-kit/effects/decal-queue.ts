// The decal manager's queue (T-185): the cap and the lifetime of the footprints a bot leaves. Stock `DecalManager`
// (`vendor/tge14/$HWNDPARENT/engine/sim/decalManager.cc`, read, nothing copied): `smMaxNumDecals = 256` and
// `smDecalTimeout = 5000` (`:17-18`), `addDecal` drops the oldest decal when the queue holds `smMaxNumDecals` (`:257-262`), and
// `prepRenderImage` frees a decal older than the timeout and fades one in the last quarter of its life (`:311-326`).
// Botzin's values are the stock defaults: the globals the `$pref::Decal::maxNumDecals` and `::decalTimeout` variables name
// (`bin:0x7450c0`, `bin:0x7450a0`, registered at `bin:0x5e9cf0`) hold `0x100` at `bin:0x904038` and `0x1388` at `bin:0x90403c`,
// and `$pref::decalsOn` is `1` at `bin:0x904034` (a read of the unpacked executable's initialised data); no script sets any of
// them (`grep -rn "Decal::" work/scripts` finds nothing). The queue here is the port's fixed ring: no allocation after creation.

/** `DecalManager::smMaxNumDecals` (`decalManager.cc:17`; `bin:0x904038` = 256). */
export const MAX_DECALS = 256;
/** `DecalManager::smDecalTimeout`, ms (`decalManager.cc:18`; `bin:0x90403c` = 5000). */
export const DECAL_TIMEOUT_MS = 5000;
/** The fade starts at three quarters of the timeout (`prepRenderImage`, `(3 * smDecalTimeout) / 4`). */
export const DECAL_FADE_START_MS = (3 * DECAL_TIMEOUT_MS) / 4;

/** The alpha test, `glAlphaFunc(GL_GREATER, 0.1)` (`renderDecal`; state at the draw, `work/t-211/original/icecrack-real/draws.tsv`). */
export const DECAL_ALPHA_TEST = 0.1;

/**
 * One channel of the framebuffer after the decal's `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` with `GL_MODULATE` and colour
 * `(1, 1, 1, fade)`: `dst * (1 - a) + texel * a` on the stored 8-bit sRGB values, `a = texelAlpha * fade` (T-209).
 */
export const decalBlend = (dst: number, texel: number, alpha: number) =>
  dst * (1 - alpha) + texel * alpha;

/** What a decal's opacity is at an age: 1 until the fade starts, then down to 0 at the timeout (`decalManager.cc:321-326`). */
export const decalFade = (ageMs: number) =>
  ageMs > DECAL_TIMEOUT_MS
    ? 0
    : ageMs > DECAL_FADE_START_MS
      ? 1 - (ageMs - DECAL_FADE_START_MS) / (DECAL_TIMEOUT_MS / 4)
      : 1;

/**
 * A clock in milliseconds handed to {@link createDecalQueue}'s `purgeFrom`. A class, not a `{ ms: 0 }` literal: every
 * one-key `ms` literal shares one hidden class, and tailwind-merge's `{ ms: scaleMargin() }` (the UI's `cn`, T-413) tags
 * its field, after which each double written to it is a new heap number per frame (T-415; `docs/research/hud-allocation.md`,
 * cause 2).
 */
export class MsClock {
  /** The time in milliseconds. */
  ms = 0;
}

/** A fixed ring of the live decals, oldest first, each with the time it was added. */
export const createDecalQueue = (capacity = MAX_DECALS) => {
  const born = new Float64Array(capacity);
  let head = 0;
  let count = 0;

  /**
   * Frees every decal older than the timeout, the time read from `clock.ms`; they are the oldest, so they are at the head
   * (`prepRenderImage`). A double read from a field and passed to a call that is not inlined is a new heap number every frame
   * (T-400).
   */
  const purgeFrom = (clock: { readonly ms: number }) => {
    while (count > 0 && clock.ms - (born[head] ?? 0) > DECAL_TIMEOUT_MS) {
      head = (head + 1) % capacity;
      count -= 1;
    }
  };
  /** The clock {@link purge} hands to {@link purgeFrom}: one object, rewritten per call. */
  const pace = new MsClock();
  /** {@link purgeFrom} with the time as an argument. */
  const purge = (now: number) => {
    pace.ms = now;
    purgeFrom(pace);
  };

  /**
   * `addDecal`: the slot the new decal takes, the oldest decal's when the queue is full (`mDecalQueue.pop_front()`). The
   * decals older than the timeout go first, as the manager freed them on the frame before. `bornAt` (default `now`) is the time
   * the decal counts from: a dev placement (T-219) passes an earlier one to add a print part-way through its life.
   */
  const add = (now: number, bornAt = now) => {
    purge(now);

    if (count >= capacity) {
      head = (head + 1) % capacity;
      count -= 1;
    }

    const slot = (head + count) % capacity;

    born[slot] = bornAt;
    count += 1;

    return slot;
  };

  /** Forgets every decal (a match restart). */
  const clear = () => {
    head = 0;
    count = 0;
  };

  return {
    add,
    capacity,
    clear,
    purge,
    purgeFrom,
    /** The decals the queue holds. */
    size: () => count
  };
};
