// The wind arrow's tunable values as one lever group (T-157, INV-LEVERS-001). Every default is a field of the original's
// `GuiWindHud(WindDirection)` control (`script:base/client/ui/playGui.gui:312-330`) with the address that reads it. The
// group is bound in debug builds only (`debug/levers.ts`); a production build keeps the plain object.
import { defineLevers } from '@botzin/levers/schema';

/** The wind-arrow group: the HUD camera, the light and the texture-environment scale. */
export const windArrowLevers = defineLevers(
  'windArrow',
  {
    ambient: {
      cite: 'script:base/client/ui/playGui.gui:327 "ambientColor = \\"0.150000 0.150000 0.150000 1.000000\\"" (read at bin:0x4e9228-0x4e9290)',
      number: [0.15, 0, 1, 0.01]
    },
    cameraDist: {
      cite: 'script:base/client/ui/playGui.gui:329 "cameraDist = \\"0.23\\"" (eye = -cameraDist * column 1, bin:0x4e8e51)',
      number: [0.23, 0.05, 2, 0.01]
    },
    cameraPitch: {
      cite: 'script:base/client/ui/playGui.gui:328 "cameraRot = \\"0.76 0 0\\"" x, radians (Rx, bin:0x4e8dda)',
      number: [0.76, -1.5, 1.5, 0.01]
    },
    cameraRoll: {
      cite: 'script:base/client/ui/playGui.gui:328 "cameraRot" z, radians (Rz, bin:0x4e8e0d)',
      number: [0, -3.1416, 3.1416, 0.01]
    },
    fov: {
      cite: 'bin:0x7245a4 (0.8975714 rad, CameraQuery.fov written at bin:0x4e8efd)',
      number: [0.8975714, 0.2, 2.5, 0.01]
    },
    lightColor: {
      cite: 'script:base/client/ui/playGui.gui:326 "lightColor = \\"0.500000 0.500000 0.500000 1.000000\\"" (bin:0x4e9248)',
      number: [0.5, 0, 2, 0.01]
    },
    lightX: {
      cite: 'script:base/client/ui/playGui.gui:325 "lightDirection = \\"0.5 0 -0.5\\"", normalised at bin:0x4e9095; HYPOTHESIS: in the arrow view\'s world',
      number: [0.5, -1, 1, 0.05]
    },
    lightY: {
      cite: 'script:base/client/ui/playGui.gui:325 "lightDirection" y',
      number: [0, -1, 1, 0.05]
    },
    lightZ: {
      cite: 'script:base/client/ui/playGui.gui:325 "lightDirection" z',
      number: [-0.5, -1, 1, 0.05]
    },
    rgbScale: {
      cite: 'HYPOTHESIS: Synapse texture environment GL_RGB_SCALE 2 for every shape (shape-light.ts SHAPE_TEXENV_RGB_SCALE, bin:0x65c602); not read for this control',
      number: [2, 0, 4, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/hud/wind-arrow-params.ts'
  }
);

/** The live values the arrow reads each frame; the lever group writes into it (debug builds). */
export const windArrowParams: {
  -readonly [K in keyof typeof windArrowLevers.defaults]: number;
} = { ...windArrowLevers.defaults };

/** The control's near and far planes (`bin:0x7247c4`, `bin:0x721a00`). */
export const WIND_ARROW_NEAR = 0.01;
export const WIND_ARROW_FAR = 100;
