// Checks the radar rule against the values `GuiRadarCtrl::onRender` (`bin:0x560570`) gives: the bearing function's axis
// cases and quadrants, the camera heading, the marker placement for several bot positions and headings, the range
// cutoffs and the control's rectangle. The expected numbers come from the closed form the disassembly reduces to
// (`docs/research/play-gui.md` "The radar (T-160)"), not from the code under test.
import { describe, expect, test } from 'bun:test';

import {
  botMarker,
  createMarkerOffset,
  RADAR_RECT,
  radarAngle,
  radarCentre,
  radarHeading,
  radarRadius,
  radarRect,
  targetMarker
} from './radar-rule.ts';

const DEGREES = 180 / Math.PI;

/** The camera matrix row 1 `(right.y, forward.y)` of a camera turned `yaw` radians about +Z (Torque: forward `(-sin, cos)`). */
const row1 = (yaw: number, pitch = 0) =>
  [Math.sin(yaw), Math.cos(yaw) * Math.cos(pitch)] as const;

/** The expected marker offset for a continuous bearing: `(r sin(b - h), -r cos(b - h))`, `b` clockwise from +Y. */
const expected = (
  bearing: number,
  heading: number,
  distance: number,
  range: number,
  radius: number
) => {
  const relative = ((bearing - heading) * Math.PI) / 180;
  const r = (distance * radius) / range;

  return { x: r * Math.sin(relative), y: -r * Math.cos(relative) };
};

describe('radarAngle (bin:0x560220)', () => {
  test('axis cases, as the binary has them', () => {
    expect(radarAngle(1, 0)).toBe(90);
    expect(radarAngle(-1, 0)).toBe(270);
    // The `x = 0` cases are swapped against a continuous bearing: +y gives 0 and -y gives 180.
    expect(radarAngle(0, 1)).toBe(0);
    expect(radarAngle(0, -1)).toBe(180);
    expect(radarAngle(0, 0)).toBe(-1);
    expect(radarAngle(-0, -2)).toBe(180);
  });

  test('quadrants: atan(x / -y) plus 180 above, plus 360 below on the left', () => {
    /** Asserts two angles agree to a thousandth of a degree. */
    const close = (a: number, b: number) => {
      expect(Math.abs(a - b)).toBeLessThan(1e-3);
    };

    close(radarAngle(1, 1), 180 - 45);
    close(radarAngle(-1, 1), 180 + 45);
    close(radarAngle(1, -1), 45);
    close(radarAngle(-1, -1), 360 - 45);
    close(radarAngle(3, -4), Math.atan(3 / 4) * DEGREES);
    close(radarAngle(-3, -4), 360 - Math.atan(3 / 4) * DEGREES);
  });
});

describe('radarHeading (bin:0x5606d1)', () => {
  test('is the camera bearing away from the swapped zero', () => {
    for (const yaw of [0.3, 1, 2.5, -0.7, -2.2]) {
      const [rightY, forwardY] = row1(yaw);
      // The camera faces bearing `-yaw` (Torque's positive turn is to the left).
      const bearing = (((-yaw * DEGREES) % 360) + 360) % 360;

      expect(Math.abs(radarHeading(rightY, forwardY) - bearing)).toBeLessThan(
        1e-3
      );
    }
  });

  test('an exact north or south camera hits the swapped zero cases', () => {
    // Facing +Y: row 1 is (0, 1), so `(x, y) = (-0, -1)`; the `x = 0`, `y < 0` case returns 180 (`bin:0x56025e`).
    expect(radarHeading(0, 1)).toBe(180);
    // Facing -Y: `(x, y) = (-0, 1)` returns 0.
    expect(radarHeading(0, -1)).toBe(0);
  });

  test('pitch squeezes forward.y and changes the heading, as the original does', () => {
    const [rightY, forwardY] = row1(0.5, 0.6);
    const flat = radarHeading(...row1(0.5));

    expect(radarHeading(rightY, forwardY)).not.toBeCloseTo(flat, 3);
  });
});

describe('botMarker (bin:0x560db4-0x560f71)', () => {
  const radius = radarRadius(128, 0.9);
  const range = 400;
  const out = createMarkerOffset();
  const camera = [10, -20] as const;

  test('radius is 0.9 of half the width', () => {
    expect(radius).toBeCloseTo(57.6, 5);
    expect(radarRadius(164, 0.9)).toBeCloseTo(73.8, 4);
  });

  test('places a bot at its bearing relative to the camera for several headings', () => {
    const bots = [
      { bearing: 30, distance: 150 },
      { bearing: 100, distance: 320 },
      { bearing: 215, distance: 80 },
      { bearing: 300, distance: 399 }
    ];
    // Yaws away from the exact-zero heading cases.
    for (const yaw of [0.4, -1.1, 2, 3]) {
      const [rightY, forwardY] = row1(yaw);
      const heading = radarHeading(rightY, forwardY);

      for (const { bearing, distance } of bots) {
        const b = (bearing * Math.PI) / 180;
        const bot = [
          camera[0] + distance * Math.sin(b),
          camera[1] + distance * Math.cos(b)
        ] as const;

        expect(botMarker(out, heading, camera, bot, range, radius)).toBe(true);

        const want = expected(bearing, heading, distance, range, radius);

        expect(Math.abs(out.x - want.x)).toBeLessThan(5e-3);
        expect(Math.abs(out.y - want.y)).toBeLessThan(5e-3);
      }
    }
  });

  test('a bot straight ahead is straight up, one on the right is on the right', () => {
    // Camera yaw -pi/2 faces +X (bearing 90); the bots are off the exact axes (see the swapped zero case below).
    const yaw = -Math.PI / 2;
    const [rightY, forwardY] = row1(yaw);
    const heading = radarHeading(rightY, forwardY);

    expect(botMarker(out, heading, camera, [210, -19.5], range, radius)).toBe(
      true
    );
    expect(Math.abs(out.x)).toBeLessThan(0.1);
    expect(out.y).toBeCloseTo(-(200 * radius) / range, 1);

    expect(botMarker(out, heading, camera, [10.5, -220], range, radius)).toBe(
      true
    );
    expect(out.x).toBeCloseTo((200 * radius) / range, 1);
    expect(Math.abs(out.y)).toBeLessThan(0.1);
  });

  test('a bot at exactly the camera x takes the swapped zero case and lands half a turn away', () => {
    const heading = radarHeading(...row1(0.4));
    const want = expected(180, heading, 200, range, radius);

    // The continuous bearing of a bot straight south is 180; `radarAngle(0, +dy)` returns 0 (`bin:0x560245`).
    expect(botMarker(out, heading, camera, [10, -220], range, radius)).toBe(
      true
    );
    expect(Math.abs(out.x + want.x)).toBeLessThan(5e-3);
    expect(Math.abs(out.y + want.y)).toBeLessThan(5e-3);
  });

  test('range: a bot at the range is drawn, beyond it or on the camera is not', () => {
    const heading = radarHeading(...row1(0.4));

    expect(botMarker(out, heading, camera, [410, -20], range, radius)).toBe(
      true
    );
    expect(botMarker(out, heading, camera, [410.5, -20], range, radius)).toBe(
      false
    );
    expect(botMarker(out, heading, camera, [10, -20], range, radius)).toBe(
      false
    );
    // The plane distance only: height is not read.
    expect(botMarker(out, heading, camera, [10, 180], range, radius)).toBe(
      true
    );
    expect(out.y).not.toBeNaN();
  });

  test('the bot at the range sits on the marker circle', () => {
    const heading = radarHeading(...row1(1.3));

    expect(
      botMarker(
        out,
        heading,
        camera,
        [10 + 400 * Math.SQRT1_2, -20 + 400 * Math.SQRT1_2],
        range,
        radius
      )
    ).toBe(true);
    expect(Math.hypot(out.x, out.y)).toBeCloseTo(radius, 2);
  });
});

describe('targetMarker (bin:0x560fab-0x56112f)', () => {
  const radius = radarRadius(128, 0.9);
  const out = createMarkerOffset();

  test('draws strictly inside the range, with the bot placement', () => {
    const heading = radarHeading(...row1(0.4));

    expect(targetMarker(out, heading, [0, 0], [0, 399], 400, radius)).toBe(
      true
    );
    expect(targetMarker(out, heading, [0, 0], [0, 400], 400, radius)).toBe(
      false
    );
    // On the camera it is drawn at the centre (lenSq 0 is inside; a bot there is skipped).
    expect(targetMarker(out, heading, [5, 5], [5, 5], 400, radius)).toBe(true);
    expect(out.x === 0).toBe(true);
    expect(out.y === 0).toBe(true);
  });
});

describe('the control rectangle (script:base/client/ui/playGui.gui:357-370)', () => {
  test('is 661,52 128x128 at 800x600', () => {
    expect(RADAR_RECT).toEqual({ height: 128, left: 661, top: 52, width: 128 });
    expect(radarRect(800, 600)).toEqual({
      height: 128,
      left: 661,
      top: 52,
      width: 128
    });
  });

  test('scales with the box, truncating edges, inside the centred 4:3 box', () => {
    // 1024x768: scale 1.28: left floor(846.08) = 846, right floor(1009.92) = 1009.
    const rect = radarRect(1024, 768);

    expect(rect.left).toBe(846);
    expect(rect.top).toBe(66);
    expect(rect.left + rect.width).toBe(Math.floor(789 * 1.28));
    expect(rect.top + rect.height).toBe(Math.floor(180 * 1.28));
    // A wide stage keeps the authored right inset.
    expect(radarRect(1600, 768).left).toBe(846 + 576);
  });

  test('on a stage taller than 4:3 keeps the stage top: the same offset below it as below a 4:3 stage', () => {
    expect(radarRect(1000, 1000)).toEqual(radarRect(1000, 750));
    expect(radarRect(1445, 1318)).toEqual(radarRect(1445, (1445 * 3) / 4));
  });

  test('the centre is the position plus half the extent, truncated', () => {
    const centre = createMarkerOffset();

    expect(
      radarCentre({ height: 128, left: 661, top: 52, width: 128 }, centre)
    ).toEqual({ x: 725, y: 116 });
    expect(
      radarCentre({ height: 163, left: 846, top: 66, width: 163 }, centre)
    ).toEqual({ x: 927, y: 147 });
  });
});
