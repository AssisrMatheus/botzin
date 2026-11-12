// The match's sound (T-079): Web Audio, driven only by the events and the camera entity of the snapshots the simulation
// writes. It holds no game rule (INV-STRUCTURE-005): which sound an event starts, and how (3D or 2D, volume, looping,
// distances), is `audio-table.ts`, the original's data with its citations. Positional sounds go through a PannerNode.
//
// Browsers refuse audio before a user gesture, and a context created before one logs a console warning, so the context
// is created on the first `pointerdown` or `keydown` (the match starts with the trigger key); events before then are
// not heard, as they would not be by any browser.
//
// The mission's ambient `AudioEmitter` loops and its music track (T-080, `ambient-table.ts`) start at the same moment:
// the emitters at once, the music after the original's 3 s `schedule` counted from the player's creation. A 3D emitter is
// kept so every tick can silence it at or beyond its maximum distance, as `alxUpdateMaxDistance` does.
import type { EntityView, Vec3 } from '@botzin/snapshot/types';

import { createLogger } from '@botzin/log/logger';

import type { WaterVolume } from '../effects/water-volume.ts';
import type { TickReport } from '../match/match-driver.ts';
import type { Cue, Description } from './audio-table.ts';
import type { Listener } from './listener.ts';
import type { MissionSounds } from './mission-audio.ts';
import type {
  LoopSlot,
  PlayerSoundSlots,
  ProfileName,
  WaterSoundSink
} from './water-sounds.ts';

import { toScene } from '../match/interpolation.ts';
import {
  CHANNEL_VOLUME,
  cuesFor,
  DESCRIPTIONS,
  MASTER_VOLUME,
  PROFILES
} from './audio-table.ts';
import { createFootstepTracker } from './footsteps.ts';
import {
  distanceTo,
  isBeyondMax,
  listenerOf,
  ORIGIN_LISTENER
} from './listener.ts';
import { createWaterSounds } from './water-sounds.ts';

const log = createLogger().scope('audio');

/** The dev route of the sounds (`astro.config.mjs`); the whole route exists only in the dev server (INV-ORIGINALS-002). */
export const SOUND_BASE = '/__dev/sound/';

/** The gestures that let a browser start audio. */
const UNLOCK_EVENTS = ['keydown', 'pointerdown'] as const;

/** Loads one sound file's bytes; a failure is a value. */
export type FetchBytes = (url: string) => Promise<ArrayBuffer | Error>;

/** `fetch` of one URL as bytes. */
const fetchBytes: FetchBytes = async (url) => {
  try {
    const response = await fetch(url);

    return response.ok
      ? await response.arrayBuffer()
      : new Error(`${url} answered ${String(response.status)}`);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
};

/** A looping 3D sound that follows a moving object (`ShapeBase::playAudio` on an `Actor`, `script:base/server/fxdata.cs:2412`). */
export type TrackedLoop = {
  /** Delay before it starts, ms (the movie reaches the script key after this long). */
  readonly delayMs: number;
  /** Where the source is now, in Torque coordinates; `undefined` while it has no place. */
  readonly position: () => undefined | Vec3;
  readonly profile: keyof typeof PROFILES;
  /** Set to stop the loop (`alxStop`); a loop stopped before its file decodes never starts. */
  readonly stop?: { stopped: boolean };
};

/** Creates the match's sound player. */
export const createMatchAudio = ({
  baseUrl = SOUND_BASE,
  createContext = () => new AudioContext(),
  fetchSound = fetchBytes,
  mission = null,
  now = () => performance.now(),
  shapeSounds,
  target = globalThis,
  water = null
}: {
  readonly baseUrl?: string;
  /** The AudioContext factory; the browser's by default. */
  readonly createContext?: () => AudioContext;
  readonly fetchSound?: FetchBytes;
  /** The mission's emitters and music, read from the content pack (`mission-audio.ts`); `null` for none. */
  readonly mission?: MissionSounds | null;
  /** A millisecond clock, for the music's 3 s delay. */
  readonly now?: () => number;
  /** The bot datablocks' sound slots (`water-sounds.ts` `SHAPE_SOUNDS` by default). */
  readonly shapeSounds?: Readonly<Record<string, PlayerSoundSlots>>;
  /** Where the unlocking gestures are heard. */
  readonly target?: EventTarget;
  /** The mission's water block for the bots' water sounds (T-187); `null` (none) by default. */
  readonly water?: null | WaterVolume;
} = {}) => {
  const buffers = new Map<string, Promise<AudioBuffer | Error>>();
  let context: AudioContext | undefined;
  let listener: Listener = ORIGIN_LISTENER;
  let disposed = false;
  const created = now();
  /** The foot triggers of every bot's action thread (T-142). */
  const footsteps = createFootstepTracker();
  /** The water rules of every bot: the footstep's profile, splash, exit and the underwater loops (T-187). */
  const waterSounds = createWaterSounds(
    shapeSounds === undefined ? { water } : { shapeSounds, water }
  );
  /** The bots' running loops (`mMoveBubbleHandle`, `mWaterBreathHandle`), by `<id>:<slot>`. */
  const botLoops = new Map<string, { stopped: boolean }>();
  /** The bots of the latest snapshot, for the loops that follow them. */
  const seen = new Map<number, EntityView>();
  const missionAudio = mission ?? undefined;
  /** The 3D emitters' gain nodes, for the per-tick silencing beyond the maximum distance. */
  const loops: {
    readonly gain: GainNode;
    readonly maxDistance: number;
    readonly position: Vec3;
    readonly volume: number;
  }[] = [];

  /** The loops that follow something moving (the blimp's engines): the panner and gain are moved every tick. */
  const tracked: {
    readonly gain: GainNode;
    readonly maxDistance: number;
    readonly panner: PannerNode;
    readonly position: () => undefined | Vec3;
    readonly source: AudioBufferSourceNode;
    readonly stop: TrackedLoop['stop'];
    readonly volume: number;
  }[] = [];
  /** Moving loops asked for before the first gesture created the context. */
  const waiting: TrackedLoop[] = [];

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

  /** Writes the listener's pose to the context (Web Audio's `AudioListener` params). */
  const placeListener = (audio: AudioContext) => {
    const { forward, position } = listener;

    audio.listener.positionX.value = position[0];
    audio.listener.positionY.value = position[1];
    audio.listener.positionZ.value = position[2];
    audio.listener.forwardX.value = forward[0];
    audio.listener.forwardY.value = forward[1];
    audio.listener.forwardZ.value = forward[2];
    audio.listener.upX.value = 0;
    audio.listener.upY.value = 1;
    audio.listener.upZ.value = 0;
  };

  /** Starts a decoded buffer through a description's graph, `delayMs` from now. */
  const start = (
    audio: AudioContext,
    buffer: AudioBuffer,
    description: Description,
    delayMs: number,
    position: undefined | Vec3
  ) => {
    // A 3D sound whose source is not in the snapshot has no place to sound from.
    if (description.positional && position === undefined) {
      return;
    }

    const gain = audio.createGain();
    const source = audio.createBufferSource();
    const volume =
      description.volume * CHANNEL_VOLUME[description.channel] * MASTER_VOLUME;

    source.buffer = buffer;
    source.loop = description.isLooping;
    gain.gain.value = volume;
    gain.connect(audio.destination);

    if (description.positional && position !== undefined) {
      const panner = audio.createPanner();
      const [x, y, z] = toScene(position);

      panner.distanceModel = 'inverse';
      panner.maxDistance = description.maxDistance;
      panner.panningModel = 'equalpower';
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
      panner.refDistance = description.referenceDistance;
      panner.rolloffFactor = 1;
      gain.gain.value = isBeyondMax(
        distanceTo(listener, position),
        description.maxDistance
      )
        ? 0
        : volume;
      source.connect(panner);
      panner.connect(gain);
      placeListener(audio);

      if (description.isLooping) {
        loops.push({
          gain,
          maxDistance: description.maxDistance,
          position,
          volume
        });
      }
    } else {
      source.connect(gain);
    }

    /** Releases the graph's nodes when the sound ends. */
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };
    source.start(audio.currentTime + delayMs / 1000);
  };

  /** Plays one profile, once its buffer is decoded, `delayMs` from now. */
  const playProfile = (
    audio: AudioContext,
    profile: ProfileName,
    delayMs: number,
    position: undefined | Vec3
  ) => {
    void load(PROFILES[profile].file, audio).then((buffer) => {
      if (disposed) {
        return;
      }

      if (buffer instanceof Error) {
        log.warn('sound not played', { message: buffer.message, profile });

        return;
      }

      start(
        audio,
        buffer,
        DESCRIPTIONS[PROFILES[profile].description],
        delayMs,
        position
      );
    });
  };

  /** Plays one cue, once its buffer is decoded. */
  const play = (audio: AudioContext, cue: Cue, position: undefined | Vec3) => {
    playProfile(audio, cue.profile, cue.delayMs, position);
  };

  /** Starts a mission sound (an emitter's loop or the music) once its file is decoded; a failure is logged. */
  const playFile = (
    audio: AudioContext,
    file: string,
    description: Description,
    delayMs: number,
    position: undefined | Vec3
  ) => {
    void load(file, audio).then((buffer) => {
      if (disposed) {
        return;
      }

      if (buffer instanceof Error) {
        log.warn('sound not played', { file, message: buffer.message });

        return;
      }

      start(audio, buffer, description, delayMs, position);
    });
  };

  /** Starts a moving loop once its buffer is decoded, at the place `position()` gives now. */
  const startTracked = (audio: AudioContext, loop: TrackedLoop) => {
    const profile = PROFILES[loop.profile];

    void load(profile.file, audio).then((buffer) => {
      const description = DESCRIPTIONS[profile.description];

      if (disposed) {
        return;
      }

      if (buffer instanceof Error) {
        log.warn('sound not played', {
          message: buffer.message,
          profile: loop.profile
        });

        return;
      }

      if (!description.positional || loop.stop?.stopped === true) {
        return;
      }

      const gain = audio.createGain();
      const panner = audio.createPanner();
      const source = audio.createBufferSource();
      const volume =
        description.volume *
        CHANNEL_VOLUME[description.channel] *
        MASTER_VOLUME;
      const [x, y, z] = toScene(loop.position() ?? [0, 0, 0]);

      source.buffer = buffer;
      source.loop = description.isLooping;
      panner.distanceModel = 'inverse';
      panner.maxDistance = description.maxDistance;
      panner.panningModel = 'equalpower';
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
      panner.refDistance = description.referenceDistance;
      panner.rolloffFactor = 1;
      gain.gain.value = volume;
      source.connect(panner);
      panner.connect(gain);
      gain.connect(audio.destination);
      tracked.push({
        gain,
        maxDistance: description.maxDistance,
        panner,
        position: loop.position,
        source,
        stop: loop.stop,
        volume
      });
      source.start(audio.currentTime + loop.delayMs / 1000);
    });
  };

  /** Starts the mission's emitters and music; the music waits out what is left of the original's 3 s delay. */
  const startMission = (audio: AudioContext) => {
    if (missionAudio === undefined) {
      return;
    }

    for (const emitter of missionAudio.emitters) {
      playFile(audio, emitter.file, emitter.description, 0, emitter.position);
    }

    if (missionAudio.music === undefined) {
      return;
    }

    const { delayMs, description, file } = missionAudio.music;

    playFile(
      audio,
      file,
      description,
      Math.max(0, delayMs - (now() - created)),
      undefined
    );
  };

  /** Creates the context inside a user gesture and decodes every sound the table names. */
  const unlock = () => {
    if (context !== undefined || disposed) {
      return;
    }

    for (const name of UNLOCK_EVENTS) {
      target.removeEventListener(name, unlock);
    }

    const audio = createContext();

    context = audio;
    void audio.resume();

    for (const { file } of Object.values(PROFILES)) {
      void load(file, audio);
    }

    startMission(audio);

    for (const loop of waiting.splice(0)) {
      startTracked(audio, loop);
    }
  };

  for (const name of UNLOCK_EVENTS) {
    target.addEventListener(name, unlock);
  }

  /** Where the bots' footsteps and water sounds go: heard only once the context exists. */
  const sink: WaterSoundSink = {
    /** A one-shot sound at the bot. */
    play: (profile, bot) => {
      if (context !== undefined) {
        playProfile(context, profile, 0, bot.curr.position);
      }
    },
    /** A loop that follows the bot until stopped. */
    startLoop: (botId, slot, profile) => {
      const stop = { stopped: false };

      botLoops.set(`${String(botId)}:${slot}`, stop);
      trackLoop({
        delayMs: 0,
        /** The bot's place in the latest snapshot (`alxSourceMatrixF` every frame). */
        position: () => seen.get(botId)?.curr.position,
        profile,
        stop
      });
    },
    /** `alxStop` of the bot's loop. */
    stopLoop: (botId, slot: LoopSlot) => {
      const key = `${String(botId)}:${slot}`;
      const stop = botLoops.get(key);

      if (stop !== undefined) {
        stop.stopped = true;
        botLoops.delete(key);
      }
    }
  };

  /** Moves the listener to the snapshot's camera entity, then starts the cues of the tick's fresh events. */
  const handleTick = ({ events, snapshot }: TickReport) => {
    listener = listenerOf(snapshot, listener);

    // The footstep and water bookkeeping runs every tick, heard or not, as the engine's does (it needs the history).
    // The footsteps come first: the thread advances before the tick's script events run (`updateActionThread`).
    const bots = snapshot.entities.filter((entity) => entity.kind === 'bot');
    const ids = new Set(bots.map((bot) => bot.id));

    seen.clear();

    for (const bot of bots) {
      seen.set(bot.id, bot);
      waterSounds.step(
        bot,
        footsteps.step(bot.id, bot.bodySequence, bot.bodyPosition),
        sink
      );
    }

    footsteps.keepOnly(ids);
    waterSounds.keepOnly(ids, sink);

    if (context === undefined) {
      return;
    }

    placeListener(context);

    for (const { gain, maxDistance, position, volume } of loops) {
      gain.gain.value = isBeyondMax(distanceTo(listener, position), maxDistance)
        ? 0
        : volume;
    }

    // A stopped loop leaves the graph (`alxStop`).
    for (let index = tracked.length - 1; index >= 0; index -= 1) {
      const loop = tracked[index];

      if (loop?.stop?.stopped === true) {
        loop.source.stop();
        loop.source.disconnect();
        loop.panner.disconnect();
        loop.gain.disconnect();
        tracked.splice(index, 1);
      }
    }

    for (const { gain, maxDistance, panner, position, volume } of tracked) {
      const place = position();

      if (place === undefined) {
        gain.gain.value = 0;
        continue;
      }

      const [x, y, z] = toScene(place);

      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
      gain.gain.value = isBeyondMax(distanceTo(listener, place), maxDistance)
        ? 0
        : volume;
    }

    for (const { event } of events) {
      for (const cue of cuesFor(event)) {
        const bot =
          cue.anchor === 'bot' && 'botId' in event
            ? snapshot.entities.find((entity) => entity.id === event.botId)
            : undefined;
        const position =
          cue.anchor === 'explosion' && 'position' in event
            ? event.position
            : bot?.curr.position;

        play(context, cue, position);
      }
    }
  };

  /**
   * Plays one profile once, `delaySeconds` from now, at a Torque point (the thunder, T-203: `alxPlay(profile, &transform)`
   * at the strike's x and y with z 0, `bin:0x502690`). Heard only once a gesture has created the context; a name the
   * table lacks is ignored.
   */
  const playOneShot = (
    profile: string,
    delaySeconds: number,
    position: Vec3
  ) => {
    if (context !== undefined && !disposed && profile in PROFILES) {
      playProfile(
        context,
        profile as ProfileName,
        Math.max(0, delaySeconds) * 1000,
        position
      );
    }
  };

  /** Stops listening for gestures and closes the context; sounds still loading are dropped. */
  const dispose = () => {
    disposed = true;

    for (const name of UNLOCK_EVENTS) {
      target.removeEventListener(name, unlock);
    }

    void context?.close();
  };

  /** Starts a loop that follows a moving object, or queues it until the first gesture creates the context. */
  const trackLoop = (loop: TrackedLoop) => {
    if (disposed) {
      return;
    }

    if (context === undefined) {
      waiting.push(loop);
    } else {
      startTracked(context, loop);
    }
  };

  /** The loops the graph holds now, for the restart check (T-220): fixed emitters, tracked loops and the bots' stop tokens. */
  const stats = () => ({
    botLoops: botLoops.size,
    emitters: loops.length,
    tracked: tracked.length
  });

  return { dispose, handleTick, playOneShot, stats, trackLoop };
};
