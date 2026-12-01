// The Modern half of the one fog model (T-455; ADR 0015 Decision 6): the map's seeded layer list, the `fog` levers'
// tuning, the underwater switch, and the uniforms the layer fog node reads. It holds values only; the fog feature
// (`features/fog.ts`) builds the node from it when a Volumetrics level above `classic` asks for the layers, so Classic
// creates a few uniform objects and draws nothing from them.
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
import type { FogSky } from './world-fog.ts';

import { setHorizonRamp } from './horizon-layer.ts';
import { activeLook } from './modern-look.ts';
import { createLayerFogUniforms } from './world-fog-layers-node.ts';
import {
  type FogLayerTuning,
  type FogLook,
  IDENTITY_TUNING,
  MAX_FOG_LAYERS,
  type Rgb,
  seedFogLook,
  tintFogLook,
  tuneFogLook
} from './world-fog-layers.ts';

/** The mission fog as the `fog` levers move it (`sky-look.ts` `MissionFog`). */
type MissionFogValues = Readonly<{
  color: Rgb;
  distance: number;
  visibleDistance: number;
}>;

/** Creates the Modern fog's state over a map's sky. */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const createModernFog = (sky: FogSky) => {
  const uniforms = createLayerFogUniforms();
  let mission: MissionFogValues = {
    color: sky.fogColor,
    distance: sky.fogStart ?? sky.fogDistance,
    visibleDistance: sky.visibleDistance
  };
  let tuning: FogLayerTuning = IDENTITY_TUNING;
  // T-465: a rain map's near-ground gain while Modern rain draws (time-of-day-weather.md 4.3), 0 otherwise.
  let rainGain = 0;
  let submerged = false;
  // The sky's horizon tint (T-460): 1 unless the Modern sky reports a lever-moved sun.
  let skyTint: Rgb = [1, 1, 1];
  let look: FogLook = seedFogLook(sky, { look: activeLook.fog });
  /** Reseeds from the mission values, applies the tuning and writes the active list into the uniforms. */
  const apply = () => {
    look = tuneFogLook(
      seedFogLook(
        {
          fogColor: mission.color,
          fogDistance: mission.distance,
          ...(sky.fogVolumes === undefined
            ? {}
            : { fogVolumes: sky.fogVolumes }),
          visibleDistance: mission.visibleDistance
        },
        { look: activeLook.fog, skyAffect: tuning.skyAffect }
      ),
      rainGain === 0
        ? tuning
        : { ...tuning, densityScale: tuning.densityScale * (1 + rainGain) }
    );
    look = tintFogLook(look, skyTint);
    uniforms.setLayers(submerged ? look.underwater : look.layers, look.range);
    uniforms.skyAffect.value = look.skyAffect;
    uniforms.horizonBlend.value = tuning.horizonBlend;
    uniforms.setMarchSteps(tuning.marchSteps);
    // T-517 Part I: the horizon layer's geometry share follows the original's fog ramp as the levers move it.
    setHorizonRamp(mission.distance, mission.visibleDistance);
    lookVersion = activeLook.version;
  };
  /** The `activeLook.version` the layers were seeded from (T-467). */
  let lookVersion = -1;

  apply();
  // T-467: a `look` lever (or a map's look) moved: reseed once, on the frame that draws the fog (two compares, nothing
  // allocated otherwise; the uniform's value is the one `apply` wrote).
  uniforms.skyAffect.onFrameUpdate(() => {
    if (activeLook.version !== lookVersion) apply();

    return look.skyAffect;
  });

  return {
    /** The layer slots a node must unroll so the map's list and the underwater list both fit without a rebuild. */
    layerSlots: () =>
      Math.min(
        MAX_FOG_LAYERS,
        Math.max(look.layers.length, look.underwater.length)
      ),
    /** The tuned look now (plain data, for `describe` and the feature scene's check). */
    look: () => look,
    /** Follows the `fog` levers' mission values (colour, distances): the distance layer is reseeded from them. */
    setMission: (next: MissionFogValues) => {
      mission = next;
      apply();
    },
    /**
     * The rain's fog gain (T-465): the layers' density times `1 + gain` while a rain map draws Modern rain; 0 restores
     * them. A value write and a reseed, never per frame (the particle feature calls it on a change).
     */
    // spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
    setRainGain: (gain: number) => {
      if (gain === rainGain) return;
      rainGain = gain;
      apply();
    },
    /** The sky-to-fog hook (T-460): the Modern sky's horizon tint for a lever-moved sun; `[1, 1, 1]` is the mission's. */
    setSkyTint: (next: Rgb) => {
      if (
        next[0] === skyTint[0] &&
        next[1] === skyTint[1] &&
        next[2] === skyTint[2]
      )
        return;
      skyTint = next;
      apply();
    },
    /** Switches to the underwater medium while the eye is submerged (fog.md "Underwater"); a value write, no rebuild. */
    setSubmerged: (next: boolean) => {
      if (next === submerged) return;
      submerged = next;
      apply();
    },
    /** Applies the `fog` levers' Modern values. */
    setTuning: (next: FogLayerTuning) => {
      tuning = next;
      apply();
    },
    /** Whether the underwater list is the active one. */
    submerged: () => submerged,
    uniforms
  };
};

/** The Modern fog state: the success value of {@link createModernFog}. */
export type ModernFog = ReturnType<typeof createModernFog>;
