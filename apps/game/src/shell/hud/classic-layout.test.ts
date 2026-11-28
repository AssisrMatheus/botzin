import { describe, expect, test } from 'bun:test';

import {
  classicBox,
  devicePixelsPerGuiPixel,
  frameStyle,
  justifiedOrigin,
  relativeRect,
  screenShare,
  windArrowRect
} from './classic-layout.ts';

describe('the Classic frame layout', () => {
  test('the box is the largest centred 4:3 rectangle, with the margins left to the 3D view', () => {
    expect(classicBox(1280, 720)).toEqual({
      height: 720,
      left: 160,
      scale: 1.2,
      top: 0,
      width: 960
    });
    expect(classicBox(800, 1000)).toMatchObject({ height: 600, top: 200 });
  });

  test('at 800x600 every control sits on its authored pixel, at 1024x768 it scales by 1.28', () => {
    const bottom = { height: 72, left: 0, top: 529, width: 800 };

    expect(relativeRect(bottom, { height: 600, width: 800 })).toEqual(bottom);
    expect(relativeRect(bottom, { height: 768, width: 1024 })).toEqual({
      height: 92,
      left: 0,
      top: 677,
      width: 1024
    });
  });

  test('text is placed as renderJustifiedText does, and progress clamps', () => {
    const extent = { height: 28, width: 53 };

    expect(justifiedOrigin(extent, 11, 24, 'center')).toEqual({
      left: 21,
      top: 2
    });
    expect(justifiedOrigin(extent, 11, 24, 'right')).toEqual({
      left: 42,
      top: 2
    });
  });

  test('the wind arrow control (707,389 81x81, playGui.gui:317-318) sits in the box at every stage size', () => {
    expect(windArrowRect(800, 600)).toEqual({
      height: 81,
      left: 707,
      top: 389,
      width: 81
    });
    // 1.28 scale: edges floor(707 x 1.28) = 904, floor(788 x 1.28) = 1008, floor(389 x 1.28) = 497, floor(470 x 1.28) = 601.
    expect(windArrowRect(1024, 768)).toEqual({
      height: 104,
      left: 904,
      top: 497,
      width: 104
    });
    // 1280x720: the 960x720 box is centred (160 px margins), scale 1.2.
    expect(windArrowRect(1280, 720)).toEqual({
      height: 98,
      left: 320 + 848,
      top: 466,
      width: 97
    });
  });

  test('on a stage taller than 4:3 the wind arrow keeps the stage bottom, as at the box bottom of a 4:3 stage', () => {
    // 1000x1000: the box is 1000x750, scale 1.25; the arrow's bottom is 130 px above the box bottom, now the stage's.
    const inBox = windArrowRect(1000, 750);
    const tall = windArrowRect(1000, 1000);

    expect(tall).toEqual({ ...inBox, top: inBox.top + 250 });
    expect(1000 - (tall.top + tall.height)).toBe(
      750 - (inBox.top + inBox.height)
    );
  });

  test('the frame is the authored 800x600 scaled by box / 800 from its corner', () => {
    expect(frameStyle(classicBox(1366, 768))).toMatchObject({
      height: '600px',
      transform: 'scale(1.28)',
      'transform-origin': '0 0',
      width: '800px'
    });
    expect(frameStyle(classicBox(800, 600)).transform).toBe('scale(1)');
  });

  // T-175: an element keeps its share of the screen, and a line keeps its share of the screen height, whatever the
  // viewport and pixel ratio. A device size is `css x dpr`, so each case is one device size at three ratios.
  const TEXT = { height: 38, left: 716, top: -1, width: 48 }; // TurnClock, playGui.gui:200-201
  const CASES = [
    [800, 600],
    [1024, 768],
    [1366, 768],
    [1920, 1080],
    [2560, 1440],
    [1000, 1500]
  ] as const;

  for (const [width, height] of CASES) {
    for (const dpr of [1, 1.25, 2]) {
      test(`${String(width)}x${String(height)} device pixels at DPR ${String(dpr)}: same share of the screen`, () => {
        const css = { height: height / dpr, width: width / dpr };
        const share = screenShare(TEXT, css.width, css.height);
        const reference = screenShare(TEXT, width, height);

        expect(share.left).toBeCloseTo(reference.left, 12);
        expect(share.top).toBeCloseTo(reference.top, 12);
        expect(share.width).toBeCloseTo(reference.width, 12);
        expect(share.height).toBeCloseTo(reference.height, 12);
        // One authored pixel covers box / 800 device pixels, whatever the ratio.
        expect(devicePixelsPerGuiPixel(css.width, css.height, dpr)).toBeCloseTo(
          classicBox(width, height).scale,
          12
        );
      });
    }
  }

  test('the 1366x768 numbers: 4:3 box 1024x768 centred, 1.28 per authored pixel, a 38 px line is 4.95% of the height', () => {
    const box = classicBox(1366, 768);

    expect(box).toMatchObject({ height: 768, left: 171, top: 0, width: 1024 });
    expect(box.scale).toBe(1.28);
    expect(screenShare(TEXT, 1366, 768).height).toBeCloseTo(
      (38 * 1.28) / 768,
      12
    );
  });

  test('a wide stage keeps the box fitted to its height and a tall one to its width', () => {
    expect(
      screenShare({ height: 600, left: 0, top: 0, width: 800 }, 1000, 1500)
    ).toEqual({
      height: 0.5,
      left: 0,
      top: 0.25,
      width: 1
    });
  });

  // T-175 owner addition: 1080p and 1440p classes. Device sizes at DPR 1 and 2; a control's rectangle as a share of the
  // 4:3 frame is its authored share (x / 800, y / 600) at every size, and a wide window pillarboxes the frame.
  const FRAME_CASES = [
    [1440, 1080],
    [1920, 1440],
    [1920, 1080],
    [2560, 1440]
  ] as const;
  const CONTROLS = [
    { height: 28, left: 9, top: 10, width: 53 }, // txtTeam1Players
    { height: 128, left: 661, top: 52, width: 128 }, // Radar
    { height: 72, left: 0, top: 529, width: 800 }, // bottom
    { height: 28, left: 116, top: 560, width: 320 }, // Charge
    { height: 38, left: 716, top: -1, width: 48 } // TurnClock
  ];

  for (const [width, height] of FRAME_CASES) {
    for (const dpr of [1, 2]) {
      test(`${String(width)}x${String(height)} at DPR ${String(dpr)}: every control keeps its share of the 4:3 frame, within 1%`, () => {
        const css = { height: height / dpr, width: width / dpr };
        const box = classicBox(css.width, css.height);

        // The frame is 4:3 and centred (the original's pillarbox, `work/t-175/a1366-turn-stretched.png`).
        expect(box.width / box.height).toBeCloseTo(4 / 3, 12);
        expect(box.left).toBeCloseTo((css.width - box.width) / 2, 9);
        expect(box.top).toBeCloseTo((css.height - box.height) / 2, 9);

        for (const control of CONTROLS) {
          const share = screenShare(control, css.width, css.height);
          const inFrame = {
            height: (share.height * css.height) / box.height,
            left: (share.left * css.width - box.left) / box.width,
            top: (share.top * css.height - box.top) / box.height,
            width: (share.width * css.width) / box.width
          };

          expect(Math.abs(inFrame.left - control.left / 800)).toBeLessThan(
            0.01
          );
          expect(Math.abs(inFrame.width - control.width / 800)).toBeLessThan(
            0.01
          );
          expect(Math.abs(inFrame.top - control.top / 600)).toBeLessThan(0.01);
          expect(Math.abs(inFrame.height - control.height / 600)).toBeLessThan(
            0.01
          );
        }
      });
    }
  }

  test('a wide 1920x1080 window pillarboxes the frame at 240 px, as the original does at 1366x768 (x 171-1194)', () => {
    expect(classicBox(1920, 1080)).toMatchObject({
      height: 1080,
      left: 240,
      top: 0,
      width: 1440
    });
    expect(classicBox(1366, 768)).toMatchObject({ left: 171, width: 1024 });
  });
});
