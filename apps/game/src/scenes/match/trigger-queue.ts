// spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
// spec: docs/specs/game/engine/audio.md#scene
/**
 * One trigger: a record created once with every field a double or a small integer, never `undefined`, so reading a field needs
 * no `??` (which boxes a typed-array double in the lower tiers, `docs/research/hud-allocation.md` "Two more cases (T-340)").
 */
export type TriggerSlot = {
  a: number;
  b: number;
  c: number;
  index: number;
  kind: number;
  x: number;
  y: number;
  z: number;
};

/** A preallocated FIFO of trigger records. The consumer reads each slot synchronously. */
export const createTriggerQueue = (
  capacity: number,
  onDrop: () => void,
  consume: (slot: TriggerSlot) => void
) => {
  const slots = Array.from({ length: capacity }, (): TriggerSlot => ({
    a: 0.5,
    b: 0.5,
    c: 0.5,
    index: 0,
    kind: 0,
    x: 0.5,
    y: 0.5,
    z: 0.5
  }));
  let count = 0;
  let dropped = 0;
  let disposed = false;

  /** Writes a trigger in place; a full or disposed queue drops it. */
  /**
   * Takes the next slot for the caller to fill in place (every field), or `undefined` when the queue is full or disposed. Stores
   * into the slot box nothing, where passing eight doubles to a call does (T-331).
   */
  const reserve = () => {
    if (disposed) return undefined;
    if (count === capacity) {
      dropped += 1;
      if (dropped === 1) onDrop();
      return undefined;
    }
    const slot = slots[count];
    if (slot !== undefined) count += 1;

    return slot;
  };

  /** Writes a trigger in place; a full or disposed queue drops it. */
  const push = (
    kind: number,
    index: number,
    x: number,
    y: number,
    z: number,
    a: number,
    b: number,
    c: number
  ) => {
    const slot = reserve();
    if (slot === undefined) return;
    slot.kind = kind;
    slot.index = index;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.a = a;
    slot.b = b;
    slot.c = c;
  };

  /** Consumes slots in insertion order and empties the queue. */
  const drain = () => {
    for (let at = 0; at < count; at += 1) {
      const slot = slots[at];
      if (slot !== undefined) consume(slot);
    }
    count = 0;
  };

  /** Discards queued work and rejects future writes. */
  const dispose = () => {
    disposed = true;
    count = 0;
  };

  return {
    /** Discards pending work on a scene reset. */
    clear: () => {
      count = 0;
    },
    dispose,
    drain,
    /** Returns the number of dropped triggers. */
    dropped: () => dropped,
    push,
    reserve,
    /** Returns the number of pending triggers. */
    size: () => count
  };
};
