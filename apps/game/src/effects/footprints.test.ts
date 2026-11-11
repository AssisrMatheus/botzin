import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

// T-185: a bot's footprints against `script:base/server/player.cs:541-555,631-636,846-863` and the stock
// `Player::updateActionThread` (`player.cc:2066-2142`; the binary's is `bin:0x4a4ff0`) and `DecalManager::addDecal`
// (`decalManager.cc:246-281`). The datablock tests are skipped when the decompiled scripts are not on disk (INV-ORIGINALS-002).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  createFootprints,
  DECAL_BLOCKS,
  decalCorners,
  FOOTPRINT_RULES,
  SHAPE_FOOTPRINTS,
  type TerrainCast
} from './footprints.ts';

const ROOT = join(import.meta.dir, '../../../..');
const SCRIPT = join(ROOT, 'work/scripts/decompiled/base/server/player.cs');
const present = existsSync(SCRIPT);
const text = present ? readFileSync(SCRIPT, 'utf8') : '';

/** The fields of one datablock of `player.cs`. */
const fields = (type: string, name: string) => {
  const start = text.indexOf(`datablock ${type}(${name}`);
  const end = text.indexOf('\n};', start);
  const found = new Map<string, string>();

  for (const match of text
    .slice(start, end)
    .matchAll(/^\s+(\w+)\s*=\s*"?([^";]*)"?;/gm)) {
    found.set(match[1] ?? '', (match[2] ?? '').trim());
  }

  return found;
};

describe.skipIf(!present)('the footprint values equal player.cs', () => {
  test('the three DecalData blocks: sizes and textures', () => {
    for (const [name, block] of Object.entries(DECAL_BLOCKS)) {
      const found = fields('DecalData', name);

      expect(Number(found.get('sizeX'))).toBe(block.sizeX);
      expect(Number(found.get('sizeY'))).toBe(block.sizeY);
      expect(found.get('textureName')).toBe(
        `~/data/shapes/player/${block.texture}`
      );
    }
  });

  test('DefaultShape names LightMaleFootprint with decalOffset 0.25; the G2 shapes override the decal', () => {
    const base = fields('PlayerData', 'DefaultShape');

    expect(base.get('DecalData')).toBe('LightMaleFootprint');
    expect(Number(base.get('decalOffset'))).toBe(0.25);

    for (const [shape, wanted] of Object.entries(SHAPE_FOOTPRINTS)) {
      const found = fields('PlayerData', shape);

      expect(found.get('DecalData')).toBe(wanted.decal);
      expect(Number(found.get('decalOffset'))).toBe(wanted.offset);
    }
  });

  test('the foot puff and dust fields are set and never played: no script adds a material mapping', () => {
    const base = fields('PlayerData', 'DefaultShape');

    expect(base.get('footPuffEmitter')).toBe('LightPuffEmitter');
    expect(base.get('footPuffNumParts')).toBe('10');
    expect(base.get('footPuffRadius')).toBe('0.25');
    expect(base.get('dustEmitter')).toBe('LiftoffDustEmitter');
  });
});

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

/** A snapshot with one bot (id 1) on the `run` sequence at `position`, facing `yaw`. */
const snapshot = (
  sequencePosition: number,
  position: [number, number, number],
  yaw: number,
  defId = 'Bot01Shape'
) => {
  const bot = {
    bodyBlend: 1,
    bodyPosition: sequencePosition,
    bodySequence: 2,
    bodyTimeScale: 1,
    corrected: false,
    curr: { pitch: 0, position, yaw },
    defId,
    health: 100,
    id: 1,
    imageState: null,
    kind: 'bot',
    life: 'alive',
    maxHealth: 100,
    mountedWeapon: null,
    name: '',
    opacity: 1,
    prev: { pitch: 0, position, yaw },
    team: null
  } satisfies EntityView;

  return { entities: [bot] } as unknown as RenderSnapshot;
};

/** Collects the prints a bot leaves. */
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

  test('the right foot steps at +0.25 along the right axis, the left at -0.25, on the ground below it', () => {
    const { footprints, prints } = harness(ground(3));

    footprints.onTick(snapshot(0, [100, 200, 3], 0));
    // `run` turns the right foot on at 0.0238 (`footsteps.ts`): the first tick past it is the right foot.
    footprints.onTick(snapshot(0.05, [100, 200, 3], 0));
    expect(prints).toHaveLength(1);

    const [right] = prints;
    const centreX = ((right?.corners[0] ?? 0) + (right?.corners[6] ?? 0)) / 2;
    const centreY = ((right?.corners[1] ?? 0) + (right?.corners[7] ?? 0)) / 2;

    expect(centreX).toBeCloseTo(100.25, 5);
    expect(centreY).toBeCloseTo(200, 5);
    expect(right?.texture).toBe('footprint');

    // The left foot's trigger is at 0.5714.
    footprints.onTick(snapshot(0.6, [100, 200, 3], 0));
    expect(prints).toHaveLength(2);

    const left = prints[1];

    expect(((left?.corners[0] ?? 0) + (left?.corners[6] ?? 0)) / 2).toBeCloseTo(
      99.75,
      5
    );
  });

  test('a bot facing 90 degrees puts its feet along y, and the print follows its heading', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0, [0, 0, 0], Math.PI / 2));
    footprints.onTick(snapshot(0.05, [0, 0, 0], Math.PI / 2));

    const [right] = prints;
    const c = right?.corners ?? [];

    // The right axis is (cos 90, sin 90) = (0, 1): the right foot is at y +0.25; forward is (-1, 0): the quad is 0.5 long along x.
    expect((c[1] ?? 0) + (c[7] ?? 0)).toBeCloseTo(0.5, 5);
    expect(Math.abs((c[1] ?? 0) - (c[10] ?? 0))).toBeCloseTo(0.25, 5);
    expect(Math.abs((c[0] ?? 0) - (c[3] ?? 0))).toBeCloseTo(0.5, 5);
  });

  test('the ray starts 0.01 above the foot and reaches 2 below it: ground further down leaves no print', () => {
    const { footprints, prints } = harness(ground(-2.5));

    footprints.onTick(snapshot(0, [0, 0, 0], 0));
    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    expect(prints).toHaveLength(0);

    const near = harness(ground(-1.9));

    near.footprints.onTick(snapshot(0, [0, 0, 0], 0));
    near.footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    expect(near.prints).toHaveLength(1);
  });

  test('a print lies on a slope: its corners are on the plane, 0.008 along the normal', () => {
    const { footprints, prints } = harness(ground(0, 0.5));

    // The foot is at x = 0.25, where the ground is at z = 0.125.
    footprints.onTick(snapshot(0, [0, 0, 0.125], 0));
    footprints.onTick(snapshot(0.05, [0, 0, 0.125], 0));

    const corners = prints[0]?.corners ?? [];
    const length = Math.hypot(0.5, 1);

    for (let corner = 0; corner < 4; corner += 1) {
      const x = corners[corner * 3] ?? 0;
      const z = corners[corner * 3 + 2] ?? 0;

      // `z = 0.5 x` plus 0.008 along the unit normal (-0.5, 0, 1) / length: a vertical gap of `0.008 * length`.
      expect(z - 0.5 * x).toBeCloseTo(0.008 * length, 4);
    }
  });

  test('a G2 bot leaves its own decal', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0, [0, 0, 0], 0, 'BotG202Shape'));
    footprints.onTick(snapshot(0.05, [0, 0, 0], 0, 'BotG202Shape'));
    expect(prints[0]?.texture).toBe('footprint_g2_02');
  });

  test('reset forgets the threads: the first tick after it steps from the start', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    footprints.reset();
    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    expect(prints).toHaveLength(2);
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
});
