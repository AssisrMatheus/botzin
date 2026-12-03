// T-185: a bot's footprint mechanics (the corners, the ray, the print hook; the steps are `scenes/match/effect-triggers.test.ts`) against `script:base/server/player.cs:541-555,631-636,846-863` and the stock
// `Player::updateActionThread` (`player.cc:2066-2142`; the binary's is `bin:0x4a4ff0`) and `DecalManager::addDecal`
// (`decalManager.cc:246-281`). The datablock tests are skipped when the decompiled scripts are not on disk (spec: docs/specs/release/versions.md#static-release-staging).
import { describe, expect, test } from 'bun:test';

import {
  createFootprints,
  DECAL_BLOCKS,
  decalCorners,
  FOOTPRINT_RULES,
  type TerrainCast
} from './footprints.ts';

/** A flat terrain at `height`, a `slope` along x (rise per metre) at most. */
const ground = (height: number, slope = 0): TerrainCast => {
  /** The surface height under a point. */
  const surface = (x: number) => height + slope * x;
  const length = Math.hypot(slope, 1);

  return {
    /** The plane's unit normal. */
    normal: (_from, _to, axis) => [-slope / length, 0, 1 / length][axis] ?? 0,
    /** The crossing of a segment with the plane. */
    t: (from, to) => {
      const top = from[2] - surface(from[0]);
      const bottom = to[2] - surface(to[0]);

      return top >= 0 && bottom <= 0 ? top / (top - bottom) : -1;
    }
  };
};

/** Collects the prints the kit leaves. */
const harness = (cast: TerrainCast) => {
  const prints: { ageMs?: number; corners: number[]; texture: string }[] = [];
  const footprints = createFootprints({
    cast,
    hooks: {
      /** Records one print. */
      add: (texture, corners, ageMs) => {
        prints.push({ ageMs, corners: [...corners], texture });
      }
    }
  });

  return { footprints, prints };
};

describe('the footprints', () => {
  test('a quad is 2 * sizeX wide and 2 * sizeY long, lifted 0.008 along the normal, in the original corner order', () => {
    const out = new Float32Array(12);
    const placed = decalCorners(
      [10, 20, 5],
      [0, 1, 0],
      [0, 0, 1],
      1,
      DECAL_BLOCKS.LightMaleFootprint,
      out
    );

    expect(placed).toBe(true);
    // `vecX = rot x normal = (1, 0, 0)`, `vecY = normal x vecX = (0, 1, 0)`; corners (+,+), (+,-), (-,-), (-,+).
    expect([...out]).toEqual(
      [
        10.125, 20.25, 5.008, 10.125, 19.75, 5.008, 9.875, 19.75, 5.008, 9.875,
        20.25, 5.008
      ].map((value) => Math.fround(value))
    );
  });

  test('a forward axis within the 0.98 dot of the normal leaves no print', () => {
    const out = new Float32Array(12);

    expect(
      decalCorners(
        [0, 0, 0],
        [0, 0, 1],
        [0, 0, 1],
        1,
        DECAL_BLOCKS.LightMaleFootprint,
        out
      )
    ).toBe(false);
    expect(FOOTPRINT_RULES.skewLimit).toBe(0.98);
  });

  test("place (the dev command, T-219) leaves the live step's print under the point, at the given age and yaw", () => {
    const { footprints, prints } = harness(ground(5));

    expect(footprints.place('LightMaleFootprint', [10, 20, 5], 0, 4000)).toBe(
      true
    );
    expect(prints).toHaveLength(1);
    expect(prints[0]?.ageMs).toBe(4000);
    expect(prints[0]?.texture).toBe('footprint');
    // The same corners as `decalCorners` for yaw 0 on flat ground at the hit (10, 20, 5).
    expect(prints[0]?.corners.map((value) => Number(value.toFixed(3)))).toEqual(
      [
        10.125, 20.25, 5.008, 10.125, 19.75, 5.008, 9.875, 19.75, 5.008, 9.875,
        20.25, 5.008
      ]
    );
    // A point 3 m above the ground is out of the 2 m ray: no print.
    expect(footprints.place('LightMaleFootprint', [10, 20, 8], 0, 0)).toBe(
      false
    );
    expect(prints).toHaveLength(1);
  });

  test('the ray starts 0.01 above the foot: ground within that height still takes the print, ground above it does not', () => {
    const near = harness(ground(0.005));
    const far = harness(ground(0.02));

    expect(near.footprints.place('LightMaleFootprint', [0, 0, 0], 0, 0)).toBe(
      true
    );
    expect(far.footprints.place('LightMaleFootprint', [0, 0, 0], 0, 0)).toBe(
      false
    );
  });
});
