// The sound player: starts through pooled voices, gates 3D loops at their maximum distance, follows tracked loops,
// reuses nodes, drops past the cap and releases every node on disposal.
// spec: docs/specs/game/engine/audio.md#scene
import { Glob } from 'bun';
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import { createSoundPlayer, type Sound } from './sound-player.ts';
import { VOICE_CAP } from './voice-pool.ts';

type Param = { value: number; writes: number };

/** An AudioParam stand-in that counts its writes. */
const param = (): Param => {
  let current = 0;
  let writes = 0;

  return {
    /** Test double. */
    get value() {
      return current;
    },
    /** Test double. */
    set value(next: number) {
      current = next;
      writes += 1;
    },
    /** Test double. */
    get writes() {
      return writes;
    }
  };
};

/** One started source: where it ended up, read at `start`. */
type Started = {
  at: number;
  gain: number;
  panner: undefined | { max: number; position: number[] };
};

/** A fake context; `ended` runs a source's `onended`. */
const fake = () => {
  const started: Started[] = [];
  const sources: {
    disconnects: number;
    onended: (() => void) | null;
    stops: number;
  }[] = [];
  const made = { gains: 0, panners: 0, sources: 0 };
  const gains: Param[] = [];
  const panners: { distanceModel: string; positionY: Param }[] = [];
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
    ].map((name) => [name, param()])
  );
  /** A node with connections. */
  const node = () => {
    const out: unknown[] = [];

    return {
      /** Test double. */
      connect: (to: unknown) => {
        out.push(to);

        return to;
      },
      /** Test double. */
      disconnect: () => undefined,
      out
    };
  };
  const context = {
    /** Test double. */
    createBufferSource: () => {
      made.sources += 1;

      const record = {
        disconnects: 0,
        onended: null as (() => void) | null,
        stops: 0
      };
      const source = {
        ...node(),
        buffer: null,
        /** Test double. */
        disconnect: () => {
          record.disconnects += 1;
        },
        loop: false,
        /** Test double. */
        get onended() {
          return record.onended;
        },
        /** Test double. */
        set onended(next: (() => void) | null) {
          record.onended = next;
        },
        /** Records the chain downstream of the source. */
        start: (when: number) => {
          const first = source.out[0] as {
            gain?: Param;
            maxDistance?: number;
            out: unknown[];
            positionX?: Param;
            positionY?: Param;
            positionZ?: Param;
          };
          const isPanner = first.positionX !== undefined;
          const gain = isPanner
            ? (first.out[0] as { gain: Param })
            : (first as { gain: Param });

          started.push({
            at: when,
            gain: gain.gain.value,
            panner: isPanner
              ? {
                  max: first.maxDistance ?? 0,
                  position: [
                    first.positionX?.value ?? 0,
                    first.positionY?.value ?? 0,
                    first.positionZ?.value ?? 0
                  ]
                }
              : undefined
          });
        },
        /** Test double. */
        stop: () => {
          record.stops += 1;
        }
      };

      sources.push(record);

      return source;
    },
    /** Test double. */
    createGain: () => {
      made.gains += 1;

      const gain = param();
      gains.push(gain);
      return { ...node(), gain };
    },
    /** Test double. */
    createPanner: () => {
      made.panners += 1;

      const panner = {
        ...node(),
        distanceModel: '',
        maxDistance: 0,
        panningModel: '',
        positionX: param(),
        positionY: param(),
        positionZ: param(),
        refDistance: 0,
        rolloffFactor: 0
      };
      panners.push(panner);
      return panner;
    },
    currentTime: 10,
    /** Test double. */
    decodeAudioData: () => Promise.resolve({}),
    destination: {},
    listener
  } as unknown as AudioContext;

  return { context, gains, listener, made, panners, sources, started };
};

const FLAT: Sound = { isLooping: false, positional: false, volume: 0.5 };
const NEAR: Sound = {
  isLooping: false,
  maxDistance: 30,
  positional: true,
  referenceDistance: 10,
  volume: 0.8
};
const LOOP: Sound = { ...NEAR, isLooping: true };

/** A player over a fake context that already exists. */
const setup = () => {
  const audio = fake();
  const fetched: string[] = [];
  const player = createSoundPlayer({
    baseUrl: '/s/',
    /** Test double. */
    fetchSound: (url) => {
      fetched.push(url);

      return Promise.resolve(new ArrayBuffer(1));
    },
    source: {
      /** Test double. */
      context: () => audio.context
    }
  });

  return {
    ...audio,
    fetched,
    player,
    /** Lets the fake fetches and decodes settle. */
    settle: () => Bun.sleep(5)
  };
};

describe('createSoundPlayer', () => {
  test('a 2D sound plays through one gain at its volume, delayMs ahead on the context clock', async () => {
    const { player, settle, started } = setup();

    player.play('a.ogg', FLAT, 1000, undefined);
    await settle();
    expect(started).toEqual([{ at: 11, gain: 0.5, panner: undefined }]);
  });

  test('a 3D sound plays through a panner at the scene position with its max distance; at or beyond it the gain is 0', async () => {
    const { player, settle, started } = setup();

    // Torque (x, y, z) is scene (x, z, -y); the listener is at the origin.
    player.play('a.ogg', NEAR, 0, [3, 4, 5]);
    player.play('b.ogg', NEAR, 0, [30, 0, 0]);
    await settle();
    expect(started[0]).toEqual({
      at: 10,
      gain: 0.8,
      panner: { max: 30, position: [3, 5, -4] }
    });
    expect(started[1]?.gain).toBe(0);
  });

  test('a 3D sound with no position plays nothing', async () => {
    const { made, player, settle, started } = setup();

    player.play('a.ogg', NEAR, 0, undefined);
    await settle();
    expect(started).toHaveLength(0);
    expect(made.sources).toBe(0);
  });

  test('every file is fetched and decoded once however many sounds share it', async () => {
    const { fetched, player, settle } = setup();

    player.play('a.ogg', FLAT, 0, undefined);
    player.play('a.ogg', FLAT, 0, undefined);
    player.preload(['a.ogg', 'b.ogg']);
    await settle();
    expect(fetched).toEqual(['/s/a.ogg', '/s/b.ogg']);
  });

  test('the nodes of a sound that ended are reused by the next: no gain or panner is built, the source is detached', async () => {
    const { made, player, settle, sources } = setup();

    player.play('a.ogg', FLAT, 0, undefined);
    await settle();

    const built = { ...made };

    expect(player.stats().voices - player.stats().idleVoices).toBe(1);
    sources[0]?.onended?.();
    expect(sources[0]?.disconnects).toBe(1);
    expect(player.stats().idleVoices).toBe(player.stats().voices);
    player.play('b.ogg', FLAT, 0, undefined);
    await settle();
    expect(made.gains).toBe(built.gains);
    expect(made.panners).toBe(built.panners);
    expect(made.sources).toBe(built.sources + 1);
  });

  test('a start past the voice cap is dropped, never queued silently into the graph', async () => {
    const { player, settle, started } = setup();

    for (let index = 0; index < VOICE_CAP + 5; index += 1) {
      player.play('a.ogg', FLAT, 0, undefined);
    }

    await settle();
    expect(started).toHaveLength(VOICE_CAP);
  });

  test('a fixed 3D loop is silenced at its maximum distance each update and restored inside it, writing only changes', async () => {
    const { listener, player, settle, started } = setup();

    player.play('a.ogg', LOOP, 0, [100, 0, 0]);
    await settle();
    expect(started[0]?.gain).toBe(0);
    expect(player.stats().emitters).toBe(1);

    player.update();
    // Torque x 100 is scene x 100; move the listener beside it.
    player.listener.position[0] = 95;
    player.update();
    player.update();
    expect(listener.positionX?.value).toBe(95);
    expect(listener.positionX?.writes).toBe(2);
  });

  test('a tracked loop follows its object, goes silent with no place, and a stopped one leaves the graph and frees its voice', async () => {
    const { player, settle, sources, started } = setup();
    const stop = { stopped: false };
    let place: [number, number, number] | undefined = [1, 2, 3];

    player.trackLoop({
      delayMs: 128,
      file: 'a.ogg',
      name: 'x',
      /** Test double. */
      position: () => place,
      sound: LOOP,
      stop
    });
    // Asked before a context exists would wait; this one exists, so it starts once decoded.
    await settle();
    expect(started).toEqual([
      { at: 10.128, gain: 0.8, panner: { max: 30, position: [1, 3, -2] } }
    ]);
    expect(player.stats().tracked).toBe(1);

    place = undefined;
    player.update();
    place = [5, 6, 7];
    player.update();
    expect(player.stats().tracked).toBe(1);

    stop.stopped = true;
    player.update();
    expect(sources[0]?.stops).toBe(1);
    expect(sources[0]?.disconnects).toBe(1);
    expect(player.stats().tracked).toBe(0);
    expect(player.stats().idleVoices).toBe(player.stats().voices);
  });

  // T-554
  test('a tracked loop takes its distance model from its holder and writes the panner only when it changes', async () => {
    const { panners, player, settle } = setup();
    const model: { distance: 'inverse' | 'linear' } = { distance: 'linear' };
    let writes = 0;

    player.trackLoop({
      delayMs: 0,
      file: 'a.ogg',
      model,
      name: 'x',
      /** Test double. */
      position: () => [1, 2, 3],
      sound: LOOP
    });
    await settle();
    const panner = panners.find((item) => item.distanceModel !== '');
    expect(panner?.distanceModel).toBe('linear');

    if (panner === undefined) return;
    let current: string = panner.distanceModel;
    Object.defineProperty(panner, 'distanceModel', {
      /** Test double. */
      get: () => current,
      /** Test double. */
      set: (next: string) => {
        writes += 1;
        current = next;
      }
    });
    player.update();
    player.update();
    expect(writes).toBe(0);
    model.distance = 'inverse';
    player.update();
    player.update();
    expect(current).toBe('inverse');
    expect(writes).toBe(1);
  });

  // A sound with no holder keeps the original's model.
  test('a tracked loop without a holder is inverse', async () => {
    const { panners, player, settle } = setup();

    player.trackLoop({
      delayMs: 0,
      file: 'a.ogg',
      name: 'x',
      /** Test double. */
      position: () => [1, 2, 3],
      sound: LOOP
    });
    await settle();
    expect(
      panners.find((item) => item.distanceModel !== '')?.distanceModel
    ).toBe('inverse');
  });

  // T-387
  test('a fixed loop follows the listener across its maximum distance', async () => {
    const { gains, player, settle } = setup();

    player.play('fixed.ogg', LOOP, 0, [0, 0, 0]);
    await settle();
    player.listener.position[0] = 30;
    player.update();
    expect(gains.at(-1)?.value).toBe(0);
    player.listener.position[0] = 0;
    player.update();
    expect(gains.at(-1)?.value).toBe(0.8);
  });

  // T-387
  test('a tracked loop silences with no position, restores its volume, and follows height', async () => {
    const { gains, panners, player, settle } = setup();
    let position: [number, number, number] | undefined = [1, 2, 3];
    player.trackLoop({
      delayMs: 0,
      file: 'tracked.ogg',
      name: 'x',
      /** Test double. */
      position: () => position,
      sound: LOOP
    });
    await settle();
    player.update();
    position = undefined;
    player.update();
    expect(gains.at(-1)?.value).toBe(0);
    position = [4, 5, 6];
    player.update();
    expect(gains.at(-1)?.value).toBe(0.8);
    expect(panners.at(-1)?.positionY.value).toBe(6);
  });

  // T-387
  test('a tracked loop still decoding on disposal never starts', async () => {
    const { made, player, settle } = setup();
    player.trackLoop({
      delayMs: 0,
      file: 'pending.ogg',
      name: 'x',
      /** Test double. */
      position: () => [0, 0, 0],
      sound: LOOP
    });
    player.dispose();
    await settle();
    expect(made.sources).toBe(0);
  });

  // T-387
  test('disposal clears tracked loops from its statistics', async () => {
    const { player, settle } = setup();
    player.trackLoop({
      delayMs: 0,
      file: 'tracked.ogg',
      name: 'x',
      /** Test double. */
      position: () => [0, 0, 0],
      sound: LOOP
    });
    await settle();
    expect(player.stats().tracked).toBe(1);
    player.dispose();
    expect(player.stats().tracked).toBe(0);
  });

  // T-387
  test('a positional start writes the listener pose before any update', async () => {
    const { listener, player, settle } = setup();
    player.listener.position[0] = 12;
    player.play('positional.ogg', NEAR, 0, [0, 0, 0]);
    await settle();
    expect(listener.positionX?.value).toBe(12);
  });

  // T-387
  test('disposal forgets loops waiting for a context', async () => {
    const audio = fake();
    const current: { context: AudioContext | undefined } = {
      context: undefined
    };
    const fetched: string[] = [];
    const player = createSoundPlayer({
      baseUrl: '/',
      /** Test double. */
      fetchSound: (url) => {
        fetched.push(url);
        return Promise.resolve(new ArrayBuffer(1));
      },
      source: {
        /** Test double. */
        context: () => current.context
      }
    });
    player.trackLoop({
      delayMs: 0,
      file: 'waiting.ogg',
      name: 'x',
      /** Test double. */
      position: () => [0, 0, 0],
      sound: LOOP
    });
    player.dispose();
    current.context = audio.context;
    player.flushWaiting();
    await Bun.sleep(5);
    expect(fetched).toEqual([]);
  });

  test('a loop stopped before its file decodes never starts', async () => {
    const { player, settle, started } = setup();

    player.trackLoop({
      delayMs: 0,
      file: 'a.ogg',
      name: 'x',
      /** Test double. */
      position: () => [0, 0, 0],
      sound: LOOP,
      stop: { stopped: true }
    });
    await settle();
    expect(started).toHaveLength(0);
  });

  test('dispose stops every playing source, releases every voice and ignores what is still loading', async () => {
    const { player, settle, sources, started } = setup();

    player.play('a.ogg', LOOP, 0, [0, 0, 0]);
    player.play('b.ogg', FLAT, 0, undefined);
    await settle();
    player.dispose();
    expect(sources.map((source) => source.stops)).toEqual([1, 1]);
    expect(player.stats()).toEqual({
      emitters: 0,
      idleVoices: 0,
      tracked: 0,
      voices: 0
    });
    player.play('c.ogg', FLAT, 0, undefined);
    await settle();
    expect(started).toHaveLength(2);
  });
});

describe('render-kit/audio import zone', () => {
  test('no file imports from scenes/, renderer/ or the snapshot (the kit reads no sim state)', async () => {
    const offending: string[] = [];

    for await (const file of new Glob('*.ts').scan(import.meta.dir)) {
      if (file.endsWith('.test.ts')) {
        continue;
      }

      const text = await Bun.file(join(import.meta.dir, file)).text();

      for (const match of text.matchAll(
        /from\s+'([^']+)'|import\(\s*'([^']+)'/g
      )) {
        const specifier = match[1] ?? match[2] ?? '';

        if (
          /(^|\/)(renderer|scenes|snapshot)\b|snapshot\/types/.test(specifier)
        ) {
          offending.push(`${file}: ${specifier}`);
        }
      }
    }

    expect(offending).toEqual([]);
  });
});
