// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import { describe, expect, test } from 'bun:test';

import {
  createLocalLightSink,
  createSelectionScratch,
  distanceAttenuation,
  FLOATS_PER_LIGHT,
  LIGHTNING_SLOTS,
  MAX_PACKED_LIGHTS,
  pulsingLightIntensity,
  selectLights,
  staticBudgetOf,
  type StaticEmitter
} from './pool.ts';

/** The eye at the origin. */
const EYE = [0, 0, 0] as const;

/** A fresh output buffer. */
const output = () => new Float32Array(MAX_PACKED_LIGHTS * FLOATS_PER_LIGHT);

/** The packed lights as (cutoff, red x intensity, rank) triples, in slot order. */
const slots = (out: Float32Array, count: number) =>
  Array.from({ length: count }, (_, slot) => [
    out[slot * FLOATS_PER_LIGHT + 3],
    out[slot * FLOATS_PER_LIGHT + 4],
    out[slot * FLOATS_PER_LIGHT + 7]
  ]);

describe('distanceAttenuation (r187 getDistanceAttenuation, LightUtils.js:13-25)', () => {
  test('decay 1 is 1/d inside the window and 0 at the cutoff', () => {
    expect(distanceAttenuation(1, 0, 1)).toBeCloseTo(1, 12);
    expect(distanceAttenuation(2, 0, 1)).toBeCloseTo(0.5, 12);
    expect(distanceAttenuation(4, 4, 1)).toBe(0);
    expect(distanceAttenuation(5, 4, 1)).toBe(0);
  });

  test('the window is ( 1 - ( d / r )^4 )^2', () => {
    const d = 2;
    const r = 4;

    expect(distanceAttenuation(d, r, 0)).toBeCloseTo(
      (1 - (d / r) ** 4) ** 2,
      12
    );
  });

  test('the falloff never exceeds 100 near the light (the 0.01 floor)', () => {
    expect(distanceAttenuation(0, 4, 2)).toBeCloseTo(100, 6);
  });
});

describe('pulsingLightIntensity (stock Item::registerLights, item.cc:255-273)', () => {
  test('starts at the mean, peaks at lightTime / 2 and never drops under 0.15', () => {
    expect(pulsingLightIntensity(0, 500)).toBeCloseTo(0.15 + 0.85 * 0.5, 12);
    expect(pulsingLightIntensity(250, 500)).toBeCloseTo(1, 12);
    expect(pulsingLightIntensity(750, 500)).toBeCloseTo(0.15, 12);
    expect(pulsingLightIntensity(250, 500, 0.5)).toBeCloseTo(0.5, 12);
  });
});

describe('selectLights: the steal rule (lighting-shadows.md "Pitfalls", oracle addition 6)', () => {
  test('an explosion is never stolen by brighter projectiles or items', () => {
    const sink = createLocalLightSink();

    for (let i = 0; i < 6; i += 1)
      sink.submit('projectile', 0, 0, -2, 10, 1, 1, 1, 50);
    sink.submit('item', 0, 0, -1, 10, 1, 1, 1, 100);
    sink.submit('explosion', 0, 0, -100, 3, 0.1, 0.1, 0, 0.1);

    const out = output();
    const count = selectLights(
      sink,
      [],
      { events: 4, lightning: 0, statics: 0 },
      EYE,
      1,
      out,
      createSelectionScratch()
    );

    expect(count).toBe(4);
    // Highest rank first: the explosion (rank 2), then three projectiles (rank 1); the item (rank 0) is out.
    expect(slots(out, count).map((slot) => slot[2])).toEqual([2, 1, 1, 1]);
  });

  test('among one kind the dimmest goes first', () => {
    const sink = createLocalLightSink();

    sink.submit('projectile', 0, 0, -10, 4, 1, 1, 1, 1);
    sink.submit('projectile', 0, 0, -10, 4, 1, 1, 1, 3);
    sink.submit('projectile', 0, 0, -10, 4, 1, 1, 1, 2);

    const out = output();
    const count = selectLights(
      sink,
      [],
      { events: 2, lightning: 0, statics: 0 },
      EYE,
      1,
      out,
      createSelectionScratch()
    );

    expect(slots(out, count).map((slot) => slot[1])).toEqual([3, 2]);
  });

  test('strike flashes take only their reserved slots and never an event slot', () => {
    const sink = createLocalLightSink();

    for (let i = 0; i < 5; i += 1)
      sink.submit('lightning', 0, 50, 0, 100, 1, 1, 1, 10);
    sink.submit('explosion', 0, 0, -5, 6, 0.5, 0.5, 0, 1);

    const out = output();
    const count = selectLights(
      sink,
      [],
      { events: 4, lightning: LIGHTNING_SLOTS, statics: 0 },
      EYE,
      1,
      out,
      createSelectionScratch()
    );

    expect(slots(out, count).map((slot) => slot[2])).toEqual([3, 3, 2]);

    // Off the storm maps the flashes get nothing.
    const none = selectLights(
      sink,
      [],
      { events: 4, lightning: 0, statics: 0 },
      EYE,
      1,
      out,
      createSelectionScratch()
    );

    expect(none).toBe(1);
  });

  test('static emitters keep their own budget: events never steal them', () => {
    const sink = createLocalLightSink();

    for (let i = 0; i < 10; i += 1)
      sink.submit('explosion', 0, 0, -5, 6, 1, 1, 0, 5);

    const lava: StaticEmitter = {
      colour: [1, 0.3, 0],
      cutoff: 12,
      intensity: 2,
      position: [0, 0, -20],
      source: 'liquid:Lava'
    };
    const out = output();
    const count = selectLights(
      sink,
      [lava, lava, lava],
      { events: 4, lightning: 0, statics: staticBudgetOf(4, 0.5) },
      EYE,
      1,
      out,
      createSelectionScratch()
    );

    expect(count).toBe(6);
    expect(slots(out, count).filter((slot) => slot[0] === 12)).toHaveLength(2);
  });

  test('the gain scales every intensity; a zero-intensity submission is ignored', () => {
    const sink = createLocalLightSink();

    sink.submit('projectile', 0, 0, -1, 4, 0.5, 0.5, 0.25, 2);
    sink.submit('projectile', 0, 0, -1, 4, 0.5, 0.5, 0.25, 0);

    const out = output();
    const count = selectLights(
      sink,
      [],
      { events: 4, lightning: 0, statics: 0 },
      EYE,
      3,
      out,
      createSelectionScratch()
    );

    expect(count).toBe(1);
    expect(out[4]).toBeCloseTo(0.5 * 2 * 3, 6);
  });

  test('a full sink drops and counts the overflow, and clear empties it', () => {
    const sink = createLocalLightSink();

    for (let i = 0; i < 200; i += 1)
      sink.submit('item', 0, 0, 0, 1, 1, 0, 0, 1);

    expect(sink.count()).toBe(128);
    expect(sink.dropped()).toBe(72);
    sink.clear();
    expect(sink.count()).toBe(0);
  });
});
