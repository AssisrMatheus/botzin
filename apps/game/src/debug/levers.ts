// Installs the lever registry for a debug build opened with `?debug` (ADR 0019 Decisions 3-4): creates it, binds the
// groups, applies `?levers=`, mounts the Inspector panel when `?inspector` asks for it, and returns the console commands
// for `window.botzin.levers`. The owner (`Game.tsx`) calls `dispose` on unmount. Reached only by `await import()` behind
// `DEBUG_BUILD && ?debug`, so it and the registry never enter a production bundle.
import { createRegistry } from '@botzin/levers/registry';
import { createLogger } from '@botzin/log/logger';

import { effectsLevers, effectsParams } from '../effects/effects-params.ts';
import {
  bloomLevers,
  bloomParams
} from '../render-kit/stack/features/bloom-params.ts';
import {
  gradeLevers,
  gradeParams,
  toneLevers,
  toneParams
} from '../render-kit/stack/features/tone-params.ts';
import {
  skyCloudLevers,
  skyCloudParams
} from '../render-kit/stack/sky-cloud-params.ts';
import {
  skyBansLevers,
  skyBansParams
} from '../render-kit/stack/sky-params.ts';
import {
  missionWallLevers,
  missionWallParams
} from '../render-kit/world/mission-area-wall-params.ts';
import { cameraLevers, cameraParams } from '../renderer/camera-params.ts';
import {
  lightningLevers,
  lightningParams
} from '../renderer/lightning-params.ts';
import { radarLevers, radarParams } from '../renderer/radar-params.ts';
import {
  sunFlareLevers,
  sunFlareParams
} from '../renderer/sun-flare-params.ts';
import {
  trajectoryAidLevers,
  trajectoryAidParams
} from '../renderer/trajectory-aid-params.ts';
import { createTestState, testLevers } from './test-levers.ts';

const log = createLogger().scope('levers');

/** Resolves after the next animation frame, so a `set` resolves once the frame that shows its value was queued. */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

/** Logs one lever warning. */
const warn = (message: string) => {
  log.warn(message);
};

/** A binding over one key of a state object. */
const cell = <T extends object, K extends keyof T>(state: T, key: K) => {
  /** Reads the key. */
  const read = () => state[key];
  /** Writes the key. */
  const write = (value: T[K]) => {
    state[key] = value;
  };

  return { read, write };
};

/** Creates the registry, binds every group, applies the URL and mounts the panel on request. */
export const installLevers = async ({
  inspector,
  search
}: {
  inspector: boolean;
  search: string;
}) => {
  const registry = createRegistry({ afterFrame: nextFrame, warn });
  const state = createTestState();
  const unbind = [
    registry.bind(testLevers, {
      gain: cell(state, 'gain'),
      mode: cell(state, 'mode'),
      muted: cell(state, 'muted'),
      tint: cell(state, 'tint')
    }),
    // T-151: the camera's distances and constants; the camera reads `cameraParams` each frame.
    registry.bind(cameraLevers, {
      botMaxDist: cell(cameraParams, 'botMaxDist'),
      botMinDist: cell(cameraParams, 'botMinDist'),
      botOrbitRotPitch: cell(cameraParams, 'botOrbitRotPitch'),
      cameraRadius: cell(cameraParams, 'cameraRadius'),
      cameraSpeed: cell(cameraParams, 'cameraSpeed'),
      collisionAdjust: cell(cameraParams, 'collisionAdjust'),
      headDecay: cell(cameraParams, 'headDecay'),
      itemMaxDist: cell(cameraParams, 'itemMaxDist'),
      itemMinDist: cell(cameraParams, 'itemMinDist'),
      itemRotPitch: cell(cameraParams, 'itemRotPitch'),
      orbitFollowIdleTicks: cell(cameraParams, 'orbitFollowIdleTicks'),
      orbitFollowLerp: cell(cameraParams, 'orbitFollowLerp'),
      orbitMaxDist: cell(cameraParams, 'orbitMaxDist'),
      orbitMinDist: cell(cameraParams, 'orbitMinDist'),
      orbitRotPitch: cell(cameraParams, 'orbitRotPitch')
    }),
    // T-150: SingleCannon's effects; the effects read `effectsParams` each frame.
    registry.bind(effectsLevers, {
      debris: cell(effectsParams, 'debris'),
      encodedAdditive: cell(effectsParams, 'encodedAdditive'),
      exactAdditive: cell(effectsParams, 'exactAdditive'),
      lightGain: cell(effectsParams, 'lightGain'),
      particles: cell(effectsParams, 'particles'),
      shakeScale: cell(effectsParams, 'shakeScale'),
      shapes: cell(effectsParams, 'shapes'),
      trail: cell(effectsParams, 'trail'),
      worldEmitters: cell(effectsParams, 'worldEmitters')
    }),
    // T-156: the trajectory aid; the aid reads `trajectoryAidParams` each frame.
    registry.bind(trajectoryAidLevers, {
      ceilingOverride: cell(trajectoryAidParams, 'ceilingOverride'),
      halfSize: cell(trajectoryAidParams, 'halfSize'),
      opacity: cell(trajectoryAidParams, 'opacity'),
      show: cell(trajectoryAidParams, 'show')
    }),
    // T-203: the lightning bolt; `lightning.ts` reads `lightningParams` each frame.
    registry.bind(lightningLevers, {
      decodeColour: cell(lightningParams, 'decodeColour'),
      intensity: cell(lightningParams, 'intensity'),
      jitterHz: cell(lightningParams, 'jitterHz'),
      widthScale: cell(lightningParams, 'widthScale')
    }),
    // T-207: the mission area wall; the wall reads `missionWallParams` each frame.
    registry.bind(missionWallLevers, {
      encodedBlend: cell(missionWallParams, 'encodedBlend'),
      fadeDistance: cell(missionWallParams, 'fadeDistance')
    }),
    // T-245: the sky bans' blend domain; the sky reads `skyBansParams` each frame.
    registry.bind(skyBansLevers, {
      encodedBlend: cell(skyBansParams, 'encodedBlend')
    }),
    // T-231: the sky's cloud layers; the sky reads `skyCloudParams` each frame (`preview` when the environment loads).
    registry.bind(skyCloudLevers, {
      enabled: cell(skyCloudParams, 'enabled'),
      encodedBlend: cell(skyCloudParams, 'encodedBlend'),
      maxLayers: cell(skyCloudParams, 'maxLayers'),
      preview: cell(skyCloudParams, 'preview')
    }),
    // T-217: the sun flare's blend domain; the flare reads `sunFlareParams` each frame.
    registry.bind(sunFlareLevers, {
      encodedBlend: cell(sunFlareParams, 'encodedBlend')
    }),
    // T-132: selective bloom; the bloom node reads `bloomParams` each frame.
    registry.bind(bloomLevers, {
      radius: cell(bloomParams, 'radius'),
      strength: cell(bloomParams, 'strength'),
      threshold: cell(bloomParams, 'threshold')
    }),
    // Modern look development: the tone curve and the colour grade read these each frame (`features/tone-grade.ts`).
    registry.bind(toneLevers, {
      contrast: cell(toneParams, 'contrast'),
      curve: cell(toneParams, 'curve'),
      enabled: cell(toneParams, 'enabled'),
      exposure: cell(toneParams, 'exposure'),
      midOut: cell(toneParams, 'midOut'),
      saturation: cell(toneParams, 'saturation'),
      shoulder: cell(toneParams, 'shoulder'),
      whitePoint: cell(toneParams, 'whitePoint')
    }),
    registry.bind(gradeLevers, {
      enabled: cell(gradeParams, 'enabled'),
      lut: cell(gradeParams, 'lut'),
      strength: cell(gradeParams, 'strength')
    }),
    // T-160: the radar; it reads `radarParams` each frame.
    registry.bind(radarLevers, {
      botPointSize: cell(radarParams, 'botPointSize'),
      compassAlpha: cell(radarParams, 'compassAlpha'),
      radiusScale: cell(radarParams, 'radiusScale'),
      range: cell(radarParams, 'range'),
      show: cell(radarParams, 'show'),
      targetPointSize: cell(radarParams, 'targetPointSize')
    })
  ];

  await registry.applyUrl(search);

  const unmount = inspector
    ? (await import('./lever-panel.ts')).mountLeverPanel(registry, {
        onMissing: warn
      })
    : undefined;

  return {
    commands: registry.commands,
    /** Removes the panel's groups, unbinds every group and drops the registry. */
    dispose: () => {
      unmount?.();

      for (const release of unbind) {
        release();
      }

      registry.dispose();
    }
  };
};
