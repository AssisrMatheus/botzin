// The local lights of the explosions the port does not draw (T-463, owner 2026-11-20: "make sure that the projectile and
// its particles are emissive; also for explosions"): every weapon's impact carries its explosion datablock's light in
// Modern, even where only SingleCannon's explosion is drawn (T-150 scoped the effects to it). A fixed set of slots is
// started by the simulation's explosion events and aged by the frame; each live slot submits the datablock's ramp
// (`Explosion::registerLights`: radius and colour linear from start to end over the lifetime) or, for an explosion with
// no light in its datablock, a flash of its first particle colour at the `localLights.flashRadius` look value fading to
// zero. Nothing is allocated per explosion; the oldest slot is reused when all are busy. Classic submits nothing.
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
import type { LocalLightSink } from '../../render-kit/stack/features/local-lights/pool.ts';

import {
  type ExplosionLight,
  explosionLightOf,
  projectileLightOf
} from '../../render-kit/stack/features/emissive/emissive-decisions.ts';
import { localLightTuning } from '../../render-kit/stack/features/local-lights/params.ts';

/** The slots: more than the original's projectiles of one volley can explode at once (`numProjectiles` is at most 8). */
export const FLASH_SLOTS = 16;

/** One slot. */
type Slot = {
  ageMs: number;
  light: ExplosionLight | undefined;
  x: number;
  y: number;
  z: number;
};

/** The explosion light of each weapon's impact, resolved once by weapon id (no lookup per event after the first). */
const lightOfWeapon = new Map<string, ExplosionLight | undefined>();

/** The weapon's dry explosion light (`ProjectileData.explosion` then its `ExplosionData`), cached. */
const weaponExplosionLight = (weapon: string) => {
  if (!lightOfWeapon.has(weapon)) {
    const name = projectileLightOf(weapon)?.explosion;

    lightOfWeapon.set(
      weapon,
      name === undefined || name === '' ? undefined : explosionLightOf(name)
    );
  }

  return lightOfWeapon.get(weapon);
};

/** Creates the slots over the scene lighting's local light sink. */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const createExplosionFlashes = (sink: LocalLightSink) => {
  const slots: Slot[] = Array.from({ length: FLASH_SLOTS }, () => ({
    ageMs: 0,
    light: undefined,
    x: 0,
    y: 0,
    z: 0
  }));

  return {
    /** Ages every slot by `ms` and submits the live ones while the Modern local lights are on. */
    frame: (ms: number) => {
      // An indexed loop: `for...of` left an iterator per frame in the all-classic match (T-466 allocation gate).
      for (let index = 0; index < FLASH_SLOTS; index += 1) {
        const slot = slots[index];
        const light = slot?.light;

        if (slot === undefined || light === undefined) continue;

        slot.ageMs += ms;
        if (slot.ageMs >= light.lifetimeMs) {
          slot.light = undefined;
          continue;
        }

        if (!sink.active) continue;

        const t = slot.ageMs / Math.max(1, light.lifetimeMs);
        const radius = light.flash
          ? localLightTuning.flashRadius
          : light.startRadius + (light.endRadius - light.startRadius) * t;
        const fade = light.flash ? 1 - t : 1;

        sink.submit(
          'explosion',
          slot.x,
          slot.y,
          slot.z,
          radius,
          (light.startColour[0] +
            (light.endColour[0] - light.startColour[0]) * t) *
            fade,
          (light.startColour[1] +
            (light.endColour[1] - light.startColour[1]) * t) *
            fade,
          (light.startColour[2] +
            (light.endColour[2] - light.startColour[2]) * t) *
            fade,
          1
        );
      }
    },
    /** The live slots (a test reads it). */
    live: () => slots.filter((slot) => slot.light !== undefined).length,
    /** Clears every slot (a match restart). */
    reset: () => {
      for (const slot of slots) slot.light = undefined;
    },
    /**
     * Starts the explosion light of `weapon`'s impact at a Torque point, lifted half a metre off the surface; the oldest
     * slot is reused when every slot is live.
     */
    start: (
      weapon: string,
      x: number,
      y: number,
      z: number,
      light = weaponExplosionLight(weapon)
    ) => {
      if (light === undefined) return;

      let slot = slots[0];

      for (const candidate of slots) {
        if (candidate.light === undefined) {
          slot = candidate;
          break;
        }

        if (slot === undefined || candidate.ageMs > slot.ageMs)
          slot = candidate;
      }

      if (slot === undefined) return;

      slot.ageMs = 0;
      slot.light = light;
      // Torque (x, y, z) to scene axes (x, z, -y).
      slot.x = x;
      slot.y = z + 0.5;
      slot.z = -y;
    }
  };
};

/** The flashes: the value of {@link createExplosionFlashes}. */
export type ExplosionFlashes = ReturnType<typeof createExplosionFlashes>;
