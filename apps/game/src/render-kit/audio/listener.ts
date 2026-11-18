// The listener binding (audio.md, "Scene"): where the listener stands and faces in scene coordinates, the distance test
// that silences a 3D source at its maximum distance, and the write of the pose to the context's `AudioListener`.
// The scene decides where the listener is (from a camera rig or the entity the sim follows) and writes it into the
// movable listener; nothing here reads a snapshot.

/** A listener whose arrays are rewritten in place each tick (T-331), so the scene makes none. */
export type MovableListener = {
  forward: [number, number, number];
  position: [number, number, number];
};

/** A point or direction in scene coordinates, or Torque's for the functions that say so. */
export type Triple = readonly [number, number, number];

/** A new movable listener at the origin facing scene -Z, where Torque's +Y points (yaw 0). */
export const createListener = (): MovableListener => ({
  forward: [0, 0, -1],
  position: [0, 0, 0]
});

/**
 * Whether a 3D source is inaudible: at or beyond `maxDistance` its gain is 0 (`alxUpdateMaxDistance`,
 * `tge:audio/audio.cc:2020-2043`, run because the game sets `$pref::Audio::forceMaxDistanceUpdate = 1`,
 * `script:base/client/defaults.cs:49`). `position` is Torque's; `toScene` is inline, so no tuple is made and no distance
 * is returned as a heap number. Inside the maximum the attenuation is OpenAL's inverse-distance model with the source's
 * `referenceDistance` and rolloff 1 (`alDistanceModel(AL_INVERSE_DISTANCE)`, `audio.cc:2429`), which the PannerNode's
 * `inverse` model reproduces (`HYPOTHESIS`: with the distance clamped at the reference distance).
 */
export const isBeyondMaxAt = (
  listener: MovableListener,
  position: Triple,
  maxDistance: number
) => {
  const x = position[0] - listener.position[0];
  const y = position[2] - listener.position[1];
  const z = -position[1] - listener.position[2];

  return Math.sqrt(x * x + y * y + z * z) >= maxDistance;
};

/** The binding of a listener to a context: writes the pose, and only what changed. */
export type ListenerBinding = {
  readonly listener: MovableListener;
  /** Writes the listener's pose to the context's `AudioListener` params. */
  readonly place: (audio: AudioContext) => void;
};

/** Binds a new movable listener to whichever context `place` is given. */
export const createListenerBinding = (): ListenerBinding => {
  const listener = createListener();
  /**
   * The pose last written to the context, so an unchanged value is not written again. Every cell starts `NaN`: the
   * context outlives a scene (audio.md, "Engine"), so a new binding cannot assume the pose a previous scene left is the
   * origin one.
   */
  const written = [
    Number.NaN,
    Number.NaN,
    Number.NaN,
    Number.NaN,
    Number.NaN,
    Number.NaN
  ];
  let upSet = false;

  return {
    listener,
    /** Writes the pose to Web Audio's `AudioListener` params. */
    place: (audio) => {
      const { forward, position } = listener;
      const param = audio.listener;

      if (written[0] !== position[0]) {
        written[0] = position[0];
        param.positionX.value = written[0];
      }

      if (written[1] !== position[1]) {
        written[1] = position[1];
        param.positionY.value = written[1];
      }

      if (written[2] !== position[2]) {
        written[2] = position[2];
        param.positionZ.value = written[2];
      }

      if (written[3] !== forward[0]) {
        written[3] = forward[0];
        param.forwardX.value = written[3];
      }

      if (written[4] !== forward[1]) {
        written[4] = forward[1];
        param.forwardY.value = written[4];
      }

      if (written[5] !== forward[2]) {
        written[5] = forward[2];
        param.forwardZ.value = written[5];
      }

      // The up vector never changes: set once with the first pose.
      if (!upSet) {
        upSet = true;
        param.upX.value = 0;
        param.upY.value = 1;
        param.upZ.value = 0;
      }
    }
  };
};
