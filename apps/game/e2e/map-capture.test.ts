// T-306: the pure parts of the map-capture harness (PNG codec, the bilinear scaler, the record reader).
import { describe, expect, test } from 'bun:test';

import {
  decodePng,
  encodePng,
  MAPS,
  portYaw,
  readShots,
  resize
} from './map-capture.ts';

/** An image from rows of RGB triples. */
const image = (width: number, rows: number[][]) => ({
  data: Uint8Array.from(rows.flat()),
  height: rows.length,
  width
});

describe('the PNG codec', () => {
  test('encodes and decodes the same pixels', () => {
    const source = image(3, [
      [0, 1, 2, 250, 251, 252, 9, 8, 7],
      [100, 110, 120, 255, 0, 255, 1, 1, 1]
    ]);
    const back = decodePng(encodePng(source));

    expect(back.width).toBe(3);
    expect(back.height).toBe(2);
    expect([...back.data]).toEqual([...source.data]);
  });

  test('rejects bytes that are not a PNG', () => {
    expect(() =>
      decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))
    ).toThrow('not a PNG');
  });
});

describe('the scaler (bilinear, pixel centres, clamped edges)', () => {
  test('stretching 2 pixels to 4 reads the half-pixel positions', () => {
    // Output centres map to input -0.25, 0.25, 0.75, 1.25: clamped 0, then 25%, 75%, clamped 100.
    const wide = resize(image(2, [[0, 0, 0, 100, 100, 100]]), 4, 1);

    expect([...wide.data]).toEqual([
      0, 0, 0, 25, 25, 25, 75, 75, 75, 100, 100, 100
    ]);
  });

  test('the same size is the identity', () => {
    const source = image(2, [
      [10, 20, 30, 40, 50, 60],
      [70, 80, 90, 100, 110, 120]
    ]);

    expect([...resize(source, 2, 2).data]).toEqual([...source.data]);
  });

  test('a flat image stays flat at 800x600 to 1024x768 and back', () => {
    const flat = {
      data: new Uint8Array(800 * 600 * 3).fill(173),
      height: 600,
      width: 800
    };
    const there = resize(flat, 1024, 768);
    const back = resize(there, 800, 600);

    expect(there.data.every((value) => value === 173)).toBe(true);
    expect(back.data.every((value) => value === 173)).toBe(true);
  });

  test('shrinking averages the pixels it covers', () => {
    const two = resize(
      image(4, [[0, 0, 0, 100, 100, 100, 100, 100, 100, 200, 200, 200]]),
      2,
      1
    );

    // Triangle weights of support 2: output 0 centre 1 covers pixels 0..1 (weights 1/4, 3/4 of the clamped window).
    expect(two.data[0]).toBeGreaterThan(0);
    expect(two.data[0]).toBeLessThan(100);
    expect(two.data[3]).toBeGreaterThan(100);
    expect(two.data[3]).toBeLessThan(200);
  });
});

describe('the record reader', () => {
  /** One `cameras.json` card. */
  const card = (
    name: string,
    line: string | undefined,
    matrix: number[] | undefined
  ) => ({
    console: line,
    m1c0: matrix,
    name,
    spot: [1, 2, 1.5708]
  });
  const matrix = [1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7, 0, 0, 0, 1];

  test('takes the bot from the T229REC or T229PLACE line and the heading from the spot', () => {
    const shots = readShots(
      JSON.stringify([
        card(
          'a',
          'T229REC a sim=118933 tr=15.9965 -252.005 290.259 0 0 1 1.5708',
          matrix
        ),
        card(
          'b',
          'T229PLACE b sim=139355 tr=-47.4 -319.8 218.5 0 0 1 3.1416',
          matrix
        )
      ])
    );

    expect(shots).toEqual([
      {
        bot: [15.9965, -252.005, 290.259],
        frameAgeMs: 139355 - (118933 - 3000),
        matrix,
        name: 'a',
        sim: 118933,
        yaw: 1.5708
      },
      {
        bot: [-47.4, -319.8, 218.5],
        matrix,
        name: 'b',
        sim: 139355,
        yaw: 1.5708
      }
    ]);
  });

  test('keeps the z the script placed the bot at (the spot z, 149.9 for deadcolony bda-spawn) and none for a null one', () => {
    const [placed, none] = readShots(
      JSON.stringify([
        {
          ...card('p', 'T229REC p sim=1 tr=1 2 3 0 0 1 1.5', matrix),
          spot: [1, 2, 1.5, 149.9]
        },
        {
          ...card('n', 'T229REC n sim=1 tr=1 2 3 0 0 1 1.5', matrix),
          spot: [1, 2, 1.5, null]
        }
      ])
    );

    expect(placed?.spotZ).toBe(149.9);
    expect(none?.spotZ).toBeUndefined();
  });

  test('the frame age is the next placement minus this one (deadcolony bda-spawn 5502 ms, world_3 ship-bubbles 8255 ms)', () => {
    const [bda, bdb] = readShots(
      JSON.stringify([
        card(
          'bda-spawn',
          'T229REC bda-spawn sim=105676 tr=26.1528 -251.127 142.185 0 0 1 1.5',
          matrix
        ),
        card(
          'bdb-lightning',
          'T229REC bdb-lightning sim=111178 tr=-40.3103 -121.527 138.7 0 0 -1 0.94',
          matrix
        )
      ])
    );
    const [ship] = readShots(
      JSON.stringify([
        card(
          'ship-bubbles',
          'T229REC ship-bubbles sim=129816 tr=-148.672 505.702 129.076 0 0 1 1.1',
          matrix
        ),
        card(
          'ruin-high',
          'T229PLACE ruin-high sim=135071 tr=-314.474 346.368 136.76 1 0 0 0',
          undefined
        )
      ])
    );

    expect(bda?.frameAgeMs).toBe(5502);
    expect(bdb?.frameAgeMs).toBeUndefined();
    expect(ship?.frameAgeMs).toBe(8255);
  });

  test('skips a record with no matrix or no line (world_3 ruins-far)', () => {
    expect(
      readShots(
        JSON.stringify([
          card('x', undefined, matrix),
          card('y', 'T229REC y sim=1 tr=1 2 3', undefined)
        ])
      )
    ).toEqual([]);
  });

  test('the port yaw is the negated heading', () => {
    expect(portYaw(1.5)).toBe(-1.5);
  });
});

describe('the deadcolony bda-spawn flare calibration (T-289)', () => {
  test('poses the flare clock to the Proton read and scores against its frame', () => {
    const spec = MAPS.deadcolony;

    // `work/t-289/proton/run/sun.json` `+0x36c` (brightness elapsed) = 18.369949 s.
    expect(spec?.calibration.sceneSeconds).toEqual({ 'bda-spawn': 18.369949 });
    expect(spec?.reference).toEqual({
      'bda-spawn': 'work/t-289/proton/frames/bda-spawn.png'
    });
  });
});
