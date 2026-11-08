import { describe, expect, test } from 'bun:test';

import {
  classicBox,
  justifiedOrigin,
  progressWidth,
  relativeRect,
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
    expect(progressWidth(320, 1.5)).toBe(320);
    expect(progressWidth(138, 0.5)).toBe(69);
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
      left: 160 + 848,
      top: 466,
      width: 97
    });
  });
});
