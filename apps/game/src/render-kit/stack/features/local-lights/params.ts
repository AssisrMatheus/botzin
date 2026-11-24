// What a Shadow quality level asks of the Modern local lights (T-463, quality-tiers.md "Shadows and local lights"), and
// the `localLights` lever group of their look values. Pure data: Bun tests run it without a GPU.
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import { defineLevers } from '@botzin/levers/schema';

import { LIGHTNING_SLOTS, MAX_EVENT_LIGHTS, staticBudgetOf } from './pool.ts';

/** How the lights reach the materials: three.js point lights in every lit material, or the screen-space light buffer. */
export type LocalLightMode = 'buffer' | 'pool';

/** What a level builds; `undefined` at `classic` (the Classic lights stay as they are). */
export type LocalLightParams = Readonly<{
  /** Event slots (`lights.maxLocal`). */
  maxLocal: number;
  mode: LocalLightMode;
}>;

/** Reads the level's `lights.*` from a resolver's parameters (`ResolvedSettings.params`). */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const localLightParamsOf = (
  params: Readonly<Record<string, unknown>>
): LocalLightParams | undefined => {
  const mode = params['lights.mode'];
  const max = params['lights.maxLocal'];

  if ((mode !== 'pool' && mode !== 'buffer') || typeof max !== 'number') {
    return undefined;
  }

  return { maxLocal: Math.max(0, Math.min(MAX_EVENT_LIGHTS, max)), mode };
};

/** Whether two levels need a rebuild (a mode or a slot count change; the pool's light set is part of every shader). */
export const localLightsNeedRebuild = (
  left: LocalLightParams | undefined,
  right: LocalLightParams | undefined
) => left?.mode !== right?.mode || left?.maxLocal !== right?.maxLocal;

/** The look values of the local lights: what the data cannot give (emissives.md "Reasoning"). */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const localLightLevers = defineLevers(
  'localLights',
  {
    bufferScale: {
      cite: 'the light buffer resolution against the drawing buffer (quality-tiers.md "Shared inputs": 0.5 for the light buffer); live, resizes the target',
      number: [0.5, 0.25, 1, 0.05]
    },
    decay: {
      cite: 'the falloff exponent of both paths (r187 getDistanceAttenuation). 1 = the stock GL point light, GL_LINEAR_ATTENUATION 1 and no constant or quadratic term (vendor/tge14 lightManager.cc:284-286; HYPOTHESIS for the binary)',
      number: [1, 0, 2, 0.1]
    },
    flashRadius: {
      cite: 'the radius of an explosion light with none in its datablock (owner 2026-11-20: every explosion carries a light); 6 = the lightStartRadius most explosion datablocks give (script:server/weapons/*.cs), look value',
      number: [6, 0, 20, 0.5]
    },
    gain: {
      cite: 'the intensity a datablock colour is drawn at. pi = the stock GL light (diffuse = colour x N.L, no 1/pi), as REALTIME_LIGHT_INTENSITY does for the sun (realtime-lambert.ts); look value',
      number: [Math.PI, 0, 20, 0.05]
    },
    staticShare: {
      cite: 'static emitter slots as a share of lights.maxLocal (emissives.md "Parameters": a budget line of the tier); 0.5 gives 2, 4, 8, 16; rebuilds the pool at low',
      number: [0.5, 0, 0.5, 0.125]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/local-lights/params.ts'
  }
);

/** The levers' live record; the feature reads it each frame. */
export type LocalLightTuning = {
  -readonly [K in keyof typeof localLightLevers.defaults]: number;
};

/** The live tuning (reset on unbind). */
export const localLightTuning: LocalLightTuning = {
  ...localLightLevers.defaults
};

/** The slots a level fills this frame: its events, its static share and the storm's reserved strike slots. */
export const slotBudgetOf = (
  params: LocalLightParams,
  staticShare: number
) => ({
  events: params.maxLocal,
  // Reserved only (the weather phase of T-450 submits the strike flashes); with no flash submitted they cost nothing.
  lightning: params.mode === 'buffer' ? LIGHTNING_SLOTS : 0,
  statics: staticBudgetOf(params.maxLocal, staticShare)
});
