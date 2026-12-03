// spec: docs/specs/ui/classic-menu.md#options-access
import type { LeverGroup } from '@botzin/levers/schema';

import { materialMapLevers } from '../engine/textures/material-map-params.ts';
import { detailFadeLevers } from '../render-kit/shapes/detail-fade.ts';
import { ambientLevers } from '../render-kit/stack/features/ambient-params.ts';
import { bloomLevers } from '../render-kit/stack/features/bloom-params.ts';
import { cloudsLevers } from '../render-kit/stack/features/clouds/clouds-params.ts';
import { emissiveLevers } from '../render-kit/stack/features/emissive/emissive-output.ts';
import { lensLevers } from '../render-kit/stack/features/lens-params.ts';
import { rebakeLevers } from '../render-kit/stack/features/lighting-rebake.ts';
import { liquidLevers } from '../render-kit/stack/features/liquids/liquid-params.ts';
import { localLightLevers } from '../render-kit/stack/features/local-lights/params.ts';
import { particleLevers } from '../render-kit/stack/features/particles/particle-params.ts';
import { giLevers } from '../render-kit/stack/features/probe-gi-params.ts';
import { reflectionLevers } from '../render-kit/stack/features/reflection-params.ts';
import { shadowLevers } from '../render-kit/stack/features/sun-shadow-params.ts';
import {
  gradeLevers,
  toneLevers
} from '../render-kit/stack/features/tone-params.ts';
import { groundFogLevers } from '../render-kit/stack/features/volumetrics/ground-fog-params.ts';
import { volumetricLevers } from '../render-kit/stack/features/volumetrics/volumetric-params.ts';
import {
  dynamicResolutionLevers,
  frameLevers,
  graphicsLevers,
  resolveLevers
} from '../render-kit/stack/graphics-levers.ts';
import { modernLookLevers } from '../render-kit/stack/modern-look.ts';
import { skyCloudLevers } from '../render-kit/stack/sky-cloud-params.ts';
import {
  fogLookLevers,
  skyLookLevers,
  weatherLookLevers
} from '../render-kit/stack/sky-look.ts';
import { skyBansLevers } from '../render-kit/stack/sky-params.ts';
import { foliageWindLevers } from '../render-kit/world/foliage-wind.ts';
import { missionWallLevers } from '../render-kit/world/mission-area-wall-params.ts';
import { cameraLevers } from '../renderer/camera-params.ts';
import { lightningLevers } from '../renderer/lightning-params.ts';
import { effectsLevers } from '../scenes/match/data/effects-params.ts';
import { radarLevers } from '../scenes/match/hud/radar-params.ts';
import { trajectoryAidLevers } from '../scenes/match/hud/trajectory-aid-params.ts';
import { windArrowLevers } from '../scenes/match/hud/wind-arrow-params.ts';
import { sunFlareLevers } from '../scenes/match/world/sun-flare-params.ts';
import { testLevers } from './test-levers.ts';
/** Match schemas available while the menu has no live scene bindings. */
export const optionCatalog: readonly LeverGroup[] = [
  testLevers,
  materialMapLevers,
  ambientLevers,
  bloomLevers,
  cloudsLevers,
  emissiveLevers,
  lensLevers,
  rebakeLevers,
  liquidLevers,
  localLightLevers,
  particleLevers,
  giLevers,
  reflectionLevers,
  shadowLevers,
  toneLevers,
  gradeLevers,
  groundFogLevers,
  volumetricLevers,
  graphicsLevers,
  detailFadeLevers,
  frameLevers,
  dynamicResolutionLevers,
  resolveLevers,
  modernLookLevers,
  skyCloudLevers,
  skyLookLevers,
  fogLookLevers,
  weatherLookLevers,
  skyBansLevers,
  missionWallLevers,
  foliageWindLevers,
  cameraLevers,
  lightningLevers,
  effectsLevers,
  radarLevers,
  trajectoryAidLevers,
  windArrowLevers,
  sunFlareLevers
];
