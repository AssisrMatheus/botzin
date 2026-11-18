// The page's one `AudioContext` (audio.md, "Engine"): created on the first user gesture, because a context created
// earlier logs a warning and stays suspended; closed only by the engine's disposal, never by a scene. A scene asks
// for it with `onContext` and builds its own nodes on it.
//
// The master and channel volumes (`MASTER_VOLUME`, `CHANNEL_VOLUME`, `scenes/match/data/audio-table.ts`) stay folded
// into each sound's own gain node, as the match always played them: a node chain's product is what reaches the
// destination, and no gain node is shared between scenes.

/** The gestures that let a browser start audio. */
const UNLOCK_EVENTS = ['keydown', 'pointerdown'] as const;

/** What `createAudioContextSource` takes; everything is injected, so a test builds one without a browser. */
export type AudioContextSourceOptions = {
  /** The AudioContext factory; the browser's by default. */
  readonly createContext?: () => AudioContext;
  /** Where the unlocking gestures are heard. */
  readonly target?: EventTarget;
};

/** What a scene may do with the page's audio: read the context, wait for it, never close it. */
export type EngineAudio = {
  /** The context, or `undefined` before the first gesture. */
  readonly context: () => AudioContext | undefined;
  /** Closes the context once and stops listening (the engine's disposal only). */
  readonly dispose: () => void;
  /** Calls `listener` with the context: now when it exists, else on the first gesture; returns the unsubscribe. */
  readonly onContext: (listener: (audio: AudioContext) => void) => () => void;
};

/**
 * Creates the engine's audio source: no context until the first `keydown` or `pointerdown` on `target`, exactly one
 * on it, its gesture listeners removed afterwards.
 */
// spec: docs/specs/game/engine/audio.md#engine
export const createAudioContextSource = ({
  createContext = () => new AudioContext(),
  target = globalThis
}: AudioContextSourceOptions = {}): EngineAudio => {
  let context: AudioContext | undefined;
  let disposed = false;
  const waiting = new Set<(audio: AudioContext) => void>();

  /** Stops listening for the gesture. */
  const forget = () => {
    for (const name of UNLOCK_EVENTS) {
      target.removeEventListener(name, unlock);
    }
  };

  /** Creates the context inside a user gesture and tells every scene that asked. */
  const unlock = () => {
    if (context !== undefined || disposed) {
      return;
    }

    forget();

    const audio = createContext();

    context = audio;
    void audio.resume();

    for (const listener of [...waiting]) {
      listener(audio);
    }
  };

  for (const name of UNLOCK_EVENTS) {
    target.addEventListener(name, unlock);
  }

  return {
    /** The context, or `undefined` before the first gesture. */
    context: () => context,
    /** Closes the context once and stops listening; every later call does nothing. */
    dispose: () => {
      if (disposed) {
        return;
      }

      disposed = true;
      forget();
      waiting.clear();
      void context?.close();
    },
    /** Calls `listener` with the context: now when it exists, else when the first gesture creates it. */
    onContext: (listener) => {
      if (disposed) {
        return () => undefined;
      }

      if (context !== undefined) {
        listener(context);

        return () => undefined;
      }

      waiting.add(listener);

      return () => {
        waiting.delete(listener);
      };
    }
  };
};
