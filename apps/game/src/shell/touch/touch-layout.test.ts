// spec: docs/specs/ui/touch.md#layout-nothing-overlaps
// Design section 9, check 3: the exact rectangles of section 6 and pairwise disjointness of every element at every size,
// with the player list open and closed (owner rule: no element overlaps another, the HUD, the radar or the wind).
import { describe, expect, test } from 'bun:test';

import {
  inZone,
  LAYOUT_FLOATS,
  showsRotateHint,
  touchLayout,
  ZONE,
  type ZoneId
} from './touch-layout.ts';

/**
 * One zone, rounded to whole pixels as design section 6 states them.
 * @param layout the layout
 * @param zone the zone
 * @returns `[x0, x1, y0, y1]`
 */
const rect = (layout: Float32Array, zone: ZoneId) =>
  [0, 1, 2, 3].map((index) => Math.round(layout[zone * 4 + index] ?? 0));

/**
 * The layout of one stage.
 * @param width the stage width
 * @param height the stage height
 * @param open whether the player list is open
 * @returns the layout
 */
const layoutOf = (width: number, height: number, open: boolean) =>
  touchLayout(width, height, open, new Float32Array(LAYOUT_FLOATS));

// The design's table rounds the radar from the frame units; the canvas floors them (`relativeRect`), so the radar, and
// MENU placed from it, sit up to one pixel left and up of the table here: this layout follows the canvas.
describe('touchLayout: design section 6 values', () => {
  test('844x390 (s 0.65, L 162)', () => {
    const closed = layoutOf(844, 390, false);
    const open = layoutOf(844, 390, true);
    expect(rect(open, ZONE.leaderboard)).toEqual([0, 104, 25, 149]);
    expect(rect(closed, ZONE.chat)).toEqual([12, 295, 289, 341]);
    expect(rect(closed, ZONE.radar)).toEqual([753, 836, 33, 117]);
    expect(rect(closed, ZONE.wind)).toEqual([779, 844, 250, 333]);
    expect(rect(closed, ZONE.score)).toEqual([162, 369, 0, 44]);
    expect(rect(closed, ZONE.inventory)).toEqual([453, 682, 333, 390]);
    expect(rect(closed, ZONE.aim)).toEqual([0, 231, 356, 390]);
    expect(rect(closed, ZONE.menu)).toEqual([701, 745, 34, 78]);
    expect(rect(closed, ZONE.fire)).toEqual([756, 828, 148, 220]);
    expect(rect(closed, ZONE.move)).toEqual([0, 338, 52, 281]);
    expect(rect(open, ZONE.move)).toEqual([0, 338, 157, 281]);
    // CANCEL mirrors FIRE on the left; the open list pushes it down inside Z-MOVE's rows.
    expect(rect(closed, ZONE.cancel)).toEqual([16, 88, 148, 220]);
    expect(rect(open, ZONE.cancel)).toEqual([16, 88, 165, 237]);
  });

  test('667x375 (s 0.625, L 83.5)', () => {
    const closed = layoutOf(667, 375, false);
    const open = layoutOf(667, 375, true);
    expect(rect(open, ZONE.leaderboard)).toEqual([0, 100, 24, 143]);
    expect(rect(closed, ZONE.chat)).toEqual([12, 284, 278, 328]);
    expect(rect(closed, ZONE.radar)).toEqual([580, 660, 32, 112]);
    expect(rect(closed, ZONE.wind)).toEqual([605, 667, 241, 321]);
    expect(rect(closed, ZONE.score)).toEqual([84, 283, 0, 44]);
    expect(rect(closed, ZONE.inventory)).toEqual([364, 584, 321, 375]);
    expect(rect(closed, ZONE.aim)).toEqual([0, 150, 342, 375]);
    expect(rect(closed, ZONE.menu)).toEqual([528, 572, 33, 77]);
    expect(rect(closed, ZONE.fire)).toEqual([579, 651, 141, 213]);
    expect(rect(closed, ZONE.move)).toEqual([0, 267, 52, 270]);
    expect(rect(open, ZONE.move)).toEqual([0, 267, 151, 270]);
  });

  test('1024x768 (s 1.28, L 0)', () => {
    const closed = layoutOf(1024, 768, false);
    const open = layoutOf(1024, 768, true);
    expect(rect(open, ZONE.leaderboard)).toEqual([0, 205, 50, 293]);
    expect(rect(closed, ZONE.chat)).toEqual([24, 581, 570, 672]);
    expect(rect(closed, ZONE.radar)).toEqual([846, 1009, 66, 230]);
    expect(rect(closed, ZONE.wind)).toEqual([896, 1024, 493, 657]);
    expect(rect(closed, ZONE.score)).toEqual([0, 408, 0, 51]);
    expect(rect(closed, ZONE.inventory)).toEqual([573, 1024, 657, 768]);
    expect(rect(closed, ZONE.aim)).toEqual([0, 136, 700, 768]);
    expect(rect(closed, ZONE.menu)).toEqual([794, 838, 59, 103]);
    expect(rect(closed, ZONE.fire)).toEqual([936, 1008, 326, 398]);
    expect(rect(closed, ZONE.move)).toEqual([0, 410, 59, 562]);
    expect(rect(open, ZONE.move)).toEqual([0, 410, 301, 562]);
  });

  test('1000x1000 (taller than 4:3): the top bars keep the stage top and the bottom bars its bottom', () => {
    const closed = layoutOf(1000, 1000, false);
    const box = layoutOf(1000, 750, false);
    expect(rect(closed, ZONE.top)[2]).toBe(0);
    expect(rect(closed, ZONE.score)[2]).toBe(0);
    expect(rect(closed, ZONE.bottom)[3]).toBe(1000);
    expect(rect(closed, ZONE.inventory)[3]).toBe(1000);
    // Each zone keeps its offset from its own edge as in the 4:3 box; the stage is 250 px taller.
    expect(rect(closed, ZONE.radar)).toEqual(rect(box, ZONE.radar));
    expect(rect(closed, ZONE.chat)[2]).toBe(
      (rect(box, ZONE.chat)[2] ?? 0) + 250
    );
    expect(rect(closed, ZONE.wind)[2]).toBe(
      (rect(box, ZONE.wind)[2] ?? 0) + 250
    );
    expect(rect(closed, ZONE.leaderboard)).toEqual(rect(box, ZONE.leaderboard));
  });

  test('a portrait phone shows the rotate hint and gets no zone', () => {
    expect(showsRotateHint(390, 844)).toBe(true);
    expect(showsRotateHint(844, 390)).toBe(false);
    expect(showsRotateHint(600, 900)).toBe(false);
    expect([...layoutOf(390, 844, false)].every((value) => value === 0)).toBe(
      true
    );
  });
});

/** Every rectangle the layer creates or must keep clear of: the touch elements and the HUD's and canvas's boxes. */
const ELEMENTS: readonly (readonly [string, ZoneId])[] = [
  ['MENU', ZONE.menu],
  ['FIRE hit', ZONE.fireHit],
  ['CANCEL hit', ZONE.cancelHit],
  ['Z-MOVE', ZONE.move],
  ['radar', ZONE.radar],
  ['wind', ZONE.wind],
  ['chat log', ZONE.chat],
  ['leaderboard', ZONE.leaderboard],
  ['score', ZONE.score],
  ['top bars', ZONE.top],
  ['bottom bars', ZONE.bottom]
];

/** The HUD's own zones may share edges and nest (the tap zones sit on the bars); the touch elements may not touch any. */
const HUD_ONLY = new Set<ZoneId>([
  ZONE.bottom,
  ZONE.chat,
  ZONE.leaderboard,
  ZONE.radar,
  ZONE.score,
  ZONE.top,
  ZONE.wind
]);

/**
 * Whether two zones overlap (share any area).
 * @param layout the layout
 * @param a the first zone
 * @param b the second zone
 * @returns whether they overlap
 */
const overlap = (layout: Float32Array, a: ZoneId, b: ZoneId) => {
  const [ax0, ax1, ay0, ay1] = [0, 1, 2, 3].map(
    (index) => layout[a * 4 + index] ?? 0
  );
  const [bx0, bx1, by0, by1] = [0, 1, 2, 3].map(
    (index) => layout[b * 4 + index] ?? 0
  );
  /** Whether a rectangle has no area. */
  const empty = (x0 = 0, x1 = 0, y0 = 0, y1 = 0) => x1 <= x0 || y1 <= y0;
  if (empty(ax0, ax1, ay0, ay1) || empty(bx0, bx1, by0, by1)) return false;
  return (
    (ax0 ?? 0) < (bx1 ?? 0) &&
    (bx0 ?? 0) < (ax1 ?? 0) &&
    (ay0 ?? 0) < (by1 ?? 0) &&
    (by0 ?? 0) < (ay1 ?? 0)
  );
};

const SIZES = [
  [844, 390],
  [667, 375],
  [1024, 768],
  [740, 360],
  [932, 430],
  [1280, 800],
  [1366, 1024]
] as const;

describe('touchLayout: nothing overlaps (owner rule)', () => {
  for (const [width, height] of SIZES) {
    for (const open of [false, true]) {
      test(`${String(width)}x${String(height)}, list ${open ? 'open' : 'closed'}`, () => {
        const layout = layoutOf(width, height, open);
        const clashes: string[] = [];
        for (const [nameA, a] of ELEMENTS) {
          for (const [nameB, b] of ELEMENTS) {
            if (a >= b || (HUD_ONLY.has(a) && HUD_ONLY.has(b))) continue;
            // CANCEL sits inside Z-MOVE's rows on purpose: it shows only while FIRE is held, when no stick can start.
            if (a === ZONE.move && b === ZONE.cancelHit) continue;
            if (overlap(layout, a, b)) clashes.push(`${nameA} / ${nameB}`);
          }
        }
        expect(clashes).toEqual([]);
        // FIRE's hit square stays inside the gap between the radar and the wind.
        const fireHitTop = layout[ZONE.fireHit * 4 + 2] ?? 0;
        const fireHitBottom = layout[ZONE.fireHit * 4 + 3] ?? 0;
        expect(fireHitTop).toBeGreaterThan(layout[ZONE.radar * 4 + 3] ?? 0);
        expect(fireHitBottom).toBeLessThan(layout[ZONE.wind * 4 + 2] ?? 0);
        // FIRE and MENU lie in the stage; Z-MOVE holds the 112 px stick base.
        expect(layout[ZONE.fireHit * 4 + 1] ?? 0).toBeLessThanOrEqual(width);
        expect(layout[ZONE.menu * 4] ?? 0).toBeGreaterThan(0);
        const moveHeight =
          (layout[ZONE.move * 4 + 3] ?? 0) - (layout[ZONE.move * 4 + 2] ?? 0);
        expect(moveHeight).toBeGreaterThanOrEqual(112);
        // CANCEL's hit square stays inside Z-MOVE's rows (below the list, above the chat log).
        expect(layout[ZONE.cancelHit * 4 + 2] ?? 0).toBeGreaterThanOrEqual(
          layout[ZONE.move * 4 + 2] ?? 0
        );
        expect(layout[ZONE.cancelHit * 4 + 3] ?? 0).toBeLessThanOrEqual(
          layout[ZONE.move * 4 + 3] ?? 0
        );
        // Z-MOVE ends before MENU and FIRE start.
        expect(layout[ZONE.move * 4 + 1] ?? 0).toBeLessThan(
          Math.min(layout[ZONE.menu * 4] ?? 0, layout[ZONE.fireHit * 4] ?? 0)
        );
      });
    }
  }

  test('mutation 9: FIRE centred on the stage edge would overlap the wind at 667x375', () => {
    const layout = layoutOf(667, 375, false);
    const fireTop = layout[ZONE.fire * 4 + 2] ?? 0;
    const windTop = layout[ZONE.wind * 4 + 2] ?? 0;
    // The real FIRE clears the wind; a FIRE centred on the stage's height (187.5) would reach 223.5 < 241, but one
    // centred on the stage edge's middle of the bottom area would not: the placement is the radar-wind gap's middle.
    expect(fireTop + 72).toBeLessThan(windTop);
    expect((fireTop + 36) / 0.625).toBeCloseTo(282.5, 0);
  });

  test('inZone takes the left and top edges in, the right and bottom out', () => {
    const layout = layoutOf(844, 390, false);
    expect(inZone(layout, ZONE.menu, 701.7, 34)).toBe(true);
    expect(inZone(layout, ZONE.menu, 745.7, 50)).toBe(false);
  });
});
