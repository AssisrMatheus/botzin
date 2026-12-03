// T-203 oracle, unit part: swamp's and deadcolony's `Lightning(LightBoltz)` and `LightningData(LightningStorm)` are read
// with the values on their lines (`swamp.mis:1430-1444`, `deadcolony.mis:577-591`, `environment.cs:12-47`, re-read here
// when `work/` has the scripts), world_1 and iceland have none, and the bolt's pool, thunder and cleanup follow the rules
// the module computes (`packages/sim/src/lightning.rs` carries the parity tests of those rules). The drawing is checked by
// a frame; this file checks what a frame cannot: the pool, the cues, the memory.
import { describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PerspectiveCamera, Texture } from 'three/webgpu';

import {
  type LightningDesc,
  readMapEnvironment
} from '../render-kit/world/map-environment.ts';
import { DESCRIPTIONS, PROFILES } from '../scenes/match/data/audio-table.ts';
import { lightningLevers, lightningParams } from './lightning-params.ts';
import {
  CAPACITY,
  createLightning,
  type LightningBridge,
  MAX_STRIKES,
  PARAM_FLOATS,
  RECORD_FLOATS,
  RECORDS_PER_STRIKE,
  ruleBlock,
  STOCK_LIGHTNING,
  type ThunderCue
} from './lightning.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const SCRIPTS = join(ROOT, 'work/scripts/decompiled/base');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));

/** The lightning rules of a map, which must read. */
const rulesOf = (mapId: string) => {
  const environment = readMapEnvironment(content, mapId);

  if (environment instanceof Error) throw environment;

  return environment.lightning;
};

/** The first lightning rule of a map. */
const ruleOf = (mapId: string): LightningDesc => {
  const [rule] = rulesOf(mapId);

  if (rule === undefined) throw new Error(`${mapId} has no Lightning`);

  return rule;
};

/** A stand-in for the module: strikes fire every 100 ticks, each with `records` segments, thunder after 2 s. */
const fakeBridge = (records = 10) => {
  const buffer = new Float32Array(RECORDS_PER_STRIKE * RECORD_FLOATS);
  let disposed = 0;
  let emits = 0;
  let setRules = 0;
  const bridge: LightningBridge = {
    /** `Strike::deathAge`. */
    deathAge: () => 1.6,
    /** Counts the release of the scratch buffers. */
    dispose: () => {
      disposed += 1;
    },
    /** Writes `records` segments. */
    emit: () => {
      emits += 1;
      buffer.fill(emits, 0, records * RECORD_FLOATS);

      return records;
    },
    /** The record buffer. */
    records: () => buffer,
    /** Counts the parameter block writes. */
    setRule: () => {
      setRules += 1;
    },
    /** A strike at x `10 + index`, y 20. */
    strike: (_seed, index, out) => {
      out.set([0, 0, 10 + index, 20, 0, 0, 0, 0]);

      return 0;
    },
    /** One strike per 100 ticks. */
    strikesByTick: (_perMinute, ticks) => Math.floor(ticks / 100),
    /** Thunder after 2 s with sound `index % sounds`. */
    thunder: (_seed, index, _camera, _strike, sounds, out) => {
      out.set([1, 2, index % sounds]);

      return 0;
    }
  };

  return {
    bridge,
    /** The calls the module saw. */
    counts: () => ({ disposed, emits, setRules })
  };
};

/** A camera at the origin. */
const camera = new PerspectiveCamera();

describe('the map data', () => {
  test('swamp and deadcolony read their Lightning with the values on their lines', () => {
    const swamp = ruleOf('swamp');

    expect(swamp).toMatchObject({
      boltStartRadius: 20,
      chanceToHitTarget: 1,
      color: [1, 1, 1, 1],
      fadeColor: [0.1, 0.1, 1, 1],
      name: 'LightBoltz',
      position: [13.985, -344.408, 387.7],
      scale: [500, 500, 800],
      strikeRadius: 30,
      strikesPerMinute: 5,
      strikeWidth: 0.5,
      useFog: true
    });
    expect(swamp.thunderSounds).toEqual([
      'ThunderCrash1Sound',
      'ThunderCrash2Sound',
      'ThunderCrash3Sound',
      'ThunderCrash4Sound'
    ]);
    expect(swamp.strikeTexture).toBe('data/environment/lightning.dml');

    const dead = ruleOf('deadcolony');

    expect(dead).toMatchObject({
      position: [106.038, -101.95, 320.3],
      scale: [400, 400, 800],
      strikesPerMinute: 5,
      useFog: true
    });
  });

  test('a map without a Lightning builds none', () => {
    for (const map of ['world_1', 'iceland', 'world_3', 'world_4']) {
      expect(rulesOf(map)).toEqual([]);
    }
  });

  test.skipIf(!existsSync(join(SCRIPTS, 'data/missions/swamp.mis')))(
    'the mission lines are the ones the pack holds',
    () => {
      const missions = join(SCRIPTS, 'data/missions');

      for (const [map, line] of [
        ['swamp', 1430],
        ['deadcolony', 577]
      ] as const) {
        const lines = readFileSync(join(missions, `${map}.mis`), 'utf8').split(
          '\n'
        );
        const from = lines.findIndex((text) =>
          text.includes('new Lightning(LightBoltz)')
        );

        expect(from).toBeGreaterThan(0);
        const block = lines.slice(from, from + 15).join('\n');
        const rule = ruleOf(map);

        expect(block).toContain(
          `strikesPerMinute = "${String(rule.strikesPerMinute)}"`
        );
        expect(block).toContain(`strikeWidth = "${String(rule.strikeWidth)}"`);
        expect(block).toContain(
          `strikeRadius = "${String(rule.strikeRadius)}"`
        );
        expect(block).toContain(`scale = "${rule.scale.join(' ')}"`);
        expect(line).toBeGreaterThan(500);
      }
    }
  );

  test('the datablock names four thunder sounds the audio table plays', () => {
    for (const name of ruleOf('swamp').thunderSounds) {
      expect(name in PROFILES).toBe(true);
    }
    expect(PROFILES.ThunderCrash1Sound.file).toBe('environment/thunder1.ogg');
    expect(DESCRIPTIONS.AudioThunder3d).toMatchObject({
      isLooping: false,
      maxDistance: 8000,
      positional: true,
      referenceDistance: 500,
      volume: 1
    });
  });

  test.skipIf(!existsSync(join(SCRIPTS, 'server/environment.cs')))(
    'the thunder datablock text carries the values the table copies',
    () => {
      const text = readFileSync(join(SCRIPTS, 'server/environment.cs'), 'utf8');

      expect(text).toContain('referenceDistance = "500"');
      expect(text).toContain('maxDistance = "8000"');
      expect(text).toContain('thunderSounds["3"] = ThunderCrash4Sound');
    }
  );
});

describe('the parameter block', () => {
  test('is the rule in the module’s order', () => {
    const block = ruleBlock(ruleOf('swamp'), new Float32Array(PARAM_FLOATS));

    expect([...block]).toEqual(
      [
        5, 0.5, 30, 1, 20, 13.985, -344.408, 387.7, 500, 500, 800, 1, 1, 1, 1,
        0.1, 0.1, 1, 1, 60
      ].map((value) => Math.fround(value))
    );
  });

  test('the stock rule is the constructor (bin:0x501260)', () => {
    expect(STOCK_LIGHTNING).toMatchObject({
      boltStartRadius: 20,
      chanceToHitTarget: 0.5,
      scale: [512, 512, 300],
      strikesPerMinute: 12,
      strikeWidth: 2.5,
      useFog: true
    });
  });

  test('the lever group holds the look values with the original as the default', () => {
    expect(lightningLevers.defaults).toEqual({
      decodeColour: true,
      intensity: 1,
      jitterHz: 60,
      widthScale: 1
    });
    expect(lightningParams).toEqual(lightningLevers.defaults);
  });
});

describe('the strikes', () => {
  /** A bolt over swamp's rule with a stand-in module. */
  const build = (records = 10) => {
    const fake = fakeBridge(records);
    const cues: ThunderCue[] = [];
    const lightning = createLightning({
      bridge: fake.bridge,
      /** The ground 100 units under the box top. */
      groundAt: (_x, _y, top) => top - 100,
      /** Records the cue. */
      onThunder: (cue) => {
        cues.push(cue);
      },
      rule: ruleOf('swamp'),
      seed: [1, 2]
    });

    return { cues, fake, lightning };
  };

  test('a strike starts when the sim tick reaches it, lives 1.6 s and leaves nothing', () => {
    const { lightning } = build();

    lightning.update(0, 99, camera);
    expect(lightning.describe().spawned).toBe(0);
    expect(lightning.mesh.visible).toBe(false);
    lightning.update(1, 100, camera);
    expect(lightning.describe().spawned).toBe(1);
    expect(lightning.describe().active).toHaveLength(1);
    expect(lightning.describe().drawn).toBe(10);
    expect(lightning.mesh.visible).toBe(true);
    lightning.update(2.5, 100, camera);
    expect(lightning.describe().active).toHaveLength(1);
    lightning.update(2.7, 100, camera);
    expect(lightning.describe().active).toHaveLength(0);
    expect(lightning.describe().drawn).toBe(0);
    expect(lightning.mesh.visible).toBe(false);
  });

  test('the ray ends the bolt on the ground below the strike point', () => {
    const { lightning } = build();

    lightning.update(0, 100, camera);
    const end = lightning.describe().active[0]?.end;

    expect(end?.slice(0, 2)).toEqual([10, 20]);
    expect(end?.[2]).toBeCloseTo(787.7 - 100, 6);
  });

  test('the thunder is the datablock’s sound, after the delay the module gives, at the strike with z 0', () => {
    const { cues, lightning } = build();

    lightning.update(0, 100, camera);
    expect(cues).toEqual([
      {
        delaySeconds: 2,
        position: [10, 20, 0],
        profile: 'ThunderCrash1Sound'
      }
    ]);
    lightning.update(1, 200, camera);
    expect(cues[1]?.profile).toBe('ThunderCrash2Sound');
  });

  test('a resume past the pool starts only the last strike, a restart starts the schedule over', () => {
    const { lightning } = build();

    lightning.update(0, 5000, camera);
    expect(lightning.describe().spawned).toBe(50);
    expect(lightning.describe().active).toHaveLength(1);
    lightning.update(0.1, 100, camera);
    expect(lightning.describe().spawned).toBe(1);
  });

  test('the pool holds MAX_STRIKES and the instance buffer never overruns', () => {
    const { lightning } = build(RECORDS_PER_STRIKE);

    for (let step = 1; step <= 10; step += 1) {
      lightning.update(step * 0.01, step * 100, camera);
    }
    const described = lightning.describe();

    expect(described.active.length).toBeLessThanOrEqual(MAX_STRIKES);
    expect(described.drawn).toBeLessThanOrEqual(CAPACITY);
    expect(described.capacity).toBe(MAX_STRIKES * RECORDS_PER_STRIKE);
  });

  test('a strike ends on the bot the sim tick chose (T-235): the bolt, the thunder and the point', () => {
    const fake = fakeBridge();
    const cues: ThunderCue[] = [];
    const asked: number[] = [];
    const lightning = createLightning({
      bridge: fake.bridge,
      /** The ground 100 units under the box top (not used for a targeted strike). */
      groundAt: (_x, _y, top) => top - 100,
      /** Records the cue. */
      onThunder: (cue) => {
        cues.push(cue);
      },
      rule: ruleOf('swamp'),
      seed: [1, 2],
      /** Strike 0 finds a bot at (3, 4, 5); the others find none. Records each question. */
      target: (index, out) => {
        asked.push(index);
        out.set([3, 4, 5]);

        return index === 0;
      }
    });

    // The sim ticks 98, 99: nothing due, nothing asked. Tick 100 fires strike 0: asked once, at that tick.
    lightning.onTick(98);
    lightning.onTick(99);
    expect(asked).toEqual([]);
    lightning.onTick(100);
    lightning.onTick(100);
    expect(asked).toEqual([0]);
    // The draw a frame later begins the strike on the chosen target, not on the ray's ground.
    lightning.update(0, 100, camera);
    expect(lightning.describe().active).toMatchObject([
      { end: [3, 4, 5], index: 0, targeted: true }
    ]);
    expect(cues[0]?.position).toEqual([3, 4, 0]);
    // Strike 1 finds no bot: it ends on the ground at the point of the module's geometry.
    lightning.onTick(200);
    lightning.update(1, 200, camera);
    expect(asked).toEqual([0, 1]);
    expect(lightning.describe().active[1]).toMatchObject({
      end: [11, 20, 687.7],
      index: 1,
      targeted: false
    });
  });

  test('a tick that goes back chooses the strikes after it again, a map without a target source asks nothing', () => {
    const asked: number[] = [];
    const fake = fakeBridge();
    const lightning = createLightning({
      bridge: fake.bridge,
      /** Ground at 0. */
      groundAt: () => 0,
      /** Ignores the cue. */
      onThunder: () => undefined,
      rule: ruleOf('swamp'),
      seed: [1, 2],
      /** Records the question and finds nothing. */
      target: (index) => {
        asked.push(index);

        return false;
      }
    });

    lightning.onTick(100);
    lightning.onTick(150);
    // A rollback to before the strike, then forward again: the strike is chosen again from the corrected state.
    lightning.onTick(99);
    lightning.onTick(100);
    expect(asked).toEqual([0, 0]);

    const plain = createLightning({
      bridge: fakeBridge().bridge,
      /** Ground at 0. */
      groundAt: () => 0,
      /** Ignores the cue. */
      onThunder: () => undefined,
      rule: ruleOf('swamp'),
      seed: [1, 2]
    });

    plain.onTick(100);
    plain.update(0, 100, camera);
    expect(plain.describe().active).toMatchObject([{ targeted: false }]);
  });

  test('a map with no schedule never strikes on its own, the dev path strikes at a point', () => {
    const fake = fakeBridge();
    const lightning = createLightning({
      bridge: fake.bridge,
      /** Ground at 7. */
      groundAt: () => 7,
      /** Ignores the cue. */
      onThunder: () => undefined,
      rule: { ...STOCK_LIGHTNING, strikesPerMinute: 0 },
      seed: [3, 4]
    });

    lightning.update(1, 0, camera);
    expect(lightning.describe().active).toHaveLength(0);
    lightning.strikeAt(-100, 50, 1);
    lightning.update(1.1, 0, camera);
    expect(lightning.describe().active).toMatchObject([{ end: [-100, 50, 7] }]);
  });

  test('a lever change reaches the module and dispose frees the module once', () => {
    const { fake, lightning } = build();

    lightning.update(0, 0, camera);
    const before = fake.counts().setRules;

    lightningParams.jitterHz = 30;
    lightning.update(0.1, 0, camera);
    lightningParams.jitterHz = lightningLevers.defaults.jitterHz;
    expect(fake.counts().setRules).toBe(before + 1);
    lightning.dispose();
    expect(fake.counts().disposed).toBe(1);
  });

  test('a restart leaves nothing: a new bolt after dispose has its own pool at baseline', () => {
    const first = build();

    first.lightning.update(0, 100, camera);
    first.lightning.dispose();
    const second = build();

    expect(second.lightning.describe().spawned).toBe(0);
    expect(second.lightning.describe().active).toHaveLength(0);
    expect(second.lightning.describe().drawn).toBe(0);
  });
});

test('reviewed strike frames load on a visible bolt and release on return to Classic', async () => {
  const list = {
    textures: ['first', 'next', 'last'].map((name) => ({
      file: `data/environment/${name}.webp`
    }))
  };
  const request = spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json(list)
  );
  const requested: string[] = [];
  let released = 0;
  let classic = true;
  const strikes = createLightning({
    bridge: fakeBridge().bridge,
    /** The strike lands on the test plane. */
    groundAt: () => 0,
    /** The test has no audio output. */
    onThunder: () => undefined,
    /** Every test frame must load. */
    onUnavailable: (message) => {
      throw new Error(message);
    },
    rule: STOCK_LIGHTNING,
    seed: [1, 2],
    textures: {
      /** Records which frame was requested and who releases it. */
      loadTexture: (url) => {
        requested.push(url);
        const image = new Texture();
        image.addEventListener('dispose', () => {
          released += 1;
        });
        return Promise.resolve(image);
      },
      /** Reads the active test tier. */
      quality: () => (classic ? 'classic' : 'high')
    }
  });
  try {
    const original = strikes.mesh.material.colorNode;
    strikes.update(0, 0, camera);
    strikes.strikeAt(0, 0, 0);
    strikes.update(0.1, 0, camera);
    expect(request).not.toHaveBeenCalled();
    expect(strikes.mesh.material.colorNode).toBe(original);
    classic = false;
    strikes.update(0.2, 0, camera);
    expect(request).toHaveBeenCalledTimes(1);
    await Bun.sleep(0);
    strikes.update(0.3, 0, camera);
    expect(requested.map((url) => url.split('/').pop())).toEqual([
      'first.webp',
      'next.webp',
      'last.webp'
    ]);
    expect(strikes.mesh.material.colorNode).not.toBe(original);
    classic = true;
    strikes.update(0.4, 0, camera);
    expect(strikes.mesh.material.colorNode).toBe(original);
    expect(released).toBe(3);
  } finally {
    request.mockRestore();
    strikes.dispose();
  }
});
