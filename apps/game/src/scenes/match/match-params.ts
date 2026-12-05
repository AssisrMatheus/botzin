// The lever groups the match binds (T-391, scene-levers.md): the camera, the effects, the trajectory aid, the
// lightning, the mission wall, the sky, the sun flare, the bloom, the tone and grade look development, and the radar. The
// match binds them at `activate` and unbinds them through its scope's disposer, so the registry holds them only while the
// match is the active scene. Group names and lever keys are the ones the groups always had: `?levers=` and the console
// commands address the same keys. Pure data and calls on the injected binder: no registry module is imported, so nothing
// of the registry reaches a production bundle (INV-LEVERS-002).
import type { EngineLevers } from '../../engine/engine.ts';

import { cell } from '../../engine/lever-cell.ts';
import {
  groundDropLevers,
  groundDropModeCell,
  groundDropParams
} from '../../render-kit/animation/ground-drop-params.ts';
import {
  audioLevers,
  positionalModeCell
} from '../../render-kit/audio/audio-params.ts';
import {
  detailFadeLevers,
  detailFadeParams
} from '../../render-kit/shapes/detail-fade.ts';
import {
  bloomLevers,
  bloomParams
} from '../../render-kit/stack/features/bloom-params.ts';
import {
  lensLevers,
  lensParams
} from '../../render-kit/stack/features/lens-params.ts';
import {
  gradeLevers,
  gradeParams,
  toneLevers,
  toneParams
} from '../../render-kit/stack/features/tone-params.ts';
import {
  modernLookLevers,
  modernLookParams
} from '../../render-kit/stack/modern-look.ts';
import {
  skyCloudLevers,
  skyCloudParams
} from '../../render-kit/stack/sky-cloud-params.ts';
import {
  skyBansLevers,
  skyBansParams
} from '../../render-kit/stack/sky-params.ts';
import {
  missionWallLevers,
  missionWallParams
} from '../../render-kit/world/mission-area-wall-params.ts';
import { cameraLevers, cameraParams } from '../../renderer/camera-params.ts';
import {
  lightningLevers,
  lightningParams
} from '../../renderer/lightning-params.ts';
import { netSmoothingLevers, netSmoothingParams } from './correction-params.ts';
import { effectsLevers, effectsParams } from './data/effects-params.ts';
import { radarLevers, radarParams } from './hud/radar-params.ts';
import {
  trajectoryAidLevers,
  trajectoryAidParams
} from './hud/trajectory-aid-params.ts';
import { sunFlareLevers, sunFlareParams } from './world/sun-flare-params.ts';

/** The groups the match binds, in binding order: what `bindMatchLevers` registers, by name. */
// spec: docs/specs/game/engine/scene-levers.md#rules
export const MATCH_LEVER_GROUPS: readonly string[] = [
  cameraLevers.name,
  effectsLevers.name,
  trajectoryAidLevers.name,
  lightningLevers.name,
  missionWallLevers.name,
  skyBansLevers.name,
  skyCloudLevers.name,
  sunFlareLevers.name,
  bloomLevers.name,
  toneLevers.name,
  modernLookLevers.name,
  gradeLevers.name,
  lensLevers.name,
  radarLevers.name,
  detailFadeLevers.name,
  netSmoothingLevers.name,
  groundDropLevers.name,
  audioLevers.name
];

/** T-457: the lens look values; the lens stages read `lensParams` each frame (also bound by the feature scenes). */
// spec: docs/modern-rendering/lens-effects.md
export const bindLensLevers = (binder: EngineLevers) =>
  binder.bind(lensLevers, {
    aberration: cell(lensParams, 'aberration'),
    distortion: cell(lensParams, 'distortion'),
    motionMaxLength: cell(lensParams, 'motionMaxLength'),
    motionSamples: cell(lensParams, 'motionSamples')
  });

/** The `tone` levers alone (the Modern output's exposure and shape, ADR 0051), for the feature scenes. */
// spec: docs/adr/0051-modern-output-transform.md
export const bindToneLevers = (binder: EngineLevers) =>
  binder.bind(toneLevers, {
    contrast: cell(toneParams, 'contrast'),
    curve: cell(toneParams, 'curve'),
    enabled: cell(toneParams, 'enabled'),
    exposure: cell(toneParams, 'exposure'),
    midOut: cell(toneParams, 'midOut'),
    saturation: cell(toneParams, 'saturation'),
    shoulder: cell(toneParams, 'shoulder'),
    whitePoint: cell(toneParams, 'whitePoint')
  });

/** Binds every group of `MATCH_LEVER_GROUPS` on the engine's registry; returns one unbinder per group. */
// spec: docs/specs/game/engine/scene-levers.md#rules
export const bindMatchLevers = (binder: EngineLevers) => [
  // T-151: the camera's distances and constants; the camera reads `cameraParams` each frame.
  binder.bind(cameraLevers, {
    blimpHeight: cell(cameraParams, 'blimpHeight'),
    blimpPitch: cell(cameraParams, 'blimpPitch'),
    blimpStep: cell(cameraParams, 'blimpStep'),
    botMaxDist: cell(cameraParams, 'botMaxDist'),
    botMinDist: cell(cameraParams, 'botMinDist'),
    botOrbitRotPitch: cell(cameraParams, 'botOrbitRotPitch'),
    cameraRadius: cell(cameraParams, 'cameraRadius'),
    collisionAdjust: cell(cameraParams, 'collisionAdjust'),
    headDecay: cell(cameraParams, 'headDecay'),
    immediateLook: cell(cameraParams, 'immediateLook'),
    itemMaxDist: cell(cameraParams, 'itemMaxDist'),
    itemMinDist: cell(cameraParams, 'itemMinDist'),
    itemRotPitch: cell(cameraParams, 'itemRotPitch'),
    orbitFollowIdleTicks: cell(cameraParams, 'orbitFollowIdleTicks'),
    orbitFollowLerp: cell(cameraParams, 'orbitFollowLerp'),
    orbitMaxDist: cell(cameraParams, 'orbitMaxDist'),
    orbitMinDist: cell(cameraParams, 'orbitMinDist'),
    orbitRotPitch: cell(cameraParams, 'orbitRotPitch'),
    zoomSpeedMs: cell(cameraParams, 'zoomSpeedMs')
  }),
  // T-150: SingleCannon's effects; the effects read `effectsParams` each frame.
  binder.bind(effectsLevers, {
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
  binder.bind(trajectoryAidLevers, {
    ceilingOverride: cell(trajectoryAidParams, 'ceilingOverride'),
    halfSize: cell(trajectoryAidParams, 'halfSize'),
    opacity: cell(trajectoryAidParams, 'opacity'),
    show: cell(trajectoryAidParams, 'show')
  }),
  // T-203: the lightning bolt; `lightning.ts` reads `lightningParams` each frame.
  binder.bind(lightningLevers, {
    decodeColour: cell(lightningParams, 'decodeColour'),
    intensity: cell(lightningParams, 'intensity'),
    jitterHz: cell(lightningParams, 'jitterHz'),
    widthScale: cell(lightningParams, 'widthScale')
  }),
  // T-207: the mission area wall; the wall reads `missionWallParams` each frame.
  binder.bind(missionWallLevers, {
    emissiveGain: cell(missionWallParams, 'emissiveGain'),
    encodedBlend: cell(missionWallParams, 'encodedBlend'),
    fadeDistance: cell(missionWallParams, 'fadeDistance')
  }),
  // T-245: the sky bans' blend domain; the sky reads `skyBansParams` each frame.
  binder.bind(skyBansLevers, {
    encodedBlend: cell(skyBansParams, 'encodedBlend')
  }),
  // T-231: the sky's cloud layers; the sky reads `skyCloudParams` each frame (`preview` when the environment loads).
  binder.bind(skyCloudLevers, {
    enabled: cell(skyCloudParams, 'enabled'),
    encodedBlend: cell(skyCloudParams, 'encodedBlend'),
    maxLayers: cell(skyCloudParams, 'maxLayers'),
    preview: cell(skyCloudParams, 'preview')
  }),
  // T-217: the sun flare's blend domain; the flare reads `sunFlareParams` each frame.
  binder.bind(sunFlareLevers, {
    encodedBlend: cell(sunFlareParams, 'encodedBlend')
  }),
  // T-132: selective bloom; the bloom node reads `bloomParams` each frame.
  binder.bind(bloomLevers, {
    radius: cell(bloomParams, 'radius'),
    strength: cell(bloomParams, 'strength'),
    threshold: cell(bloomParams, 'threshold')
  }),
  // The Modern output (ADR 0051) and its look development: the curve and the colour grade read these each frame.
  bindToneLevers(binder),
  // T-467: sweeps over the active map's look row; the scene lighting resolves them each frame (`syncActiveLook`).
  binder.bind(modernLookLevers, {
    ambient: cell(modernLookParams, 'ambient'),
    cloudLight: cell(modernLookParams, 'cloudLight'),
    exposureBias: cell(modernLookParams, 'exposureBias'),
    fogSaturation: cell(modernLookParams, 'fogSaturation'),
    groundBounce: cell(modernLookParams, 'groundBounce'),
    sunGain: cell(modernLookParams, 'sunGain'),
    sunSaturation: cell(modernLookParams, 'sunSaturation'),
    valleyDensity: cell(modernLookParams, 'valleyDensity'),
    zenithShade: cell(modernLookParams, 'zenithShade')
  }),
  binder.bind(gradeLevers, {
    contrast: cell(gradeParams, 'contrast'),
    enabled: cell(gradeParams, 'enabled'),
    lut: cell(gradeParams, 'lut'),
    saturation: cell(gradeParams, 'saturation'),
    strength: cell(gradeParams, 'strength'),
    tint: cell(gradeParams, 'tint'),
    tintScale: cell(gradeParams, 'tintScale'),
    warmth: cell(gradeParams, 'warmth')
  }),
  bindLensLevers(binder),
  // T-160: the radar; it reads `radarParams` each frame.
  binder.bind(radarLevers, {
    botPointSize: cell(radarParams, 'botPointSize'),
    compassAlpha: cell(radarParams, 'compassAlpha'),
    radiusScale: cell(radarParams, 'radiusScale'),
    range: cell(radarParams, 'range'),
    show: cell(radarParams, 'show'),
    targetPointSize: cell(radarParams, 'targetPointSize')
  }),
  // The detail fade (always on; levers only): the statics and shapes read `detailFadeParams` at each level change.
  binder.bind(detailFadeLevers, {
    enabled: cell(detailFadeParams, 'enabled'),
    seconds: cell(detailFadeParams, 'seconds')
  }),
  // T-516: the rollback correction smoothing; the match driver reads `netSmoothingParams` each frame.
  binder.bind(netSmoothingLevers, {
    snapDistance: cell(netSmoothingParams, 'snapDistance'),
    tauMs: cell(netSmoothingParams, 'tauMs')
  }),
  // T-534: the bots' ground drop; the match driver reads `groundDropParams` each frame.
  binder.bind(groundDropLevers, {
    clearance: cell(groundDropParams, 'clearance'),
    contact: cell(groundDropParams, 'contact'),
    easeMs: cell(groundDropParams, 'easeMs'),
    flatHigh: cell(groundDropParams, 'flatHigh'),
    flatLow: cell(groundDropParams, 'flatLow'),
    ikRange: cell(groundDropParams, 'ikRange'),
    maxDrop: cell(groundDropParams, 'maxDrop'),
    maxLift: cell(groundDropParams, 'maxLift'),
    maxTilt: cell(groundDropParams, 'maxTilt'),
    // T-537: a written mode overrides the player's Foot IK setting.
    mode: groundDropModeCell,
    plantHigh: cell(groundDropParams, 'plantHigh'),
    plantLow: cell(groundDropParams, 'plantLow'),
    rate: cell(groundDropParams, 'rate')
  }),
  // T-554: a written `audio.positional` overrides the player's Positional audio setting.
  binder.bind(audioLevers, { positional: positionalModeCell })
];
