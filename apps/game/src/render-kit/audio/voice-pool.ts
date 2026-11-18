// The voice pool (audio.md, "Scene"; pools.md): a gain node and its panner, kept connected as `panner -> gain ->
// destination`, reused after a sound ends. A source node is one-shot in Web Audio and is created for each start, so it
// is not pooled. A 2D sound connects its source to the gain; a 3D one to the panner.

import { createLogger } from '@botzin/log/logger';

import { createPool, type PoolHandle } from '../pools/object-pool.ts';

const log = createLogger().scope('audio');

/** The nodes one sound plays through. */
export type Voice = {
  readonly gain: GainNode;
  readonly panner: PannerNode;
  /** The source playing through this voice now, or `undefined` while it is idle. */
  source: AudioBufferSourceNode | undefined;
};

/**
 * The most sounds the match plays at once is far under this: the world's 8 emitters, the blimp and a few
 * footsteps and explosions (`HYPOTHESIS`: measured by `stats()` in a match, never above a dozen). A start past it is
 * logged and dropped.
 */
export const VOICE_CAP = 64;
/** Voices built when the pool is made, so the usual peak builds nothing later. */
export const VOICES_UP_FRONT = 16;

/** A pool of voices on one context. */
export type VoicePool = {
  /** Takes an idle voice or builds one; `undefined` (and a log line) when `VOICE_CAP` voices are out. */
  readonly acquire: () => PoolHandle | undefined;
  /** Stops and disconnects every voice, idle or out. */
  readonly dispose: () => void;
  readonly get: (handle: PoolHandle) => undefined | Voice;
  /** Idle, out and built counts, for the restart check. */
  readonly idle: () => number;
  readonly out: () => number;
  /** Gives a voice back: its source is detached and the nodes wait for the next sound. */
  readonly release: (handle: PoolHandle) => void;
  readonly size: () => number;
};

/** Stops and disconnects whatever a voice plays and its nodes. */
const retire = (voice: Voice) => {
  const { source } = voice;

  if (source !== undefined) {
    source.onended = null;
    source.stop();
    source.disconnect();
    voice.source = undefined;
  }

  voice.panner.disconnect();
  voice.gain.disconnect();
};

/** Makes a pool of voices on `audio`. */
// spec: docs/specs/game/engine/audio.md#scene
export const createVoicePool = (
  audio: AudioContext,
  cap = VOICE_CAP,
  warn: (title: string, ...data: unknown[]) => void = log.warn
): VoicePool => {
  const pool = createPool<Voice>({
    /** Builds the nodes and connects them for good. */
    create: () => {
      const gain = audio.createGain();
      const panner = audio.createPanner();

      panner.connect(gain);
      gain.connect(audio.destination);

      return { gain, panner, source: undefined };
    },
    dispose: retire,
    /** Logs the pool's growth past its up-front size. */
    log: (message) => {
      warn(message);
    },
    name: 'audio voices',
    /** The next start writes every parameter it uses; a voice keeps its connections. */
    reset: (voice) => {
      voice.source = undefined;
    },
    size: VOICES_UP_FRONT
  });

  return {
    /** Takes a voice, or logs and returns nothing at the cap. */
    acquire: () => {
      if (pool.out() >= cap) {
        warn('sound dropped: every voice is playing', { cap });

        return undefined;
      }

      return pool.acquire();
    },
    dispose: pool.dispose,
    get: pool.get,
    idle: pool.idle,
    out: pool.out,
    release: pool.release,
    size: pool.size
  };
};
