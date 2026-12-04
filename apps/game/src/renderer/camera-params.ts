// The camera's tunable values as one lever group (T-151, INV-LEVERS-001). Each default is the original's value with its
// evidence; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain object.
// Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The camera group: distances, the transition speed, and the pull-in constants of `getCameraTransform`. */
export const cameraLevers = defineLevers(
  'camera',
  {
    blimpHeight: {
      cite: 'bin:0x721f80 (150 units, ShapeBase and Camera transforms at 0x4ca1e7 and 0x47a6d7)',
      number: [150, 0, 300, 5]
    },
    blimpPitch: {
      cite: 'bin:0x721f70 (0.6 radians down at full height, 0x4ca016 and 0x47a60c)',
      number: [0.6, 0, 1.5, 0.05]
    },
    blimpStep: {
      cite: 'bin:0x729798 (0.06400000303983688 per move, 0x4cd933 and 0x4cd93b)',
      number: [0.064_000_003_039_836_88, 0, 1, 0.01]
    },
    botMaxDist: {
      cite: 'script:base/server/player.cs:586 "cameraMaxDist"',
      number: [5, 0, 30, 0.5]
    },
    botMinDist: {
      cite: 'HYPOTHESIS: ShapeBaseData default 0.2 (stock shapeBase.cc:71); the script sets none for DefaultShape',
      number: [0.2, 0, 5, 0.1]
    },
    botOrbitRotPitch: {
      cite: 'script:base/server/player.cs:736 "cameraRotOffset" 0.1 (the orbit on the firing bot, mRot.x -0.2499 = -aim 0.35 + 0.1 measured: work/t-169/run-b F0)',
      number: [0.1, -1, 1, 0.05]
    },
    cameraRadius: {
      cite: 'HYPOTHESIS: stock Camera.cc CameraRadius 0.05 (orbit pull-in)',
      number: [0.05, 0, 1, 0.01]
    },
    collisionAdjust: {
      cite: 'bin:0x71c590 (0.1, ShapeBase::getCameraTransform pull-in, bin:0x4bd0ff)',
      number: [0.1, 0, 1, 0.05]
    },
    headDecay: {
      cite: 'bin:0x71c730 (0.5 per tick, Player::updateMove, bin:0x4ac670)',
      number: [0.5, 0, 1, 0.05]
    },
    immediateLook: {
      cite: 'owner, 2026-12-04: local mouse look is drawn on the next frame',
      flag: true
    },
    itemMaxDist: {
      cite: 'script:base/server/item.cs:182 "cameraMaxDist" 8 (BoobyTrap, DoubleDamage, HealthPack)',
      number: [8, 0, 60, 1]
    },
    itemMinDist: {
      cite: 'HYPOTHESIS: ShapeBaseData default 0.2 (the items set none); measured min 0.20 at work/t-169/run-b H3',
      number: [0.2, 0, 5, 0.1]
    },
    itemRotPitch: {
      cite: 'measured: work/t-169/run-b H3 mRot (0.5, 0, 0) for an item of identity rotation; HYPOTHESIS: the ShapeBaseData cameraRotOffset default (no item script sets it)',
      number: [0.5, -1, 1, 0.05]
    },
    orbitFollowIdleTicks: {
      cite: 'bin:0x47abf4 (Camera::processTick: the mouse-idle counter at +0x7b4 must exceed 0x9c = 156 ticks, set by setOrbitMode at bin:0x47b3e3, reset to 0 by any yaw or pitch delta at bin:0x47ab9d)',
      number: [156, 0, 600, 1]
    },
    orbitFollowLerp: {
      cite: 'bin:0x721f8c (0.2f, the factor processTick passes to the follow at bin:0x47ac04; the follow lerps mRot to the object rotation with it, bin:0x47a4db -> 0x5a4790)',
      number: [0.2, 0, 1, 0.05]
    },
    orbitMaxDist: {
      cite: 'script:base/server/weapons/singlecannon.cs:110 "cameraMaxDist"',
      number: [18, 0, 60, 1]
    },
    orbitMinDist: {
      cite: 'script:base/server/weapons/singlecannon.cs:111 "cameraMinDist"',
      number: [2, 0, 30, 1]
    },
    orbitRotPitch: {
      cite: 'script:base/server/weapons/singlecannon.cs:112 "cameraRotOffset" 0.2 (pitch; bin:0x47a473 adds datablock+0x94 to the orbit pitch)',
      number: [0.2, -1, 1, 0.05]
    },
    zoomSpeedMs: {
      cite: 'script:base/client/defaults.cs:12, base/main.cs:415; bin:0x483403 (ms per 90 degree FOV change)',
      number: [1000, 0, 2000, 25]
    }
  },
  { scope: 'presentation', source: 'apps/game/src/renderer/camera-params.ts' }
);

/** The live values the camera reads each frame; the lever group writes into it (debug builds). */
export const cameraParams: {
  -readonly [
    K in keyof typeof cameraLevers.defaults
  ]: (typeof cameraLevers.defaults)[K];
} = { ...cameraLevers.defaults };
