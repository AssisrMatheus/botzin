import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

// T-185 (steps, T-386): the bots' footprint triggers over the kit, against `script:base/server/player.cs:541-555,631-636,846-863` and the stock
// `Player::updateActionThread` (`player.cc:2066-2142`; the binary's is `bin:0x4a4ff0`) and `DecalManager::addDecal`
// (`decalManager.cc:246-281`). The datablock tests are skipped when the decompiled scripts are not on disk (spec: docs/specs/release/versions.md#static-release-staging).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  createFootprints,
  DECAL_BLOCKS,
  type TerrainCast
} from '../../render-kit/effects/footprints.ts';
import { createFootprintSteps, SHAPE_FOOTPRINTS } from './effect-triggers.ts';

const ROOT = join(import.meta.dir, '../../../../..');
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

  const steps = createFootprintSteps(footprints);

  return {
    footprints: {
      onTick: steps.onTick,
      place: footprints.place,
      reset: steps.reset
    },
    prints
  };
};

describe('the footprints', () => {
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

  test('the print is at the previous pose and its yaw, not the current one', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0, [100, 200, 0], 0));

    const moved = snapshot(0.05, [100, 200, 0], 0);
    const [bot] = moved.entities as unknown as {
      curr: { position: number[]; yaw: number };
    }[];

    // Only the current pose differs: another place and another heading (the ground is flat, so the ray still hits).
    if (bot !== undefined) {
      bot.curr = { position: [300, 400, 0], yaw: Math.PI / 2 };
    }
    footprints.onTick(moved);

    const c = prints[0]?.corners ?? [];

    expect(((c[0] ?? 0) + (c[6] ?? 0)) / 2).toBeCloseTo(100.25, 5);
    expect(((c[1] ?? 0) + (c[7] ?? 0)) / 2).toBeCloseTo(200, 5);
  });

  test('a G2 bot leaves its own decal', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0, [0, 0, 0], 0, 'BotG202Shape'));
    footprints.onTick(snapshot(0.05, [0, 0, 0], 0, 'BotG202Shape'));
    expect(prints[0]?.texture).toBe('footprint_g2_02');
  });

  test('a bot that leaves the snapshot loses its thread: when it returns it steps from the start', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    footprints.onTick({ entities: [] } as unknown as RenderSnapshot);
    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    expect(prints).toHaveLength(2);
  });

  test('reset forgets the threads: the first tick after it steps from the start', () => {
    const { footprints, prints } = harness(ground(0));

    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    footprints.reset();
    footprints.onTick(snapshot(0.05, [0, 0, 0], 0));
    expect(prints).toHaveLength(2);
  });
});

// T-386: the triggers over fakes of the kits. Each test names the rule whose line it pins; every one is checked against the
// body's behaviour (`work/t386/base`'s `singlecannon-effects.ts` `onTick`, `scenes/match/scene.ts` lightning block and drive calls).
import { TRAIL, TRAIL_MODE } from '@botzin/movie/movie-wasm';
import { PerspectiveCamera } from 'three';

import {
  BOT_BLOW_UPS,
  ITEM_BLOW_UPS
} from '../../render-kit/effects/blow-up.ts';
import { createWaterVolume } from '../../render-kit/effects/water-volume.ts';
import { WORLD_1_WATER } from '../../render-kit/world/world-environment.ts';
import { STOCK_LIGHTNING } from '../../renderer/lightning.ts';
import { PROJECTILES, SPLASHES } from './data/datablocks.ts';
import { effectsParams } from './data/effects-params.ts';
import { createEffectStarts } from './effect-starts.ts';
import {
  type CannonTriggerDeps,
  createCannonTriggers,
  createMatchEffects,
  createMatchLightning,
  EFFECT_WEAPON,
  type EffectTriggerQueue,
  type TriggerView
} from './effect-triggers.ts';

const PROJECTILE = PROJECTILES.SingleCannonProjectile.data;
const PLAYER_SPLASH = SPLASHES.PlayerSplash.data;

type Call = readonly [string, ...unknown[]];

/** A cannon-trigger harness: the kit objects are recorders. Water is everything below z = 0. */
const triggerHarness = (extra: Partial<CannonTriggerDeps> = {}) => {
  const calls: Call[] = [];
  const cells = new Float64Array(64);
  const view: TriggerView = { anyInWater: false, control: undefined };
  let slot = 0;
  /** The stand-in `layer`: it records what the code under test calls. */
  const layer = (name: string) => ({
    rule: {
      /** The stand-in `emit`: it records what the code under test calls. */
      emit: (...args: unknown[]) => calls.push(['emit', name, ...args]),
      handle: name === PROJECTILE.particleEmitter ? 11 : 22,
      /** The stand-in `wind`: it records what the code under test calls. */
      wind: (...args: unknown[]) => calls.push(['wind', name, ...args])
    }
  });
  const layers = new Map<string, ReturnType<typeof layer>>(
    [PROJECTILE.particleEmitter, PROJECTILE.particleWaterEmitter].map(
      (name) => [name, layer(name)] as const
    )
  );
  const deps = {
    /** The stand-in `begin`: it records what the code under test calls. */
    begin: (name: string) => {
      slot += 1;
      calls.push(['begin', name, slot]);

      return slot;
    },
    director: {
      /** The stand-in `spawn`: it records what the code under test calls. */
      spawn: (...args: unknown[]) =>
        calls.push([
          'spawn',
          args[0],
          [...(args[1] as number[])],
          [...(args[2] as number[])],
          args[3]
        ])
    },
    dryTrailHandle: 11,
    layerList: [...layers.values()],
    /** The stand-in `layerOf`: it records what the code under test calls. */
    layerOf: (name: string) => layers.get(name),
    splashes: {
      /** The stand-in `spawn`: it records what the code under test calls. */
      spawn: (point: number[]) => calls.push(['splash', [...point]])
    },
    trail: {
      /** The stand-in `cells`: it records what the code under test calls. */
      cells: () => cells,
      /** The stand-in `emit`: it records what the code under test calls. */
      emit: () =>
        calls.push([
          'trail',
          cells[TRAIL.mode],
          cells[TRAIL.drySlot],
          cells[TRAIL.wetSlot],
          cells[TRAIL.ms]
        ])
    },
    view,
    water: {
      /** The stand-in `containsAt`: it records what the code under test calls. */
      containsAt: (p: ArrayLike<number>) => (p[2] ?? 0) < 0,
      /** The stand-in `surfaceCrossing`: it records what the code under test calls. */
      surfaceCrossing: (
        from: ArrayLike<number>,
        to: ArrayLike<number>,
        out: number[]
      ) => {
        out[0] = (from[0] ?? 0) / 2 + (to[0] ?? 0) / 2;
        out[1] = 0;
        out[2] = 0;

        return true;
      }
    },
    wetTrailHandle: 22
  };

  return {
    calls,
    cells,
    triggers: createCannonTriggers({
      ...deps,
      ...extra
    } as unknown as CannonTriggerDeps),
    view
  };
};

/** One projectile entity. */
const shot = (
  id: number,
  prev: number[],
  curr: number[],
  defId = EFFECT_WEAPON
) => ({
  curr: { position: curr },
  defId,
  id,
  kind: 'projectile',
  prev: { position: prev }
});

/** A bot entity. */
const botEntity = (id: number, position: number[], defId = 'Bot01Shape') => ({
  curr: { position },
  defId,
  id,
  kind: 'bot',
  prev: { position }
});

/** A snapshot of the cannon triggers' reads. */
const tickSnapshot = (
  entities: unknown[],
  follow = -1,
  wind = [0, 0, 0],
  speed = 0
) =>
  ({
    alpha: 0,
    camera: { follow },
    entities,
    hud: { windDirection: wind, windSpeed: speed }
  }) as never;

/** The stand-in `ofKind`: it records what the code under test calls. */
const ofKind = (calls: Call[], kind: string) =>
  calls.filter((call) => call[0] === kind);

describe('the cannon triggers start an event once, on the tick it arrives', () => {
  test('an explosion of SingleCannon spawns the dry explosion once, and a tick without it spawns nothing', () => {
    const { calls, triggers } = triggerHarness();
    const event = {
      event: {
        kind: 'explosion',
        normal: [0, 0, 1],
        position: [1, 2, 3],
        weaponId: EFFECT_WEAPON
      }
    };

    triggers.onTick(tickSnapshot([]), [event] as never);
    expect(ofKind(calls, 'spawn')).toEqual([
      ['spawn', PROJECTILE.explosion, [1, 2, 3], [0, 0, 1], 1]
    ]);
    triggers.onTick(tickSnapshot([]), []);
    triggers.onTick(tickSnapshot([]), []);
    expect(ofKind(calls, 'spawn')).toHaveLength(1);
  });

  test('an explosion in water spawns the underwater datablock', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([]), [
      {
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [1, 2, -3],
          weaponId: EFFECT_WEAPON
        }
      }
    ] as never);
    expect(ofKind(calls, 'spawn')[0]?.[1]).toBe(PROJECTILE.underwaterExplosion);
  });

  test('launch and impact use the resolved image projectile and the child flak datablock', () => {
    const { calls, triggers } = triggerHarness();
    triggers.onTick(
      tickSnapshot([shot(8, [0, 0, 1], [0, 0, 1], 'AssaultPistol')]),
      []
    );
    expect(ofKind(calls, 'begin').map((call) => call[1])).toEqual([
      'WeaponBoltEmitter2Fast',
      'WeaponBoltBubbleEmitter1'
    ]);
    triggers.onTick(tickSnapshot([]), [
      {
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [1, 2, -3],
          weaponId: 'AssaultPistol'
        }
      },
      {
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [1, 2, 3],
          weaponId: 'SubFlakCannonSubProjectile'
        }
      }
    ]);
    // assaultpistol.cs:57-58 deliberately points both media at the dry explosion.
    expect(ofKind(calls, 'spawn').map((call) => call[1])).toEqual([
      'AssaultPistolExplosion',
      'SubFlakCannonSubExplosion'
    ]);
  });

  test('two independent teleport effects start at their original transforms', () => {
    const { calls, triggers } = triggerHarness();
    triggers.onTick(tickSnapshot([]), [
      { event: { kind: 'teleportEffect', position: [1, 2, 3] } },
      { event: { kind: 'teleportEffect', position: [4, 5, 6] } }
    ]);
    expect(ofKind(calls, 'spawn')).toEqual([
      ['spawn', 'RespawnTeleportExplosion', [1, 2, 3], [0, 0, 1], 1],
      ['spawn', 'RespawnTeleportExplosion', [4, 5, 6], [0, 0, 1], 1]
    ]);
  });

  test('an explosion of another weapon starts nothing', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([]), [
      {
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [1, 2, 3],
          weaponId: 'Other'
        }
      }
    ] as never);
    expect(ofKind(calls, 'spawn')).toHaveLength(0);
  });

  test('a destroyed bot blows up by its defId at the event point, once; an unknown defId starts nothing', () => {
    const { calls, triggers } = triggerHarness();
    /** The stand-in `destroyed`: it records what the code under test calls. */
    const destroyed = (botId: number) => ({
      event: { botId, kind: 'destroyed', position: [4, 5, 6] }
    });

    triggers.onTick(tickSnapshot([botEntity(7, [4, 5, 6])]), [
      destroyed(7)
    ] as never);
    expect(ofKind(calls, 'spawn')).toEqual([
      ['spawn', BOT_BLOW_UPS.Bot01Shape?.explosion, [4, 5, 6], [0, 0, 1], 1]
    ]);
    triggers.onTick(tickSnapshot([botEntity(7, [4, 5, 6])]), []);
    expect(ofKind(calls, 'spawn')).toHaveLength(1);
    triggers.onTick(tickSnapshot([botEntity(8, [4, 5, 6], 'Nobody')]), [
      destroyed(8)
    ] as never);
    expect(ofKind(calls, 'spawn')).toHaveLength(1);
  });

  test('a booby trap that exploded blows up with the item datablock', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([]), [
      { event: { itemId: 9, kind: 'boobyTrapExploded', position: [1, 1, 1] } }
    ] as never);
    expect(ofKind(calls, 'spawn')).toEqual([
      ['spawn', ITEM_BLOW_UPS.BoobyTrap?.explosion, [1, 1, 1], [0, 0, 1], 1]
    ]);
  });
});

describe('the cannon triggers read the snapshot', () => {
  test('the followed bot is the control object, any other entity is none, and a shot in water lights the water colour', () => {
    const { triggers, view } = triggerHarness();

    triggers.onTick(tickSnapshot([botEntity(3, [1, 2, 3])], 3), []);
    expect(view.control).toEqual([1, 2, 3]);
    triggers.onTick(tickSnapshot([shot(3, [0, 0, 1], [0, 0, 2])], 3), []);
    expect(view.control).toBeUndefined();
    triggers.onTick(tickSnapshot([shot(4, [0, 0, -2], [0, 0, -3])]), []);
    expect(view.anyInWater).toBe(true);
    triggers.onTick(tickSnapshot([]), []);
    expect(view.anyInWater).toBe(false);
  });

  test('the control object is forgotten when the followed id leaves the snapshot', () => {
    const { triggers, view } = triggerHarness();

    triggers.onTick(tickSnapshot([botEntity(3, [1, 2, 3])], 3), []);
    expect(view.control).toEqual([1, 2, 3]);
    triggers.onTick(tickSnapshot([botEntity(4, [5, 5, 5])], 3), []);
    expect(view.control).toBeUndefined();
  });

  test('a dry projectile after one in water leaves the water colour on, the other way round too', () => {
    const wetFirst = triggerHarness();

    wetFirst.triggers.onTick(
      tickSnapshot([
        shot(1, [0, 0, -2], [0, 0, -3]),
        shot(2, [0, 0, 5], [0, 0, 6])
      ]),
      []
    );
    expect(wetFirst.view.anyInWater).toBe(true);

    const dryFirst = triggerHarness();

    dryFirst.triggers.onTick(
      tickSnapshot([
        shot(1, [0, 0, 5], [0, 0, 6]),
        shot(2, [0, 0, -2], [0, 0, -3])
      ]),
      []
    );
    expect(dryFirst.view.anyInWater).toBe(true);
  });

  test('each trail segment carries the tick time, and each emitter starts in its own slot', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([shot(1, [10, 0, 5], [10, 0, 5])]), []);
    triggers.onTick(tickSnapshot([shot(1, [10, 0, 5], [12, 0, 5])]), []);
    triggers.onTick(tickSnapshot([shot(1, [12, 0, 5], [14, 0, 5])]), []);
    expect(ofKind(calls, 'trail').map((call) => call[4])).toEqual([32, 32]);

    /** The slot `begin` gave an emitter. */
    const slotOf = (name: string) =>
      ofKind(calls, 'begin').find((call) => call[1] === name)?.[2];
    const [dry, wet] = ofKind(calls, 'emit');

    expect(dry?.[2]).toBe(slotOf(PROJECTILE.particleEmitter));
    expect(wet?.[2]).toBe(slotOf(PROJECTILE.particleWaterEmitter));
    expect(dry?.[2]).not.toBe(wet?.[2]);
    // The trail block names the same slots (dry, wet).
    expect(ofKind(calls, 'trail')[0]?.slice(2, 4)).toEqual([
      dry?.[2],
      wet?.[2]
    ]);
  });

  test('the first moving segment begins at the snapshot muzzle and emits exactly once', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([shot(1, [10, 0, 5], [10, 0, 5])]), []);
    expect(ofKind(calls, 'trail')).toHaveLength(0);
    expect(ofKind(calls, 'emit')).toHaveLength(0);
    triggers.onTick(tickSnapshot([shot(1, [10, 0, 5], [12, 0, 5])]), []);
    expect(ofKind(calls, 'emit').map((call) => call[1])).toEqual([
      PROJECTILE.particleEmitter,
      PROJECTILE.particleWaterEmitter
    ]);
    expect(ofKind(calls, 'emit')[0]?.[3]).toEqual([10, 0, 5]);
    expect(ofKind(calls, 'emit')[0]?.[6]).toBe(0);
    expect(ofKind(calls, 'trail').map((call) => call[1])).toEqual([
      TRAIL_MODE.dry
    ]);
    triggers.onTick(tickSnapshot([shot(1, [12, 0, 5], [14, 0, 5])]), []);
    expect(ofKind(calls, 'trail')).toHaveLength(2);
    expect(ofKind(calls, 'emit')).toHaveLength(2);
  });

  test('the trail mode follows the water: wet in water, a splash and the entering part on a crossing', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([shot(1, [0, 0, -5], [0, 0, -6])]), []);
    triggers.onTick(tickSnapshot([shot(1, [0, 0, -6], [0, 0, -7])]), []);
    expect(
      ofKind(calls, 'trail').every((call) => call[1] === TRAIL_MODE.wet)
    ).toBe(true);

    const crossed = triggerHarness();

    crossed.triggers.onTick(tickSnapshot([shot(2, [0, 0, 5], [0, 0, 5])]), []);
    crossed.triggers.onTick(tickSnapshot([shot(2, [0, 0, 5], [0, 0, 6])]), []);
    crossed.triggers.onTick(tickSnapshot([shot(2, [0, 0, 6], [0, 0, -1])]), []);
    expect(ofKind(crossed.calls, 'splash')).toHaveLength(1);
    expect(ofKind(crossed.calls, 'trail').at(-1)?.[1]).toBe(
      TRAIL_MODE.entering
    );
  });

  test('a projectile keeps its slots while it flies and gets new ones when it comes back after leaving the snapshot', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([shot(1, [0, 0, 1], [1, 0, 1])]), []);
    triggers.onTick(tickSnapshot([shot(1, [1, 0, 1], [2, 0, 1])]), []);
    expect(ofKind(calls, 'begin')).toHaveLength(2);
    triggers.onTick(tickSnapshot([]), []);
    triggers.onTick(tickSnapshot([shot(1, [0, 0, 1], [1, 0, 1])]), []);
    expect(ofKind(calls, 'begin')).toHaveLength(4);
    // the old record is gone for good: it does not delete the new one's slots on a later tick
    triggers.onTick(tickSnapshot([shot(1, [1, 0, 1], [2, 0, 1])]), []);
    triggers.onTick(tickSnapshot([shot(1, [2, 0, 1], [3, 0, 1])]), []);
    expect(ofKind(calls, 'begin')).toHaveLength(4);
  });

  test('the wind goes to every layer when it changes and not again while it stays', () => {
    const { calls, triggers } = triggerHarness();

    triggers.onTick(tickSnapshot([], -1, [1, 0, 0], 3), []);
    expect(ofKind(calls, 'wind').map((call) => call.slice(2))).toEqual([
      [3, 0, 0],
      [3, 0, 0]
    ]);
    triggers.onTick(tickSnapshot([], -1, [1, 0, 0], 3), []);
    expect(ofKind(calls, 'wind')).toHaveLength(2);
    triggers.onTick(tickSnapshot([], -1, [0, 1, 0], 2), []);
    expect(ofKind(calls, 'wind')).toHaveLength(4);
    // each component alone is a change: x, y and z
    triggers.onTick(tickSnapshot([], -1, [0, 1, 0], 3), []);
    expect(ofKind(calls, 'wind')).toHaveLength(6);
    triggers.onTick(tickSnapshot([], -1, [1, 1, 0], 3), []);
    expect(ofKind(calls, 'wind')).toHaveLength(8);
    triggers.onTick(tickSnapshot([], -1, [1, 1, 1], 3), []);
    expect(ofKind(calls, 'wind')).toHaveLength(10);
  });

  test('with the trail lever off nothing is emitted but the water state is still tracked', () => {
    const { calls, triggers, view } = triggerHarness();
    const was = effectsParams.trail;

    effectsParams.trail = false;
    try {
      triggers.onTick(tickSnapshot([shot(5, [0, 0, -1], [0, 0, -2])]), []);
      triggers.onTick(tickSnapshot([shot(5, [0, 0, -2], [0, 0, -3])]), []);
    } finally {
      effectsParams.trail = was;
    }
    expect(ofKind(calls, 'trail')).toHaveLength(0);
    expect(view.anyInWater).toBe(true);
  });

  test('reset forgets the flight and the control object', () => {
    const { calls, triggers, view } = triggerHarness();

    triggers.onTick(
      tickSnapshot([shot(1, [0, 0, 1], [1, 0, 1]), botEntity(3, [1, 2, 3])], 3),
      []
    );
    expect(view.control).toEqual([1, 2, 3]);
    triggers.reset();
    expect(view.control).toBeUndefined();
    triggers.onTick(tickSnapshot([shot(1, [1, 0, 1], [2, 0, 1])]), []);
    expect(ofKind(calls, 'begin')).toHaveLength(4);
  });
});

/** A fake bridge: the strike clock fires one strike per 100 ticks and every thunder is after 2 s. */
const bridgeOf = () => ({
  /** The stand-in `deathAge`: it records what the code under test calls. */
  deathAge: () => 1.6,
  /** The stand-in `dispose`: it records what the code under test calls. */
  dispose: () => undefined,
  /** The stand-in `emit`: it records what the code under test calls. */
  emit: () => 0,
  /** The stand-in `records`: it records what the code under test calls. */
  records: () => new Float32Array(1700 * 20),
  ruleBuffer: { length: 80, pointer: 0 },
  /** The stand-in `setRule`: it records what the code under test calls. */
  setRule: () => undefined,
  /** The stand-in `strike`: it records what the code under test calls. */
  strike: (_seed: unknown, _index: number, out: Float32Array) => {
    out.set([0, 0, 10, 20, 0, 0, 0, 0]);

    return 0;
  },
  /** The stand-in `strikesByTick`: it records what the code under test calls. */
  strikesByTick: (_perMinute: number, ticks: number) => Math.floor(ticks / 100),
  /** The stand-in `thunder`: it records what the code under test calls. */
  thunder: (
    _seed: unknown,
    _index: number,
    _camera: unknown,
    _strike: unknown,
    _sounds: number,
    out: Float32Array
  ) => {
    out.set([1, 2, 0]);

    return 0;
  }
});

/** The lightning wiring over fakes. */
const lightningHarness = (
  options: {
    rays?: (from: number[], to: number[]) => number;
    rules?: (typeof STOCK_LIGHTNING)[];
    waters?: boolean;
  } = {}
) => {
  const added: unknown[] = [];
  const bridges: number[] = [];
  const messages: string[] = [];
  const lightning = createMatchLightning({
    /** The stand-in `createBridge`: it records what the code under test calls. */
    createBridge: (capacity) => {
      bridges.push(capacity);

      return bridgeOf();
    },
    /** The stand-in `onThunder`: it records what the code under test calls. */
    onThunder: () => undefined,
    /** The stand-in `onUnavailable`: it records what the code under test calls. */
    onUnavailable: (message) => messages.push(message),
    /** The stand-in `rayT`: it records what the code under test calls. */
    rayT: (from, to) => options.rays?.(from, to) ?? -1,
    rules: options.rules ?? [STOCK_LIGHTNING],
    scene: {
      /** The stand-in `add`: it records what the code under test calls. */
      add: (object) => void added.push(object)
    },
    seed: [1, 2],
    /** The stand-in `session`: it records what the code under test calls. */
    session: () => undefined,
    terrainCast: {
      /** The stand-in `t`: it records what the code under test calls. */
      t: (from, to) => (from[2] > -10_000 && to[2] === -10_000 ? 0.5 : -1)
    },
    waters: options.waters === true ? [WORLD_1_WATER] : []
  });

  return { added, bridges, lightning, messages };
};

const strikeTop = STOCK_LIGHTNING.scale[2] * 0.5 + STOCK_LIGHTNING.position[2];
const strikeBottom =
  STOCK_LIGHTNING.position[2] - STOCK_LIGHTNING.scale[2] * 0.5;

describe('the lightning bridge and the ground ray', () => {
  test('a map without a Lightning builds none; each rule builds one pool of 1700 records and adds its mesh to the scene', () => {
    const none = lightningHarness({ rules: [] });

    expect(none.bridges).toEqual([]);
    expect(none.added).toHaveLength(0);
    expect(none.lightning.describe()).toEqual([]);

    const two = lightningHarness({ rules: [STOCK_LIGHTNING, STOCK_LIGHTNING] });

    expect(two.bridges).toEqual([1700, 1700]);
    expect(two.added).toHaveLength(2);
    expect(two.lightning.describe()).toHaveLength(2);
  });

  test('a strike ends where the ray first meets a static or the terrain: top + (bottom - top) * fraction', () => {
    const { lightning } = lightningHarness({
      /** The stand-in `rays`: it records what the code under test calls. */
      rays: () => 0.25
    });

    lightning.strikeAt(3, 4, 0);
    expect(lightning.describe()[0]?.active[0]?.end[2]).toBeCloseTo(
      strikeTop + (strikeBottom - strikeTop) * 0.25,
      3
    );
  });

  test('the ray runs straight down from the top of the strike box to its bottom at the strike point', () => {
    const seen: number[][] = [];
    const { lightning } = lightningHarness({
      /** The stand-in `rays`: it records what the code under test calls. */
      rays: (from, to) => {
        seen.push([...from, ...to]);

        return 0.5;
      }
    });

    lightning.strikeAt(3, 4, 0);
    expect(seen[0]).toEqual([3, 4, strikeTop, 3, 4, strikeBottom]);
  });

  test('with no static in the way the terrain below the box gives the height, and no terrain gives 0', () => {
    const { lightning } = lightningHarness();

    lightning.strikeAt(3, 4, 0);
    expect(lightning.describe()[0]?.active[0]?.end[2]).toBeCloseTo(
      strikeTop + (-10_000 - strikeTop) * 0.5,
      3
    );

    const open = createMatchLightning({
      /** The stand-in `createBridge`: it records what the code under test calls. */
      createBridge: () => bridgeOf(),
      /** The stand-in `onThunder`: it records what the code under test calls. */
      onThunder: () => undefined,
      /** The stand-in `onUnavailable`: it records what the code under test calls. */
      onUnavailable: () => undefined,
      /** The stand-in `rayT`: it records what the code under test calls. */
      rayT: () => -1,
      rules: [STOCK_LIGHTNING],
      scene: {
        /** The stand-in `add`: it records what the code under test calls. */
        add: () => undefined
      },
      seed: [1, 2],
      /** The stand-in `session`: it records what the code under test calls. */
      session: () => undefined,
      terrainCast: {
        /** The stand-in `t`: it records what the code under test calls. */
        t: () => -1
      },
      waters: []
    });

    open.strikeAt(3, 4, 0);
    expect(open.describe()[0]?.active[0]?.end[2]).toBe(0);
  });

  test("the water's surface ends a bolt that meets it above the ground", () => {
    const water = createWaterVolume(WORLD_1_WATER);
    const [px, py] = WORLD_1_WATER.position;
    const crossing: [number, number, number] = [0, 0, 0];

    expect(
      water.surfaceCrossing(
        [px, py, strikeTop],
        [px, py, strikeBottom],
        crossing
      )
    ).toBe(true);

    const surface = crossing[2];
    const wet = lightningHarness({
      /** The stand-in `rays`: it records what the code under test calls. */
      rays: () => -1,
      waters: true
    });

    wet.lightning.strikeAt(px, py, 0);
    expect(wet.lightning.describe()[0]?.active[0]?.end[2]).toBeCloseTo(
      surface,
      3
    );

    // ground above the surface wins: the ray hits at fraction 0 (z = top)
    const dry = lightningHarness({
      /** The stand-in `rays`: it records what the code under test calls. */
      rays: () => 0,
      waters: true
    });

    dry.lightning.strikeAt(px, py, 0);
    expect(dry.lightning.describe()[0]?.active[0]?.end[2]).toBeCloseTo(
      strikeTop,
      3
    );
  });

  test("a tick reaches the strike clock once: the bot target of strike n is asked on the tick that fires it, with the bridge's rule buffer and the seed, and not again", () => {
    const asked: unknown[][] = [];
    const lightning = createMatchLightning({
      /** The stand-in `createBridge`: it records what the code under test calls. */
      createBridge: () => bridgeOf(),
      /** The stand-in `onThunder`: it records what the code under test calls. */
      onThunder: () => undefined,
      /** The stand-in `onUnavailable`: it records what the code under test calls. */
      onUnavailable: () => undefined,
      /** The stand-in `rayT`: it records what the code under test calls. */
      rayT: () => -1,
      rules: [{ ...STOCK_LIGHTNING, strikesPerMinute: 5 }],
      scene: {
        /** The stand-in `add`: it records what the code under test calls. */
        add: () => undefined
      },
      seed: [1, 2],
      /** The stand-in `session`: it records what the code under test calls. */
      session: () => ({
        /** The stand-in `lightningTarget`: it records what the code under test calls. */
        lightningTarget: (...args: unknown[]) => {
          asked.push(args.slice(0, 3));

          return false;
        }
      }),
      terrainCast: {
        /** The stand-in `t`: it records what the code under test calls. */
        t: () => -1
      },
      waters: []
    } as never);

    lightning.onTick(99);
    expect(asked).toHaveLength(0);
    lightning.onTick(100);
    expect(asked).toEqual([[{ length: 80, pointer: 0 }, [1, 2], 0]]);
    lightning.onTick(100);
    lightning.onTick(101);
    expect(asked).toHaveLength(1);
    lightning.onTick(200);
    expect(asked.map((call) => call[2])).toEqual([0, 1]);
  });

  test('a frame draws every pool at the strike age: a strike older than its death age is gone, and the tick starts the due strikes', () => {
    const { lightning } = lightningHarness({
      rules: [
        { ...STOCK_LIGHTNING, strikesPerMinute: 5 },
        { ...STOCK_LIGHTNING, strikesPerMinute: 0 }
      ]
    });
    const camera = new PerspectiveCamera();

    lightning.strikeAt(1, 2, 0);
    expect(lightning.describe()[0]?.active).toHaveLength(1);
    lightning.update(0, 200, camera);
    // The bridge's due strikes at tick 200 are two (`strikesByTick`); the first pool began them.
    expect(lightning.describe()[0]?.spawned).toBe(2);
    lightning.update(5, 200, camera);
    expect(lightning.describe()[0]?.active).toHaveLength(0);
    expect(lightning.describe()[1]?.active).toHaveLength(0);
  });

  // spec: docs/specs/game/scenes/match.md#the-scene
  test('T-400: updateFrom draws every pool at the clock.seconds like update at those seconds', () => {
    const rules = [
      { ...STOCK_LIGHTNING, strikesPerMinute: 5 },
      { ...STOCK_LIGHTNING, strikesPerMinute: 0 }
    ];
    const direct = lightningHarness({ rules });
    const fromClock = lightningHarness({ rules });
    const camera = new PerspectiveCamera();

    for (const lightning of [direct.lightning, fromClock.lightning]) {
      lightning.strikeAt(1, 2, 0);
    }
    direct.lightning.update(0.75, 200, camera);
    fromClock.lightning.updateFrom({ seconds: 0.75 }, 200, camera);
    expect(fromClock.lightning.describe()).toEqual(direct.lightning.describe());
    expect(fromClock.lightning.describe()[0]?.spawned).toBe(2);
    fromClock.lightning.updateFrom({ seconds: 5 }, 200, camera);
    expect(fromClock.lightning.describe()[0]?.active).toHaveLength(0);
  });

  test('a bridge that cannot be made reports its message and builds no strike', () => {
    const messages: string[] = [];
    const lightning = createMatchLightning({
      /** The stand-in `createBridge`: it records what the code under test calls. */
      createBridge: () => new Error('no buffers'),
      /** The stand-in `onThunder`: it records what the code under test calls. */
      onThunder: () => undefined,
      /** The stand-in `onUnavailable`: it records what the code under test calls. */
      onUnavailable: (message) => messages.push(message),
      /** The stand-in `rayT`: it records what the code under test calls. */
      rayT: () => -1,
      rules: [STOCK_LIGHTNING],
      scene: {
        /** The stand-in `add`: it records what the code under test calls. */
        add: () => undefined
      },
      seed: [1, 2],
      /** The stand-in `session`: it records what the code under test calls. */
      session: () => undefined,
      terrainCast: {
        /** The stand-in `t`: it records what the code under test calls. */
        t: () => -1
      },
      waters: []
    });

    expect(messages).toEqual(['no buffers']);
    expect(lightning.describe()).toEqual([]);
  });

  test('the dev strike on a map without a Lightning builds the stock one with no schedule of its own', () => {
    const { bridges, lightning } = lightningHarness({ rules: [] });

    lightning.strikeAt(1, 2, 0, { strikeWidth: 3 });
    expect(bridges).toEqual([1700]);
    expect(lightning.describe()[0]?.strikesPerMinute).toBe(0);
    lightning.strikeAt(1, 2, 0);
    expect(bridges).toEqual([1700]);
  });
});

describe('the effects as the body drives them', () => {
  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test('an effect trigger written after the effects dispose is dropped, never started', () => {
    const { effects, log } = driven();
    const [first, second] = stepTicks;

    effects.onTick({
      events: [],
      snapshot: { ...(first as object), tick: 7 } as never
    });
    effects.onTick({
      events: [],
      snapshot: { ...(second as object), tick: 8 } as never
    });
    effects.dispose();
    effects.advance(16);
    expect(log).not.toContain('footprints.print');
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test('a two-tick frame through the effect queue starts the same effects in the same order as the direct path', () => {
    const events = [
      {
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [1, 2, 3],
          weaponId: EFFECT_WEAPON
        }
      }
    ];
    // Tick 1: a shot crosses the water surface and an explosion arrives; tick 2: the shot emits its trail again.
    const ticks = [
      {
        events,
        snapshot: tickSnapshot([shot(1, [0, 0, 5], [4, 0, -5])])
      },
      {
        events: [],
        snapshot: tickSnapshot([shot(1, [4, 0, -5], [8, 0, -6])])
      }
    ];
    const direct = triggerHarness();

    for (const tick of ticks)
      direct.triggers.onTick(tick.snapshot, tick.events as never);

    // The queued path runs the real starts (`effect-starts.ts`) over recorders that share the direct harness's call shape,
    // so one comparison covers value and order.
    let record: Call[] = [];
    let begun = 0;
    const starts = createEffectStarts({
      /** Records an emitter begin the way the direct harness does. */
      begin: (name) => {
        begun += 1;
        record.push(['begin', name, begun]);

        return begun;
      },
      director: {
        /** Records a spawn the way the direct harness does. */
        spawn: (name, position, normal, scale) =>
          record.push(['spawn', name, [...position], [...normal], scale])
      },
      emitterNames: [
        PROJECTILE.particleEmitter,
        PROJECTILE.particleWaterEmitter
      ],
      explosionNames: [PROJECTILE.explosion, PROJECTILE.underwaterExplosion],
      playerSplash: PLAYER_SPLASH,
      splashes: {
        /** Records a splash the way the direct harness does. */
        spawn: (point) => record.push(['splash', [...point]])
      }
    });
    const queued = triggerHarness({
      begin: starts.queueBegin,
      queueExplosion: starts.queueExplosion,
      queueSplash: starts.queueSplash
    });
    record = queued.calls;
    const part = {
      /** Advances the fake. */
      advance: () => undefined,
      /** Ages nothing, from the clock. */
      advanceFrom: () => undefined,
      /** Releases the fake. */
      dispose: () => undefined,
      /** Resets the fake. */
      reset: () => undefined
    };
    const effects = createMatchEffects({
      cannon: {
        /** Nothing ages here. */
        /** Ages nothing, from the clock. */
        advanceFrom: () => undefined,
        /** Takes the scene's queue. */
        bindTriggerQueue: starts.bind,
        /** Releases the fake. */
        dispose: () => undefined,
        onTick: queued.triggers.onTick,
        /** Resets the fake. */
        reset: () => undefined,
        startTrigger: starts.startTrigger
      },
      decals: part,
      footprints: {
        /** A stand-in the test records through. */
        print: () => undefined
      },
      lightning: {
        /** A stand-in the test records through. */
        dispose: () => undefined,
        /** A stand-in the test records through. */
        onTick: () => undefined
      }
    });

    for (const tick of ticks)
      effects.onTick({ events: tick.events as never, snapshot: tick.snapshot });
    effects.advance(32);

    /** A stand-in the test records through. */
    const order = (calls: Call[]) =>
      calls.filter(
        (call) =>
          call[0] === 'begin' ||
          call[0] === 'spawn' ||
          call[0] === 'splash' ||
          call[0] === 'trail'
      );

    expect(order(direct.calls).length).toBeGreaterThan(3);
    expect(order(queued.calls)).toEqual(order(direct.calls));
  });

  test('an effect from the first of two ticks has the direct path age and order', () => {
    const actual: string[] = [];
    let age = -1;
    let queue: EffectTriggerQueue | undefined;
    const cannon = {
      /** Ages the started effect. */
      advanceFrom: (clock: { readonly deltaMs: number }) => {
        if (age >= 0) age += clock.deltaMs;
      },
      /** Receives the scene queue. */
      bindTriggerQueue: (value: EffectTriggerQueue) => {
        queue = value;
      },
      /** Releases the fake. */
      dispose: () => undefined,
      /** Records a trigger on the first tick and work on the second. */
      onTick: (snapshot: { tick: number }) => {
        if (snapshot.tick === 1) queue?.push(2, 0, 1, 2, 3, 0, 0, 1);
        else actual.push('second tick');
      },
      /** Resets the fake. */
      reset: () => undefined,
      /** Starts the queued effect. */
      startTrigger: () => {
        age = 0;
        actual.push('start');
      }
    };
    const part = {
      /** Advances the fake. */
      advance: () => undefined,
      /** Ages nothing, from the clock. */
      advanceFrom: () => undefined,
      /** Releases the fake. */
      dispose: () => undefined,
      /** Resets the fake. */
      reset: () => undefined
    };
    const effects = createMatchEffects({
      cannon: cannon,
      decals: part,
      footprints: {
        /** Records no footprint. */
        print: () => undefined
      },
      lightning: {
        /** Releases the fake. */
        dispose: () => undefined,
        /** Advances the fake. */
        onTick: () => undefined
      }
    });
    const snap = snapshot(0, [0, 0, 0], 0);
    effects.onTick({ events: [], snapshot: { ...snap, tick: 1 } });
    expect(actual).toEqual(['start']);
    effects.onTick({ events: [], snapshot: { ...snap, tick: 2 } });
    effects.advance(32);
    const direct = { age: 0, order: ['start', 'second tick'] };
    direct.age += 32;
    expect({ age, order: actual }).toEqual(direct);
  });
  /** A footprint-stepping bot snapshot: the first tick at 0, the second past the right foot's trigger. */
  const stepTicks = [snapshot(0, [0, 0, 0], 0), snapshot(0.05, [0, 0, 0], 0)];

  /** The stand-in `driven`: it records what the code under test calls. */
  const driven = (options: { cannon?: boolean; emitters?: boolean } = {}) => {
    const log: string[] = [];
    const args: unknown[][] = [];
    /** The stand-in `part`: it records what the code under test calls. */
    const part = (name: string) => ({
      /** The stand-in `advance`: it records what the code under test calls. */
      advance: (deltaMs: number, ...rest: unknown[]) => {
        args.push([name + '.advance', deltaMs, ...rest]);

        return log.push(name + '.advance ' + String(deltaMs));
      },
      /** The stand-in `advanceFrom`: it records what `advance` records, from the clock. */
      advanceFrom: (
        clock: { readonly deltaMs: number },
        ...rest: unknown[]
      ) => {
        args.push([name + '.advance', clock.deltaMs, ...rest]);

        return log.push(name + '.advance ' + String(clock.deltaMs));
      },
      /** The stand-in `dispose`: it records what the code under test calls. */
      dispose: () => log.push(name + '.dispose'),
      /** The stand-in `onTick`: it records what the code under test calls. */
      onTick: (...given: unknown[]) => {
        args.push([name + '.onTick', ...given]);

        return log.push(name + '.onTick');
      },
      /** The stand-in `reset`: it records what the code under test calls. */
      reset: () => log.push(name + '.reset')
    });
    const effects = createMatchEffects({
      cannon: options.cannon === false ? undefined : part('cannon'),
      decals: part('decals'),
      footprints: {
        /** The stand-in `print`: it records what the code under test calls. */
        print: () => log.push('footprints.print')
      },
      lightning: {
        /** The stand-in `dispose`: it records what the code under test calls. */
        dispose: () => log.push('lightning.dispose'),
        /** The stand-in `onTick`: it records what the code under test calls. */
        onTick: (tick) => log.push(['lightning.onTick', String(tick)].join(' '))
      }
    });

    if (options.emitters !== false) {
      effects.attachWorldEmitters(part('emitters'));
    }

    return { args, effects, log };
  };

  test('a tick queues footprints after lightning and cannon, then advances them on the frame', () => {
    const { effects, log } = driven();
    const [first, second] = stepTicks;

    effects.onTick({
      events: [],
      snapshot: { ...(first as object), tick: 7 } as never
    });
    log.length = 0;
    effects.onTick({
      events: [],
      snapshot: { ...(second as object), tick: 8 } as never
    });
    expect(log).toEqual(['lightning.onTick 8', 'cannon.onTick']);
    effects.advance(16);
    expect(log).toEqual([
      'lightning.onTick 8',
      'cannon.onTick',
      'footprints.print',
      'cannon.advance 16',
      'emitters.advance 16',
      'decals.advance 16'
    ]);
  });

  test('a tick hands the cannon the snapshot and the events it was given', () => {
    const { args, effects } = driven();
    const events = [{ event: { kind: 'explosion' } }] as never;
    const snap = { ...(stepTicks[0] as object), tick: 3 } as never;

    effects.onTick({ events, snapshot: snap });
    expect(args).toHaveLength(1);
    expect(args[0]?.[1]).toBe(snap);
    expect(args[0]?.[2]).toBe(events);
  });

  test('time advances the cannon with the latest snapshot', () => {
    const { args, effects } = driven();
    const snap = { tick: 9 } as never;

    effects.advance(16, snap);
    expect(args.find((entry) => entry[0] === 'cannon.advance')).toEqual([
      'cannon.advance',
      16,
      snap
    ]);
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test('T-400: advanceFrom reads the frame time from the clock and advances the same parts in the same order as advance', () => {
    const fromArgument = driven();
    const fromClock = driven();
    const snap = { tick: 9 } as never;

    fromArgument.effects.advance(16.5, snap);
    fromClock.effects.advanceFrom({ deltaMs: 16.5 }, snap);
    expect(fromClock.log).toEqual(fromArgument.log);
    expect(fromClock.args).toEqual(fromArgument.args);
    expect(fromClock.log).toContain('cannon.advance 16.5');
    expect(fromClock.log).toContain('decals.advance 16.5');
  });

  test('time advances the cannon, the world emitters, then the decals, with the frame time', () => {
    const { effects, log } = driven();

    effects.advance(16);
    expect(log).toEqual([
      'cannon.advance 16',
      'emitters.advance 16',
      'decals.advance 16'
    ]);
  });

  test('a restart resets the cannon, the emitters, the decals, then the footprints (the first tick after it steps from the start)', () => {
    const { effects, log } = driven();
    const [, second] = stepTicks;

    effects.onTick({
      events: [],
      snapshot: { ...(second as object), tick: 1 } as never
    });
    effects.advance(16);
    expect(log.filter((entry) => entry === 'footprints.print')).toHaveLength(1);
    log.length = 0;
    effects.reset();
    expect(log).toEqual(['cannon.reset', 'emitters.reset', 'decals.reset']);
    effects.onTick({
      events: [],
      snapshot: { ...(second as object), tick: 2 } as never
    });
    effects.advance(16);
    expect(log.filter((entry) => entry === 'footprints.print')).toHaveLength(1);
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test("a G2 bot's feet through the queue print the same foot, shape, place and yaw as the direct print", () => {
    const place: [number, number, number] = [3, 7, 2];
    const ticks = [
      snapshot(0, place, 0.7, 'BotG202Shape'),
      snapshot(0.05, place, 0.7, 'BotG202Shape'),
      snapshot(0.6, place, 0.7, 'BotG202Shape')
    ];
    type Print = readonly [string, unknown, number[], number];
    const direct: Print[] = [];
    const steps = createFootprintSteps({
      /** Records the direct print. */
      print: (foot, shape, position, yaw) =>
        direct.push([foot, shape, [...position], yaw])
    });
    const queued: Print[] = [];
    const effects = createMatchEffects({
      cannon: undefined,
      decals: {
        /** Ages nothing. */
        /** Ages nothing, from the clock. */
        advanceFrom: () => undefined,
        /** Frees nothing. */
        dispose: () => undefined,
        /** Resets nothing. */
        reset: () => undefined
      },
      footprints: {
        /** Records the queued print. */
        print: (foot, shape, position, yaw) =>
          queued.push([foot, shape, [...position], yaw])
      },
      lightning: {
        /** Frees nothing. */
        dispose: () => undefined,
        /** Runs nothing. */
        onTick: () => undefined
      }
    });

    for (const tick of ticks) {
      steps.onTick(tick);
      effects.onTick({ events: [], snapshot: tick });
    }
    effects.advance(16);

    expect(direct.map(([foot]) => foot)).toEqual(['right', 'left']);
    expect(direct[0]?.[1]).toBe(SHAPE_FOOTPRINTS.BotG202Shape);
    expect(queued).toEqual(direct);
    expect(queued[0]?.[1]).toBe(direct[0]?.[1]);
    expect(queued[1]?.[1]).toBe(direct[1]?.[1]);
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test('a footprint written by a tick before a restart is never printed after it', () => {
    const { effects, log } = driven();
    const [, second] = stepTicks;

    effects.onTick({
      events: [],
      snapshot: { ...(second as object), tick: 1 } as never
    });
    effects.reset();
    effects.advance(16);
    expect(log).not.toContain('footprints.print');
  });

  test('the end frees the lightning, the cannon, the emitters, then the decals', () => {
    const { effects, log } = driven();

    effects.dispose();
    expect(log).toEqual([
      'lightning.dispose',
      'cannon.dispose',
      'emitters.dispose',
      'decals.dispose'
    ]);
  });

  test('without a cannon or world emitters the other parts still run in order', () => {
    const { effects, log } = driven({ cannon: false, emitters: false });

    effects.advance(8);
    effects.reset();
    effects.dispose();
    expect(log).toEqual([
      'decals.advance 8',
      'decals.reset',
      'lightning.dispose',
      'decals.dispose'
    ]);
  });
});

describe('the stage entry points of the match effects (T-503)', () => {
  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  /** Match effects over recorders; the lightning and the footprints must stay untouched by the stage. */
  const stageEffects = () => {
    const log: string[] = [];
    const effects = createMatchEffects({
      cannon: {
        /** Records the clock it is aged by. */
        advanceFrom: (clock) => {
          log.push(`cannon.advanceFrom ${String(clock.deltaMs)}`);
        },
        /** Takes the queue. */
        bindTriggerQueue: () => undefined,
        /** Releases the fake. */
        dispose: () => undefined,
        /** Records the tick. */
        onTick: (snapshot) => {
          log.push(`cannon.onTick ${String(snapshot.tick)}`);
        },
        /** Records the reset. */
        reset: () => {
          log.push('cannon.reset');
        }
      },
      decals: {
        /** Must not age. */
        advanceFrom: () => {
          log.push('decals.advance');
        },
        /** Releases the fake. */
        dispose: () => undefined,
        /** Must not reset. */
        reset: () => {
          log.push('decals.reset');
        }
      },
      footprints: {
        /** Must not print. */
        print: () => {
          log.push('footprints.print');
        }
      },
      lightning: {
        /** Releases the fake. */
        dispose: () => undefined,
        /** Must not run on a stage tick. */
        onTick: () => {
          log.push('lightning.onTick');
        }
      }
    });

    return { effects, log };
  };

  test('a stage tick runs the cannon triggers only: no lightning, no footprints', () => {
    const { effects, log } = stageEffects();

    effects.stageStart({
      events: [],
      snapshot: { ...snapshot(0, [0, 0, 0], 0), tick: -1 }
    });

    expect(log).toEqual(['cannon.onTick -1']);
  });

  test('stage time ages the cannon kits only, not the decals or the world emitters, and the end resets the cannon only', () => {
    const { effects, log } = stageEffects();

    effects.stageAdvance(48);
    effects.stageEnd();

    expect(log).toEqual(['cannon.advanceFrom 48', 'cannon.reset']);
  });
});
