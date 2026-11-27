// spec: docs/specs/ui/gamepad.md#the-pad-reader
// The held-control repeat of the pad reader: the first press fires at once, the next after `delay`, then every
// `interval` (design section 4: 400 ms then 110 ms in menus; the match's fine aim uses 400 then 60). One instance keeps
// the state of many controls in typed arrays, so a poll allocates nothing.

/** What one step of a control gives. */
export const REPEAT = {
  /** Nothing new. */
  none: 0,
  /** Pressed on this step. */
  press: 1,
  /** Released on this step. */
  release: 2,
  /** Still held, and a repeat is due. */
  repeat: 3
} as const;

/** A step result. */
export type RepeatStep = (typeof REPEAT)[keyof typeof REPEAT];

/**
 * Creates the repeat state of `count` controls.
 * @param count how many controls
 * @returns `step`, which turns a control's held state at a time into an edge, and `clear`
 */
export const createRepeat = (count: number) => {
  const held = new Uint8Array(count);
  const next = new Float64Array(count);
  return {
    /** Forgets every held control (no release is reported). */
    clear: () => {
      held.fill(0);
    },
    /**
     * One control at one time.
     * @param control the control's index
     * @param down whether it is held now
     * @param now the time, ms
     * @param delay the first repeat after the press, ms
     * @param interval the later repeats, ms
     * @returns the edge
     */
    step: (
      control: number,
      down: boolean,
      now: number,
      delay: number,
      interval: number
    ): RepeatStep => {
      const was = held[control] === 1;
      if (down !== was) {
        held[control] = down ? 1 : 0;
        if (down) next[control] = now + delay;
        return down ? REPEAT.press : REPEAT.release;
      }
      if (!down) return REPEAT.none;
      const due = next[control] ?? 0;
      if (now < due) return REPEAT.none;
      // The next repeat keeps the cadence from the due time, unless the poll stalled past a whole interval.
      next[control] = now - due >= interval ? now + interval : due + interval;
      return REPEAT.repeat;
    }
  };
};
