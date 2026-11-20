// The Modern half of the one fog model (T-455; ADR 0015 Decision 6): the map's seeded layer list, the `fog` levers'
// tuning, the underwater switch, and the uniforms the layer fog node reads. It holds values only; the fog feature
// (`features/fog.ts`) builds the node from it when a Volumetrics level above `classic` asks for the layers, so Classic
// creates a few uniform objects and draws nothing from them.
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
import type { FogSky } from './world-fog.ts';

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
  let submerged = false;
  // The sky's horizon tint (T-460): 1 unless the Modern sky reports a lever-moved sun.
  let skyTint: Rgb = [1, 1, 1];
  let look: FogLook = seedFogLook(sky);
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
        { skyAffect: tuning.skyAffect }
      ),
      tuning
    );
    look = tintFogLook(look, skyTint);
    uniforms.setLayers(submerged ? look.underwater : look.layers, look.range);
    uniforms.skyAffect.value = look.skyAffect;
    uniforms.horizonBlend.value = tuning.horizonBlend;
    uniforms.setMarchSteps(tuning.marchSteps);
  };

  apply();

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
