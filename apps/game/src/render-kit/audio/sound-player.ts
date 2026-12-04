// The sound player (audio.md, "Scene"): fetches and decodes sound files once, starts them through pooled voices, keeps
// the looping emitters and the loops that follow a moving object, and silences a 3D one at its maximum distance. It
// knows no table, no snapshot and no scene: a scene hands it the file, the sound's final volume and distances, and
// where the source is (a `Position`, Torque coordinates).

import { createLogger } from '@botzin/log/logger';

import type { Triple } from './listener.ts';

import { toScene } from '../interpolation.ts';
import { createListenerBinding, isBeyondMaxAt } from './listener.ts';
import { createVoicePool, type VoicePool } from './voice-pool.ts';

const log = createLogger().scope('audio');

/** The audio source the player needs from the engine: the context once a gesture created it. */
export type ContextSource = {
  readonly context: () => AudioContext | undefined;
};

/** Loads one sound file's bytes; a failure is a value. */
export type FetchBytes = (url: string) => Promise<ArrayBuffer | Error>;

/** `fetch` of one URL as bytes. */
export const fetchBytes: FetchBytes = async (url) => {
  try {
    const response = await fetch(url);

    return response.ok
      ? await response.arrayBuffer()
      : new Error(`${url} answered ${String(response.status)}`);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
};

/** The PannerNode distance model of a sound: `inverse` (the original's) or `linear` (a fade to 0 at the maximum). */
export type DistanceModel = 'inverse' | 'linear';

/** The counts a restart check reads. */
export type PlayerStats = {
  readonly emitters: number;
  readonly idleVoices: number;
  readonly tracked: number;
  readonly voices: number;
};

/** How one sound plays: its final gain (every table factor already multiplied in) and, for a 3D one, its distances. */
export type Sound = Readonly<
  { isLooping: boolean; volume: number } & (
    | { maxDistance: number; positional: true; referenceDistance: number }
    | { positional: false }
  )
>;

/** What `createSoundPlayer` takes. */
export type SoundPlayerOptions = {
  /** The dev route of the sound files. */
  readonly baseUrl: string;
  readonly fetchSound?: FetchBytes;
  readonly source: ContextSource;
};

/** A looping 3D sound that follows a moving object. */
export type TrackedLoop = {
  /** Delay before it starts, ms. */
  readonly delayMs: number;
  readonly file: string;
  /** T-554: a holder the owner rewrites to change the loop's distance model live; `inverse` when absent. */
  readonly model?: { distance: DistanceModel };
  /** The profile's name, for the log line only. */
  readonly name: string;
  /** Where the source is now, in Torque coordinates; `undefined` while it has no place. */
  readonly position: () => Triple | undefined;
  readonly sound: Sound;
  /** Set to stop the loop; a loop stopped before its file decodes never starts. */
  readonly stop?: { stopped: boolean };
};

/** Creates a sound player on the engine's audio source. */
// spec: docs/specs/game/engine/audio.md#scene
export const createSoundPlayer = ({
  baseUrl,
  fetchSound = fetchBytes,
  source
}: SoundPlayerOptions) => {
  const active = new Map<GainNode, Sound>();
  const buffers = new Map<string, Promise<AudioBuffer | Error>>();
  const binding = createListenerBinding();
  const { listener } = binding;
  let disposed = false;
  let voices: undefined | VoicePool;
  let voicesOf: AudioContext | undefined;
  /** The fixed 3D loops' gains, for the per-tick silencing beyond the maximum distance. */
  const loops: {
    readonly gain: GainNode;
    readonly maxDistance: number;
    readonly position: Triple;
    /** The gain last written (`NaN` before the first), so an unchanged value is not set again. */
    shown: number;
    volume: number;
  }[] = [];
  /** The loops that follow something moving: the panner and gain are moved every tick. */
  const tracked: {
    readonly gain: GainNode;
    readonly handle: number;
    readonly maxDistance: number;
    readonly model: TrackedLoop['model'];
    readonly panner: PannerNode;
    /** The scene position last written (`NaN` before the first), so an unchanged value is not set again. */
    placed: [number, number, number];
    readonly position: () => Triple | undefined;
    shown: number;
    /** The distance model last written to the panner. */
    shownModel: DistanceModel;
    readonly source: AudioBufferSourceNode;
    readonly stop: TrackedLoop['stop'];
    volume: number;
  }[] = [];
  /** Moving loops asked for before the first gesture created the context. */
  const waiting: TrackedLoop[] = [];

  /** The pool of the context (made with the first sound). */
  const poolOf = (audio: AudioContext) => {
    if (voices === undefined || voicesOf !== audio) {
      voices?.dispose();
      voices = createVoicePool(audio);
      voicesOf = audio;
    }

    return voices;
  };

  /** Fetches and decodes one sound file once; every cue of the same file shares the buffer. */
  const load = (file: string, audio: AudioContext) => {
    const known = buffers.get(file);

    if (known !== undefined) {
      return known;
    }

    const pending = fetchSound(`${baseUrl}${file}`).then(async (bytes) => {
      if (bytes instanceof Error) {
        return bytes;
      }

      try {
        return await audio.decodeAudioData(bytes);
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    });

    buffers.set(file, pending);

    return pending;
  };

  /** Sets a panner from a Torque position and a sound's distances. */
  const aim = (
    panner: PannerNode,
    sound: Sound & { positional: true },
    x: number,
    y: number,
    z: number,
    model: DistanceModel = 'inverse'
  ) => {
    panner.distanceModel = model;
    panner.maxDistance = sound.maxDistance;
    panner.panningModel = 'equalpower';
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    panner.refDistance = sound.referenceDistance;
    panner.rolloffFactor = 1;
  };

  /** Starts a decoded buffer through a voice, `delayMs` from now. */
  const start = (
    audio: AudioContext,
    buffer: AudioBuffer,
    sound: Sound,
    delayMs: number,
    position: Triple | undefined
  ) => {
    // A 3D sound whose source is not in the snapshot has no place to sound from.
    if (sound.positional && position === undefined) {
      return;
    }

    const pool = poolOf(audio);
    const handle = pool.acquire();
    const voice = handle === undefined ? undefined : pool.get(handle);

    // The pool logged the drop: a sound past the cap is never silent about it.
    if (handle === undefined || voice === undefined) {
      return;
    }

    const { gain, panner } = voice;
    const node = audio.createBufferSource();
    active.set(gain, sound);
    const { volume } = sound;

    node.buffer = buffer;
    node.loop = sound.isLooping;
    gain.gain.value = volume;

    if (sound.positional && position !== undefined) {
      const [x, y, z] = toScene(position);

      aim(panner, sound, x, y, z);
      gain.gain.value = isBeyondMaxAt(listener, position, sound.maxDistance)
        ? 0
        : volume;
      node.connect(panner);
      binding.place(audio);

      if (sound.isLooping) {
        loops.push({
          gain,
          maxDistance: sound.maxDistance,
          position,
          shown: Number.NaN,
          volume
        });
      }
    } else {
      node.connect(gain);
    }

    voice.source = node;

    /** Gives the voice back when the sound ends. */
    node.onended = () => {
      if (voice.source !== node || disposed) {
        return;
      }

      active.delete(gain);
      node.disconnect();
      voice.source = undefined;
      pool.release(handle);
    };
    node.start(audio.currentTime + delayMs / 1000);
  };

  /** Starts a sound once its file is decoded; a failure is logged. */
  const play = (
    file: string,
    sound: Sound,
    delayMs: number,
    position: Triple | undefined,
    name?: string
  ) => {
    const audio = source.context();

    if (audio === undefined || disposed) {
      return;
    }

    // The sound starts when its buffer is decoded, ticks later, and a bot's `position` is a record the frame reader
    // rewrites in place (T-331): keep the place it was asked at. One array per sound, which is a game event.
    const at: Triple | undefined =
      position === undefined
        ? undefined
        : [position[0], position[1], position[2]];

    void load(file, audio).then((buffer) => {
      if (disposed) {
        return;
      }

      if (buffer instanceof Error) {
        log.warn(
          'sound not played',
          name === undefined
            ? { file, message: buffer.message }
            : { message: buffer.message, profile: name }
        );

        return;
      }

      start(audio, buffer, sound, delayMs, at);
    });
  };

  /** Starts a moving loop once its buffer is decoded, at the place `position()` gives now. */
  const startTracked = (audio: AudioContext, loop: TrackedLoop) => {
    void load(loop.file, audio).then((buffer) => {
      if (disposed) {
        return;
      }

      if (buffer instanceof Error) {
        log.warn('sound not played', {
          message: buffer.message,
          profile: loop.name
        });

        return;
      }

      const { sound } = loop;

      if (!sound.positional || loop.stop?.stopped === true) {
        return;
      }

      const pool = poolOf(audio);
      const handle = pool.acquire();
      const voice = handle === undefined ? undefined : pool.get(handle);

      if (handle === undefined || voice === undefined) {
        return;
      }

      const { gain, panner } = voice;
      const node = audio.createBufferSource();
      const [x, y, z] = toScene(loop.position() ?? [0, 0, 0]);

      node.buffer = buffer;
      node.loop = sound.isLooping;
      const distance = loop.model?.distance ?? 'inverse';

      aim(panner, sound, x, y, z, distance);
      active.set(gain, sound);
      gain.gain.value = sound.volume;
      node.connect(panner);
      voice.source = node;
      tracked.push({
        gain,
        handle,
        maxDistance: sound.maxDistance,
        model: loop.model,
        panner,
        placed: [Number.NaN, Number.NaN, Number.NaN],
        position: loop.position,
        shown: Number.NaN,
        shownModel: distance,
        source: node,
        stop: loop.stop,
        volume: sound.volume
      });
      node.start(audio.currentTime + loop.delayMs / 1000);
    });
  };

  return {
    /** Stops every sound, disconnects every node and forgets what was asked; the context is the engine's. */
    dispose: () => {
      disposed = true;
      active.clear();
      loops.length = 0;
      tracked.length = 0;
      waiting.length = 0;
      voices?.dispose();
      voices = undefined;
    },
    /** Starts the moving loops asked for before the context existed. */
    flushWaiting: () => {
      const audio = source.context();

      if (audio === undefined) {
        return;
      }

      for (const loop of waiting.splice(0)) {
        startTracked(audio, loop);
      }
    },
    listener,
    play,
    /** Decodes these files now, so a first start waits for nothing. */
    preload: (files: Iterable<string>) => {
      const audio = source.context();

      if (audio === undefined) {
        return;
      }

      for (const file of files) {
        void load(file, audio);
      }
    },
    /** The counts of voices and loops now, for the restart check. */
    stats: (): PlayerStats => ({
      emitters: loops.length,
      idleVoices: voices?.idle() ?? 0,
      tracked: tracked.length,
      voices: voices?.size() ?? 0
    }),
    /** Starts a loop that follows a moving object, or queues it until the first gesture creates the context. */
    trackLoop: (loop: TrackedLoop) => {
      if (disposed) {
        return;
      }

      const audio = source.context();

      if (audio === undefined) {
        waiting.push(loop);
      } else {
        startTracked(audio, loop);
      }
    },
    /** One tick: the listener's pose, the fixed loops' gating, the moving loops' stop and follow. */
    update: () => {
      const audio = source.context();

      if (audio === undefined) {
        return;
      }

      binding.place(audio);

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per tick (T-331)
      for (let index = 0; index < loops.length; index += 1) {
        const entry = loops[index];

        if (entry === undefined) {
          continue;
        }

        const { gain, maxDistance, position, volume } = entry;
        const target = isBeyondMaxAt(listener, position, maxDistance)
          ? 0
          : volume;

        if (entry.shown !== target) {
          entry.shown = target;
          gain.gain.value = target;
        }
      }

      // A stopped loop leaves the graph (`alxStop`); its voice goes back to the pool.
      for (let index = tracked.length - 1; index >= 0; index -= 1) {
        const loop = tracked[index];

        if (loop?.stop?.stopped === true && voices !== undefined) {
          const voice = voices.get(loop.handle);

          loop.source.onended = null;
          loop.source.stop();
          loop.source.disconnect();

          if (voice !== undefined) {
            voice.source = undefined;
          }

          active.delete(loop.gain);
          voices.release(loop.handle);
          tracked.splice(index, 1);
        }
      }

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per tick (T-331)
      for (let index = 0; index < tracked.length; index += 1) {
        const entry = tracked[index];

        if (entry === undefined) {
          continue;
        }

        const { gain, maxDistance, model, panner, placed, position, volume } =
          entry;
        const place = position();

        // T-554: written only when the owner changed it.
        if (model !== undefined && entry.shownModel !== model.distance) {
          entry.shownModel = model.distance;
          panner.distanceModel = model.distance;
        }

        if (place === undefined) {
          if (entry.shown !== 0) {
            entry.shown = 0;
            gain.gain.value = 0;
          }

          continue;
        }

        // `toScene`: Torque `(x, y, z)` is scene `(x, z, -y)`.
        if (placed[0] !== place[0]) {
          placed[0] = place[0];
          panner.positionX.value = place[0];
        }

        if (placed[1] !== place[2]) {
          placed[1] = place[2];
          panner.positionY.value = place[2];
        }

        if (placed[2] !== -place[1]) {
          placed[2] = -place[1];
          panner.positionZ.value = -place[1];
        }

        const target = isBeyondMaxAt(listener, place, maxDistance) ? 0 : volume;

        if (entry.shown !== target) {
          entry.shown = target;
          gain.gain.value = target;
        }
      }
    },
    /** Applies changed device gains while preserving distance-muted loops. */
    updateMix: () => {
      for (const [gain, sound] of active) gain.gain.value = sound.volume;
      for (const entry of [...loops, ...tracked]) {
        entry.volume = active.get(entry.gain)?.volume ?? 0;
        if (entry.shown === 0) entry.gain.gain.value = 0;
        entry.shown = entry.gain.gain.value;
      }
    }
  };
};
