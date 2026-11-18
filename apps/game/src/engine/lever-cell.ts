// A lever binding over one key of a state object: the registry holds no value of its own, so a module exposes its
// tunable record and each lever reads and writes one key of it (docs/architecture/levers.md, "As built").

/** A binding over one key of a state object. */
// spec: docs/specs/game/engine/scene-levers.md#rules
export const cell = <T extends object, K extends keyof T>(state: T, key: K) => {
  /** Reads the key. */
  const read = () => state[key];
  /** Writes the key. */
  const write = (value: T[K]) => {
    state[key] = value;
  };

  return { read, write };
};
