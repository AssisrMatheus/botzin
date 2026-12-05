import type {
  EntityView,
  EventView,
  RenderSnapshot
} from '@botzin/snapshot/types';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { TickReport } from './sim/tick-driver.ts';

import { createAudioContextSource } from '../../engine/audio-context.ts';
import {
  defaultPreferences,
  devicePreferences,
  writePreferences
} from '../../engine/device-preferences.ts';
import {
  playerSettingsFollowers,
  readPlayerSettings,
  writePlayerSettings
} from '../../engine/player-settings.ts';
import {
  positionalAudioFollowers,
  resetPositionalAudio
} from '../../render-kit/audio/audio-params.ts';
import { createWaterVolume } from '../../render-kit/effects/water-volume.ts';
import { WORLD_1_WATER } from '../../render-kit/world/world-environment.ts';
import { createMatchAudio, soundOf } from './audio.ts';
import { DEFAULT_SHAPE_SOUNDS } from './audio/water-sounds.ts';
import { CHANNEL_VOLUME, MASTER_VOLUME } from './data/audio-table.ts';

/** The original's mix (`defaults.cs:51-53`): the sound tests below check its gains, not the 25% fresh-profile start. */
const ORIGINAL_MIX = { master: 100, music: 60, sim: 100 };
const startingPreferences = devicePreferences();
beforeAll(() => {
  writePreferences(ORIGINAL_MIX);
});
afterAll(() => {
  writePreferences(startingPreferences);
});

/** The content pack the match reads its mission's sounds from (T-221). */
const CONTENT: unknown = JSON.parse(
  readFileSync(
    join(
      import.meta.dir,
      '../../../../../packages/game-schema/fixtures/content.mvp.json'
    ),
    'utf8'
  )
);
/** The options that give a match `world_1`'s emitters and music. */
const WORLD_1 = { content: CONTENT, map: 'world_1' } as const;

type Param = { value: number };
type Started = {
  at: number;
  buffer: unknown;
  gain: number;
  loop: boolean;
  panner:
    | undefined
    | {
        maxDistance: number;
        model: string;
        position: number[];
        refDistance: number;
        rolloff: number;
      };
};

/** Fake of the parts of AudioContext the player uses; records what each started source was connected through. */
const fakeContext = () => {
  const started: Started[] = [];
  const listener = Object.fromEntries(
    [
      'positionX',
      'positionY',
      'positionZ',
      'forwardX',
      'forwardY',
      'forwardZ',
      'upX',
      'upY',
      'upZ'
    ].map((name) => [name, { value: 0 } satisfies Param])
  );
  /** A node that remembers where it is connected to. */
  const node = () => {
    const out: unknown[] = [];

    return {
      /** Test double: connect. */
      connect: (to: unknown) => {
        out.push(to);

        return to;
      },
      /** Test double: disconnect. */
      disconnect: () => undefined,
      out
    };
  };
  const state = { closed: false, now: 10, resumed: false, stops: 0 };
  const context = {
    /** Test double: close. */
    close: () => {
      state.closed = true;

      return Promise.resolve();
    },
    /** Test double: createBufferSource. */
    createBufferSource: () => {
      const source = {
        ...node(),
        buffer: null as unknown,
        loop: false,
        onended: null as unknown,
        /** Records the graph reachable from the source. */
        start: (when: number) => {
          const panner = source.out.find(
            (to): to is ReturnType<typeof makePanner> =>
              typeof to === 'object' && to !== null && 'refDistance' in to
          );
          const gain =
            panner === undefined
              ? (source.out[0] as { gain: Param })
              : (panner.out[0] as { gain: Param });

          started.push({
            at: when,
            buffer: source.buffer,
            gain: gain.gain.value,
            loop: source.loop,
            panner:
              panner === undefined
                ? undefined
                : {
                    maxDistance: panner.maxDistance,
                    model: panner.distanceModel,
                    position: [
                      panner.positionX.value,
                      panner.positionY.value,
                      panner.positionZ.value
                    ],
                    refDistance: panner.refDistance,
                    rolloff: panner.rolloffFactor
                  }
          });
        },
        /** Test double: stop (`alxStop`). */
        stop: () => {
          state.stops += 1;
        }
      };

      return source;
    },
    /** Test double: createGain. */
    createGain: () => ({ ...node(), gain: { value: 1 } satisfies Param }),
    /** Test double: createPanner. */
    createPanner: () => makePanner(),
    /** Test double: currentTime. */
    get currentTime() {
      return state.now;
    },
    /** Test double: decodeAudioData. */
    decodeAudioData: (bytes: ArrayBuffer) =>
      Promise.resolve({ bytes: bytes.byteLength }),
    destination: {},
    listener,
    /** Test double: resume. */
    resume: () => {
      state.resumed = true;

      return Promise.resolve();
    }
  };

  /** A PannerNode stand-in. */
  function makePanner() {
    return {
      ...node(),
      distanceModel: 'linear',
      maxDistance: 0,
      panningModel: '',
      positionX: { value: 0 } satisfies Param,
      positionY: { value: 0 } satisfies Param,
      positionZ: { value: 0 } satisfies Param,
      refDistance: 0,
      rolloffFactor: 0
    };
  }

  return { context, listener, started, state };
};

/** Test double: pose. */
const pose = (position: [number, number, number], yaw = 0) => ({
  pitch: 0,
  position,
  yaw
});
/** Test double: bot. */
const bot = (id: number, position: [number, number, number], yaw = 0) =>
  ({
    bodyBlend: 1,
    bodyPosition: 0 as number,
    bodySequence: null as null | number,
    bodyTimeScale: 1,
    corrected: false,
    curr: pose(position, yaw),
    defId: 'Bot01Shape',
    health: 100,
    id,
    imageState: null,
    kind: 'bot',
    life: 'alive' as EntityView['life'],
    maxHealth: 100,
    mountedWeapon: 'SingleCannon',
    name: 'Player (1)',
    opacity: 1,
    prev: pose(position, yaw),
    team: 0
  }) as const;

/** A tick report with the given events; the camera follows entity `follow`. */
const report = (
  events: EventView['event'][],
  follow: number,
  entities: readonly EntityView[]
) =>
  ({
    events: events.map((event, index) => ({
      confirmed: true,
      event,
      id: index + 1,
      tick: 1
    })),
    snapshot: {
      alpha: 0,
      camera: { follow },
      cancelledEvents: [],
      confirmedTick: 1,
      entities,
      events: [],
      hud: {},
      schemaVersion: 4,
      simMs: 32,
      tick: 1
    } as unknown as RenderSnapshot
  }) satisfies TickReport;

/** Builds the player over the fake context and a fake gesture target. */
const setup = (
  options: Omit<Parameters<typeof createMatchAudio>[0], 'audio'> = {}
) => {
  const fake = fakeContext();
  const target = new EventTarget();
  const fetched: string[] = [];
  const source = createAudioContextSource({
    /** Test double: createContext. */
    createContext: () => fake.context as unknown as AudioContext,
    target
  });
  const audio = createMatchAudio({
    audio: source,
    baseUrl: '/s/',
    content: CONTENT,
    ...options,
    /** Test double: fetchSound. */
    fetchSound: (url) => {
      fetched.push(url);

      return Promise.resolve(new ArrayBuffer(url.length));
    }
  });

  /** Lets the fetch and decode promises settle. */
  const settle = () => {
    audio.drain();
    return Bun.sleep(5);
  };

  return { audio, fake, fetched, settle, source, target };
};

// spec: docs/specs/game/engine/audio.md#scene
describe('createMatchAudio', () => {
  test('sound triggers retain their positions until the frame drains them', async () => {
    const { audio, fake, target } = setup();
    target.dispatchEvent(new Event('keydown'));
    const position: [number, number, number] = [3, 4, 5];
    audio.playOneShot('ThunderCrash1Sound', 0, position);
    position[0] = 99;
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(0);
    audio.drain();
    await Bun.sleep(5);
    expect(fake.started[0]?.panner?.position).toEqual([3, 5, -4]);
    audio.drain();
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(1);
    audio.dispose();
  });
  // spec: docs/specs/game/engine/audio.md#scene
  test('a positional cue whose bot left the snapshot starts nothing, where one with its bot starts at the bot', async () => {
    const { audio, fake, settle, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report([{ botId: 1, kind: 'shotFired', weaponId: 'SingleCannon' }], 1, [])
    );
    await settle();
    expect(fake.started).toHaveLength(0);
    audio.handleTick(
      report([{ botId: 1, kind: 'shotFired', weaponId: 'SingleCannon' }], 1, [
        bot(1, [3, 4, 5])
      ])
    );
    await settle();
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]?.panner?.position).toEqual([3, 5, -4]);
    audio.dispose();
  });
  // spec: docs/specs/game/engine/audio.md#scene
  test('a gesture follows the emitting player and selects its generation in a mixed roster', async () => {
    const { audio, fake, settle, target } = setup({ content: CONTENT });
    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report(
        [
          { botId: 1, kind: 'gestureStarted', number: 2 },
          { botId: 2, kind: 'gestureStarted', number: 2 }
        ],
        1,
        [bot(1, [1, 0, 0]), { ...bot(2, [2, 0, 0]), defId: 'BotG201Shape' }]
      )
    );
    await settle();
    expect(
      fake.started.map((sound) => [sound.buffer, sound.panner?.position[0]])
    ).toEqual([
      [{ bytes: '/s/player/gr2.ogg'.length }, 1],
      [{ bytes: '/s/player/grg202.ogg'.length }, 2]
    ]);
    audio.dispose();
  });

  test('a sound written before the scene disposes is dropped, never started', async () => {
    const { audio, fake, target } = setup();
    target.dispatchEvent(new Event('keydown'));
    audio.playOneShot('ThunderCrash1Sound', 0, [1, 2, 3]);
    audio.dispose();
    audio.drain();
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(0);
  });
  test('nothing plays before a user gesture; the first gesture creates the context and decodes every sound once', async () => {
    const { audio, fake, fetched, settle, target } = setup();
    const shot = report(
      [{ botId: 1, kind: 'shotFired', weaponId: 'SingleCannon' }],
      1,
      [bot(1, [0, 0, 0])]
    );

    audio.handleTick(shot);
    await settle();
    expect(fake.started).toHaveLength(0);
    expect(fetched).toHaveLength(0);

    target.dispatchEvent(new Event('keydown'));
    target.dispatchEvent(new Event('pointerdown'));
    await settle();
    expect(fake.state.resumed).toBe(true);
    expect(fetched).toContain('/s/weapons/singlecannon_firing.ogg');
    expect(fetched).toContain('/s/gui/timeout.ogg');
    expect(new Set(fetched).size).toBe(fetched.length);
  });

  test('the guided missile flight loop stops on removal and tracks a reused projectile id once', async () => {
    const { audio, fake, fetched, settle, target } = setup();
    target.dispatchEvent(new Event('keydown'));
    const shooter = bot(1, [0, 0, 0]);
    const missile = {
      ...bot(2, [2, 0, 0]),
      defId: 'GuidedMissile',
      kind: 'projectile'
    } as const;
    audio.handleTick(report([], 1, [shooter, missile]));
    await settle();
    expect(fetched).toContain('/s/weapons/guidedmissile_projectile.ogg');
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]).toMatchObject({
      loop: true,
      panner: { maxDistance: 15, refDistance: 5 }
    });
    audio.handleTick(report([], 1, [shooter, missile]));
    await settle();
    expect(fake.started).toHaveLength(1);
    audio.handleTick(report([], 1, [shooter]));
    await settle();
    expect(audio.stats().tracked).toBe(0);
    audio.handleTick(report([], 1, [shooter, missile]));
    await settle();
    expect(fake.started).toHaveLength(2);
    audio.dispose();
  });

  test('a shot starts the fire sound through a PannerNode at the bot with the AudioClose3d distances', async () => {
    const { audio, fake, settle, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report([{ botId: 1, kind: 'shotFired', weaponId: 'SingleCannon' }], 1, [
        bot(1, [3, 4, 5])
      ])
    );
    await settle();

    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]).toEqual({
      at: 10,
      buffer: { bytes: '/s/weapons/singlecannon_firing.ogg'.length },
      gain: 1,
      loop: false,
      panner: {
        maxDistance: 30,
        model: 'inverse',
        position: [3, 5, -4],
        refDistance: 10,
        rolloff: 1
      }
    });
    // The listener stands on the followed bot (scene position, facing -Z at yaw 0).
    expect(fake.listener.positionX?.value).toBe(3);
    expect(fake.listener.positionZ?.value).toBe(-4);
    expect(fake.listener.forwardZ?.value).toBe(-1);
  });

  test('a source at or beyond the maximum distance is silent (gain 0); one inside is not', async () => {
    const { audio, fake, settle, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report(
        [
          {
            kind: 'explosion',
            normal: [0, 0, 1],
            position: [100, 0, 0],
            weaponId: 'SingleCannon'
          },
          {
            kind: 'explosion',
            normal: [0, 0, 1],
            position: [10, 0, 0],
            weaponId: 'SingleCannon'
          }
        ],
        1,
        [bot(1, [0, 0, 0])]
      )
    );
    await settle();

    expect(fake.started.map((entry) => entry.gain)).toEqual([0, 1]);
    expect(fake.started[0]?.panner?.refDistance).toBe(20);
  });

  test('a kill schedules the bot explosion 1 s ahead on the context clock; the clock warning is not positional', async () => {
    const { audio, fake, settle, target } = setup();

    target.dispatchEvent(new Event('pointerdown'));
    audio.handleTick(
      report(
        [
          { botId: 2, killerClient: 0, kind: 'killed', victimClient: 1 },
          { kind: 'clockWarning' }
        ],
        1,
        [bot(1, [0, 0, 0]), bot(2, [1, 1, 1])]
      )
    );
    await settle();

    const kill = fake.started.find((entry) => entry.panner !== undefined);
    const clock = fake.started.find((entry) => entry.panner === undefined);

    expect(kill?.at).toBe(11);
    expect(kill?.panner?.position).toEqual([1, 1, -1]);
    expect(clock?.at).toBe(10);
    expect(clock?.panner).toBeUndefined();
    expect(clock?.loop).toBe(false);
  });

  test('events the original plays nothing for start nothing, and a missing file is logged instead of thrown', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const audio = createMatchAudio({
      audio: createAudioContextSource({
        /** Test double: createContext. */
        createContext: () => fake.context as unknown as AudioContext,
        target
      }),
      /** Test double: fetchSound. */
      fetchSound: () => Promise.resolve(new Error('404'))
    });

    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report(
        [
          {
            amount: 20,
            botId: 1,
            damageKind: 'direct',
            damageType: 'x',
            kind: 'damaged'
          },
          { clientId: 0, kind: 'turnStarted', turnNum: 2, turnTimeMs: 1 },
          { botId: 1, kind: 'shotFired', weaponId: 'SingleCannon' }
        ],
        1,
        [bot(1, [0, 0, 0])]
      )
    );
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(0);
  });

  test('T-150: a weapon mounted by `Weapon::onUse` plays weapon_switch through a PannerNode at the bot, AudioClose3d', async () => {
    const { audio, fake, settle, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report(
        [{ botId: 1, kind: 'weaponEquipped', weaponId: 'SingleCannon' }],
        1,
        [bot(1, [3, 4, 5])]
      )
    );
    await settle();

    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]?.buffer).toEqual({
      bytes: '/s/weapons/weapon_switch.ogg'.length
    });
    expect(fake.started[0]?.panner).toEqual({
      maxDistance: 30,
      model: 'inverse',
      position: [3, 5, -4],
      refDistance: 10,
      rolloff: 1
    });
  });

  test('dispose drops sounds still loading and leaves the context to the engine, which closes it once', async () => {
    const { audio, fake, settle, source, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(
      report([{ kind: 'clockWarning' }], 1, [bot(1, [0, 0, 0])])
    );
    audio.dispose();
    await settle();
    expect(fake.state.closed).toBe(false);
    expect(fake.started).toHaveLength(0);
    source.dispose();
    expect(fake.state.closed).toBe(true);
  });

  test('world_1 starts its 8 ambient emitters at once: a 2D SND_BG and 7 looping 3D ones at the mission positions with their own volumes and distances', async () => {
    const { audio, fake, fetched, settle, target } = setup({
      ...WORLD_1
    });

    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));

    const loops = fake.started.filter((entry) => entry.at === 10);

    expect(loops).toHaveLength(8);
    expect(loops.every((entry) => entry.loop)).toBe(true);
    expect(fetched).toContain('/s/levels/lowwind_loop.ogg');
    expect(fetched).toContain('/s/levels/outdoor_loop.ogg');

    const flat = loops.filter((entry) => entry.panner === undefined);
    const spatial = loops.filter((entry) => entry.panner !== undefined);

    expect(flat.map((entry) => entry.gain)).toEqual([0.05]);
    expect(spatial).toHaveLength(7);
    // Torque (35.6365, -300.088, 91.1328) is scene (35.6365, 91.1328, 300.088), 300 from the origin: beyond max 100, gain 0.
    expect(
      spatial.find((entry) => entry.panner?.position[0] === 35.6365)
    ).toMatchObject({
      gain: 0,
      panner: { maxDistance: 100, refDistance: 3 }
    });
  });

  test('a listener inside an emitter maximum distance hears it at the emitter volume; each tick silences or restores it', async () => {
    const { audio, fake, settle, target } = setup(WORLD_1);

    audio.handleTick(report([], 1, [bot(1, [98.535, -319.468, 101.53])]));
    target.dispatchEvent(new Event('keydown'));
    await settle();

    const outdoor = fake.started.filter(
      (entry) => entry.panner?.refDistance === 25
    );

    expect(outdoor).toHaveLength(2);
    expect(
      outdoor.map((entry) => [entry.gain, entry.panner?.maxDistance])
    ).toEqual([
      [0.5, 50],
      [0, 50]
    ]);

    audio.handleTick(report([], 1, [bot(1, [-164.795, -276.813, 115.885])]));
    expect(fake.listener.positionX?.value).toBeCloseTo(-164.795);
  });

  test('the mission track starts 3 s after the player is created, as a looping 2D sound on the music channel (volume 0.6)', async () => {
    let clock = 1000;
    const { audio, fake, fetched, settle, target } = setup({
      ...WORLD_1,
      /** Test double: now. */
      now: () => clock
    });

    clock = 1500;
    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));

    const music = fake.started.filter(
      (entry) => entry.panner === undefined && entry.gain === 0.6
    );

    expect(fetched).toContain('/s/bgm/world_1.ogg');
    expect(music).toHaveLength(1);
    expect(music[0]).toMatchObject({ at: 10 + 2.5, loop: true });
  });

  // spec: docs/specs/game/engine/audio.md#player-volumes
  test('applies each match’s master and channel volumes to music, emitters and sim cues', async () => {
    const settings = readPlayerSettings();
    const options = {
      ...WORLD_1,
      /** Keeps the music start distinguishable from the immediate ambient loop. */
      now: () => 0
    };
    const quiet = setup({
      ...options,
      settings: { ...settings, masterVolume: 50, musicVolume: 40, sfxVolume: 0 }
    });
    const audible = setup({
      ...options,
      settings: {
        ...settings,
        masterVolume: 50,
        musicVolume: 0,
        sfxVolume: 100
      }
    });

    for (const { audio, settle, target } of [quiet, audible]) {
      target.dispatchEvent(new Event('keydown'));
      audio.handleTick(
        report([{ kind: 'clockWarning' }], 1, [bot(1, [0, 0, 0])])
      );
      await settle();
    }

    /** Finds a looping 2D voice by its start time. */
    const gainOfLoop = (match: typeof quiet, at: number) =>
      match.fake.started.find(
        (voice) => voice.loop && voice.panner === undefined && voice.at === at
      )?.gain;

    expect(gainOfLoop(quiet, 13)).toBeCloseTo(0.2);
    expect(gainOfLoop(audible, 13)).toBe(0);
    expect(gainOfLoop(quiet, 10)).toBe(0);
    expect(gainOfLoop(audible, 10)).toBeCloseTo(0.025);
    expect(quiet.fake.started.find(({ loop }) => !loop)?.gain).toBe(0);
    expect(
      audible.fake.started.find(({ loop }) => !loop)?.gain
    ).toBeGreaterThan(0);
  });
});

describe('a loop that follows a moving object (the blimp, T-110)', () => {
  test('it waits for the gesture, loops through a PannerNode with the AudioActorHalfLooping3d distances and follows the object', async () => {
    const { audio, fake, fetched, settle, target } = setup({
      settings: { ...readPlayerSettings(), positionalAudio: false }
    });
    const panners: ReturnType<typeof fake.context.createPanner>[] = [];
    const gains: { gain: Param }[] = [];
    const createPanner = fake.context.createPanner.bind(fake.context);
    const createGain = fake.context.createGain.bind(fake.context);
    let place: [number, number, number] | undefined = [10, 20, 30];

    /** Test double. */
    fake.context.createPanner = () => {
      const panner = createPanner();

      panners.push(panner);

      return panner;
    };
    /** Test double. */
    fake.context.createGain = () => {
      const gain = createGain();

      gains.push(gain);

      return gain;
    };
    audio.trackLoop({
      delayMs: 128,
      /** Test double. */
      position: () => place,
      profile: 'SFX_Dirigible'
    });
    await settle();
    expect(fake.started).toHaveLength(0);

    target.dispatchEvent(new Event('keydown'));
    await settle();

    expect(fetched).toContain('/s/levels/rockets_loop.ogg');
    expect(fake.started).toHaveLength(1);
    // `AudioActorHalfLooping3d`: looping, reference 50, maximum 100, volume 1, started 128 ms after the key.
    expect(fake.started[0]).toMatchObject({
      at: 10 + 0.128,
      gain: 1,
      loop: true,
      panner: {
        maxDistance: 100,
        model: 'inverse',
        refDistance: 50,
        rolloff: 1
      }
    });
    // Torque (10, 20, 30) is the scene's (10, 30, -20).
    expect(fake.started[0]?.panner?.position).toEqual([10, 30, -20]);

    const gain = gains.at(-1);

    // A tick moves the source with the object and mutes it beyond the maximum distance from the listener.
    place = [0, 5, 0];
    audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));
    expect(panners.at(-1)?.positionX.value).toBe(0);
    expect(panners.at(-1)?.positionZ.value).toBe(-5);
    expect(gain?.gain.value).toBe(1);
    place = [0, 300, 0];
    audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));
    expect(gain?.gain.value).toBe(0);
    const previous = devicePreferences();
    try {
      writePreferences({ master: 50 });
      writePreferences({ sim: 50 });
      expect(gain?.gain.value).toBe(0);
      place = [0, 5, 0];
      audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));
      expect(gain?.gain.value).toBe(0.25);
      writePreferences({ muted: true });
      expect(gain?.gain.value).toBe(0);
    } finally {
      writePreferences(previous);
    }
    place = undefined;
    audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));
    expect(gain?.gain.value).toBe(0);
  });
});

describe('T-142: footsteps and the booby trap', () => {
  test('a bot whose action thread passes a foot trigger steps with FootLightHardSound at the bot, AudioClose3d', async () => {
    const { audio, fake, fetched, settle, target } = setup();
    /** A bot on the `run` sequence (index 2) at a thread position. */
    const running = (position: number, id = 1) => ({
      ...bot(id, [3, 4, 5]),
      bodyPosition: position,
      bodySequence: 2
    });

    target.dispatchEvent(new Event('keydown'));
    await settle();
    // `run` (sequence 2): the right foot at 0.0238, the left at 0.5714; the first sight starts the thread at 0.
    audio.handleTick(report([], 1, [running(0.01)]));
    await settle();
    expect(fake.started).toHaveLength(0);
    audio.handleTick(report([], 1, [running(0.05)]));
    await settle();

    expect(fetched).toContain('/s/player/footfall.ogg');
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]).toMatchObject({
      at: 10,
      gain: 1,
      loop: false,
      panner: {
        maxDistance: 30,
        position: [3, 5, -4],
        refDistance: 10
      }
    });
    audio.handleTick(report([], 1, [running(0.1)]));
    await settle();
    expect(fake.started).toHaveLength(1);
    audio.handleTick(report([], 1, [running(0.6)]));
    await settle();
    expect(fake.started).toHaveLength(2);
  });

  // T-387
  test('a departed bot loses its footstep history before its id is reused', async () => {
    const { audio, fake, settle, target } = setup();
    /** Test double. */
    const running = (position: number) => ({
      ...bot(1, [0, 0, 0]),
      bodyPosition: position,
      bodySequence: 2
    });
    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(report([], 1, [running(0.05)]));
    await settle();
    expect(fake.started).toHaveLength(1);
    audio.handleTick(report([], 1, []));
    audio.handleTick(report([], 1, [running(0.05)]));
    await settle();
    expect(fake.started).toHaveLength(2);
  });

  test('a bot at rest, falling or removed makes no step', async () => {
    const { audio, fake, settle, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(
      report([], 1, [
        { ...bot(1, [0, 0, 0]), bodyPosition: 0.5, bodySequence: 0 }
      ])
    );
    audio.handleTick(
      report([], 1, [
        { ...bot(1, [0, 0, 0]), bodyPosition: 0.5, bodySequence: 6 }
      ])
    );
    audio.handleTick(report([], 1, []));
    await settle();
    expect(fake.started).toHaveLength(0);
  });

  test('a booby trap explosion starts BoobyTrapExplosionSound at the item, AudioDefault3d', async () => {
    const { audio, fake, fetched, settle, target } = setup();

    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(
      report(
        [{ itemId: 900, kind: 'boobyTrapExploded', position: [10, 2, 3] }],
        1,
        [bot(1, [0, 0, 0])]
      )
    );
    await settle();

    expect(fetched).toContain('/s/weapons/singlecannon_explosion.ogg');
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]).toMatchObject({
      gain: 1,
      panner: { maxDistance: 60, position: [10, 3, -2], refDistance: 20 }
    });
  });
});

describe('T-187: water sounds', () => {
  const water = createWaterVolume(WORLD_1_WATER);
  /** Under the river (`water-sounds.test.ts`): coverage 1. */
  const deep: [number, number, number] = [-20.5, -298, water.surfaceZ - 3];

  test('a bot fully under water steps only on the left foot, FootLightUnderwaterSound, AudioClosest3d', async () => {
    const { audio, fake, settle, target } = setup({ water });
    /** A bot on the `run` sequence under water. */
    const running = (position: number) => ({
      ...bot(1, deep),
      bodyPosition: position,
      bodySequence: 2
    });

    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(report([], 1, [running(0.01)]));
    // The right foot (0.0238): silent under water.
    audio.handleTick(report([], 1, [running(0.05)]));
    await settle();
    expect(fake.started).toHaveLength(0);
    // The left foot (0.5714).
    audio.handleTick(report([], 1, [running(0.6)]));
    await settle();
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]).toMatchObject({
      loop: false,
      panner: { maxDistance: 15, refDistance: 5 }
    });
  });

  test('a datablock that assigns waterBreathSound loops it at the bot while under and alive, and stops it on death', async () => {
    const { audio, fake, settle, target } = setup({
      shapeSounds: {
        Bot01Shape: { ...DEFAULT_SHAPE_SOUNDS, waterBreath: 'SFX_Dirigible' }
      },
      water
    });

    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(report([], 1, [bot(1, deep)]));
    await settle();
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]).toMatchObject({
      loop: true,
      panner: {
        maxDistance: 100,
        position: [deep[0], deep[2], -deep[1]],
        refDistance: 50
      }
    });
    expect(audio.stats()).toEqual({ botLoops: 1, emitters: 0, tracked: 1 });
    audio.handleTick(report([], 1, [{ ...bot(1, deep), life: 'dead' }]));
    expect(fake.state.stops).toBe(1);
    expect(audio.stats()).toEqual({ botLoops: 0, emitters: 0, tracked: 0 });
    audio.handleTick(report([], 1, [bot(1, deep)]));
    await settle();
    expect(audio.stats().botLoops).toBe(1);
    audio.dispose();
    expect(audio.stats().botLoops).toBe(0);
  });

  // T-387
  test('a departed underwater bot stops its breath loop', async () => {
    const { audio, fake, settle, target } = setup({
      shapeSounds: {
        Bot01Shape: { ...DEFAULT_SHAPE_SOUNDS, waterBreath: 'SFX_Dirigible' }
      },
      water
    });
    target.dispatchEvent(new Event('keydown'));
    audio.handleTick(report([], 1, [bot(1, deep)]));
    await settle();
    expect(audio.stats().tracked).toBe(1);
    audio.handleTick(report([], 1, []));
    expect(fake.state.stops).toBe(1);
    expect(audio.stats().tracked).toBe(0);
  });

  test("the original's slots: a bot under water starts no loop", async () => {
    const { audio, fake, settle, target } = setup({ water });

    target.dispatchEvent(new Event('keydown'));
    await settle();
    audio.handleTick(report([], 1, [bot(1, deep)]));
    await settle();
    expect(fake.started).toHaveLength(0);
  });
});

// spec: docs/specs/game/engine/audio.md#engine
describe('soundOf: the gain a sound reaches the destination with', () => {
  test('a description volume times its channel times the master, with its distances kept', () => {
    expect(
      soundOf({
        channel: 'music',
        cite: 'test',
        isLooping: true,
        maxDistance: 40,
        positional: true,
        referenceDistance: 7,
        volume: 0.5
      })
    ).toEqual({
      isLooping: true,
      maxDistance: 40,
      positional: true,
      referenceDistance: 7,
      volume: 0.5 * CHANNEL_VOLUME.music * MASTER_VOLUME
    });
    expect(
      soundOf({
        channel: 'sim',
        cite: 'test',
        isLooping: false,
        positional: false,
        volume: 0.25
      })
    ).toEqual({
      isLooping: false,
      positional: false,
      volume: 0.25 * CHANNEL_VOLUME.sim * MASTER_VOLUME
    });
    // The music channel is 0.6 in the original (`defaults.cs:52`): the product is not the description's own volume.
    expect(CHANNEL_VOLUME.music).toBe(0.6);
  });
});

// spec: docs/specs/game/scenes/match.md#audio
describe('the match on the engine audio (T-387)', () => {
  /** A match over an engine audio source that may already have its context. */
  const onSource = (
    fake: ReturnType<typeof fakeContext>,
    target: EventTarget,
    options: Omit<Parameters<typeof createMatchAudio>[0], 'audio'> = {}
  ) => {
    const source = createAudioContextSource({
      /** Test double. */
      createContext: () => fake.context as unknown as AudioContext,
      target
    });
    /** Test double. */
    const open = () =>
      createMatchAudio({
        audio: source,
        baseUrl: '/s/',
        /** Test double. */
        fetchSound: (url) => Promise.resolve(new ArrayBuffer(url.length)),
        ...options
      });

    return { open, source };
  };

  test('a context that a gesture created before the match exists starts the mission at once', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const { open } = onSource(fake, target, WORLD_1);

    target.dispatchEvent(new Event('pointerdown'));

    const audio = open();

    await Bun.sleep(5);
    expect(fake.started.length).toBeGreaterThanOrEqual(8);
    audio.dispose();
  });

  test('two matches in a row share one context: leaving the first closes nothing and the second plays', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const { open, source } = onSource(fake, target);

    target.dispatchEvent(new Event('keydown'));

    const first = open();

    first.handleTick(
      report([{ kind: 'clockWarning' }], 1, [bot(1, [0, 0, 0])])
    );
    first.drain();
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(1);
    first.dispose();
    expect(fake.state.closed).toBe(false);

    const second = open();

    second.handleTick(
      report([{ kind: 'clockWarning' }], 1, [bot(1, [0, 0, 0])])
    );
    second.drain();
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(2);
    second.dispose();
    expect(fake.state.closed).toBe(false);
    source.dispose();
    expect(fake.state.closed).toBe(true);
  });

  test('a match started and disposed again builds no more voices than the first, and every voice is released', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const { open } = onSource(fake, target, WORLD_1);
    const sizes: number[] = [];

    target.dispatchEvent(new Event('keydown'));

    for (let round = 0; round < 2; round += 1) {
      const audio = open();

      await Bun.sleep(5);
      audio.handleTick(
        report([{ kind: 'clockWarning' }], 1, [bot(1, [0, 0, 0])])
      );
      await Bun.sleep(5);
      sizes.push(audio.voices().size);
      expect(audio.stats().emitters).toBe(7);
      audio.dispose();
      expect(audio.voices()).toEqual({ idle: 0, size: 0 });
      expect(audio.stats()).toEqual({ botLoops: 0, emitters: 0, tracked: 0 });
    }

    expect(sizes[1]).toBe(sizes[0] ?? -1);
  });

  test('the blimp loop and the mission wait for the gesture together and start once it comes', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const { open } = onSource(fake, target, {
      ...WORLD_1,
      blimp: {
        delayMs: 0,
        /** The blimp stands still at one place. */
        position: () => [1, 2, 3]
      }
    });
    const audio = open();

    await Bun.sleep(5);
    expect(fake.started).toHaveLength(0);
    target.dispatchEvent(new Event('keydown'));
    await Bun.sleep(5);
    expect(fake.started.filter((start) => start.loop).length).toBe(10);
    expect(audio.stats().tracked).toBe(1);
    audio.dispose();
  });

  test('disposal before the gesture leaves nothing to start or fetch when it comes', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const fetched: string[] = [];
    const { open } = onSource(fake, target, {
      ...WORLD_1,
      /** Test double. */
      fetchSound: (url) => {
        fetched.push(url);

        return Promise.resolve(new ArrayBuffer(1));
      }
    });
    const audio = open();

    audio.dispose();
    target.dispatchEvent(new Event('keydown'));
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(0);
    expect(fetched).toHaveLength(0);
  });

  // T-387
  test('the blimp loop starts after its movie delay at the blimp position', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const { open } = onSource(fake, target, {
      blimp: {
        delayMs: 500,
        /** The blimp stands still at one place. */
        position: () => [1, 2, 3]
      }
    });
    const audio = open();

    target.dispatchEvent(new Event('keydown'));
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]?.at).toBe(10.5);
    expect(fake.started[0]?.panner?.position).toEqual([1, 3, -2]);
    audio.dispose();
  });

  test('the thunder plays its profile at the strike after its delay; an unknown name, a disposed match and a missing context play nothing', async () => {
    const fake = fakeContext();
    const target = new EventTarget();
    const { open } = onSource(fake, target);
    const audio = open();

    audio.playOneShot('ThunderCrash1Sound', 1, [10, 20, 0]);
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(0);

    target.dispatchEvent(new Event('keydown'));
    audio.playOneShot('ThunderCrash1Sound', 2, [10, 20, 0]);
    audio.playOneShot('NoSuchSound', 0, [10, 20, 0]);
    audio.playOneShot('ThunderCrash1Sound', -3, [10, 20, 0]);
    audio.drain();
    await Bun.sleep(5);
    expect(fake.started.map((start) => start.at)).toEqual([12, 10]);
    expect(fake.started[0]?.panner?.position).toEqual([10, 0, -20]);
    audio.dispose();
    audio.playOneShot('ThunderCrash1Sound', 0, [10, 20, 0]);
    await Bun.sleep(5);
    expect(fake.started).toHaveLength(2);
  });
});

// spec: docs/specs/game/engine/audio.md#player-volumes
describe('fresh device volumes', () => {
  test('start at 25% on every channel and scale the match gain from the original mix', () => {
    const before = devicePreferences();
    try {
      writePreferences({
        master: defaultPreferences.master,
        music: defaultPreferences.music,
        sim: defaultPreferences.sim
      });
      expect(defaultPreferences).toMatchObject({
        master: 25,
        music: 25,
        sim: 25
      });
      const music = soundOf({
        channel: 'music',
        cite: 'test',
        isLooping: false,
        positional: false,
        volume: 1
      });
      const sim = soundOf({
        channel: 'sim',
        cite: 'test',
        isLooping: false,
        positional: false,
        volume: 1
      });
      const savedLobbyGain = soundOf(
        {
          channel: 'music',
          cite: 'test',
          isLooping: false,
          positional: false,
          volume: 1
        },
        readPlayerSettings()
      );
      expect(savedLobbyGain.volume).toBeCloseTo(0.0625, 10);
      // Master 0.25 times the channel's 25% of its own range (music 0.6 in the original, sim 1).
      expect(music.volume).toBeCloseTo(0.25 * 0.6 * (25 / 60), 10);
      expect(sim.volume).toBeCloseTo(0.25 * 1 * 0.25, 10);
    } finally {
      writePreferences(before);
    }
  });
});

// spec: docs/specs/game/engine/audio.md#positional-audio-setting
describe('T-554: the blimp loop and the Positional audio setting', () => {
  /** Starts the blimp loop and returns its panner and the tick that follows the blimp. */
  const startBlimp = async (positionalAudio: boolean) => {
    const made = setup({
      settings: { ...readPlayerSettings(), positionalAudio }
    });
    const panners: { distanceModel: string }[] = [];
    const createPanner = made.fake.context.createPanner.bind(made.fake.context);

    /** Test double. */
    made.fake.context.createPanner = () => {
      const panner = createPanner();

      panners.push(panner);

      return panner;
    };
    made.audio.trackLoop({
      delayMs: 0,
      /** Test double. */
      position: () => [0, 5, 0],
      profile: 'SFX_Dirigible'
    });
    made.target.dispatchEvent(new Event('keydown'));
    await made.settle();
    made.audio.handleTick(report([], 1, [bot(1, [0, 0, 0])]));

    return { ...made, panner: panners.at(-1) };
  };

  test('off keeps the original inverse model; on fades linearly to 0 at the maximum distance', async () => {
    const off = await startBlimp(false);

    expect(off.fake.started[0]?.panner?.model).toBe('inverse');
    off.audio.dispose();
    const on = await startBlimp(true);

    expect(on.fake.started[0]?.panner).toMatchObject({
      maxDistance: 100,
      model: 'linear',
      refDistance: 50
    });
    on.audio.dispose();
    resetPositionalAudio();
  });

  test('a stored change applies to the running loop and stops following with the scene', async () => {
    const previous = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage'
    );
    // This test writes preferences. Give it a private store so it never sets the page-wide fallback for later tests.
    const entries = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        /** Reads this test profile. */
        getItem: (key: string) => entries.get(key) ?? null,
        /** Saves changes within this test profile. */
        setItem: (key: string, value: string) => entries.set(key, value)
      }
    });
    try {
      const running = await startBlimp(false);

      expect(running.panner?.distanceModel).toBe('inverse');
      writePlayerSettings({ ...readPlayerSettings(), positionalAudio: true });
      running.audio.handleTick(report([], 2, [bot(1, [0, 0, 0])]));
      expect(running.panner?.distanceModel).toBe('linear');
      writePlayerSettings({ ...readPlayerSettings(), positionalAudio: false });
      running.audio.handleTick(report([], 3, [bot(1, [0, 0, 0])]));
      expect(running.panner?.distanceModel).toBe('inverse');
      running.audio.dispose();
      writePlayerSettings({ ...readPlayerSettings(), positionalAudio: true });
      running.audio.handleTick(report([], 4, [bot(1, [0, 0, 0])]));
      expect(running.panner?.distanceModel).toBe('inverse');
    } finally {
      resetPositionalAudio();
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  test('a disposed scene leaves no follower of the setting or of the resolved value', async () => {
    const before = positionalAudioFollowers();
    const stored = playerSettingsFollowers();
    const running = await startBlimp(false);

    expect(positionalAudioFollowers()).toBe(before + 1);
    expect(playerSettingsFollowers()).toBe(stored + 1);
    running.audio.dispose();
    expect(positionalAudioFollowers()).toBe(before);
    expect(playerSettingsFollowers()).toBe(stored);
    resetPositionalAudio();
  });

  test('on changes no other tracked loop: one of another profile keeps the inverse model', async () => {
    const { audio, fake, settle, target } = setup({
      settings: { ...readPlayerSettings(), positionalAudio: true }
    });

    audio.trackLoop({
      delayMs: 0,
      /** Test double. */
      position: () => [0, 5, 0],
      profile: 'ThunderCrash1Sound'
    });
    target.dispatchEvent(new Event('keydown'));
    await settle();
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]?.panner?.model).toBe('inverse');
    audio.dispose();
    resetPositionalAudio();
  });
});
