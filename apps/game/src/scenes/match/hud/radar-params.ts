// The radar's tunable values as one lever group (T-160, INV-LEVERS-001). Each default is the value `GuiRadarCtrl` carries in
// the original, with the address that holds it (`docs/research/play-gui.md` "The radar (T-160)"). The group is bound in
// debug builds only (`debug/levers.ts`); a production build keeps the plain object. Pure data: `@botzin/levers/schema` is
// allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The radar group: its range and size scale, the compass opacity, the two point sizes and whether it draws. */
export const radarLevers = defineLevers(
  'radar',
  {
    botPointSize: {
      cite: 'bin:0x7220bc (float 3.0, `glPointSize` at bin:0x560d31): a bot and the centre point, with GL_POINT_SMOOTH (bin:0x560d3c)',
      number: [3, 1, 12, 0.5]
    },
    compassAlpha: {
      cite: 'bin:0x720d7c (float 0.7, the alpha of `glColor4f(1, 1, 1, a)` at bin:0x561345)',
      number: [0.7, 0, 1, 0.05]
    },
    radiusScale: {
      cite: 'bin:0x7278d8 (double 0.9, `bin:0x5606f9`): the markers span 0.9 * (width / 2) at the range',
      number: [0.9, 0.1, 1.5, 0.05]
    },
    range: {
      cite: 'bin:0x739ed4 (float 400.0, the constructor `bin:0x55fc78` stores it at +0xb8); no script calls `setRange` (script:base/client/ui/playGui.gui:357-370)',
      number: [400, 10, 2000, 10]
    },
    show: {
      cite: 'bin:0x55fcd6 (constructor sets +0xd0 = 1; `toggleRadar`, bin:0x55fe90, writes it); no script calls it',
      flag: true
    },
    targetPointSize: {
      cite: "bin:0x730f14 (float 6.0, `glPointSize` at bin:0x5610e5): the control vehicle's target point",
      number: [6, 1, 12, 0.5]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/hud/radar-params.ts'
  }
);

/** The live values the radar reads each frame; the lever group writes into it (debug builds). */
export const radarParams: {
  -readonly [
    K in keyof typeof radarLevers.defaults
  ]: (typeof radarLevers.defaults)[K];
} = { ...radarLevers.defaults };
