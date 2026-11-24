// A bot's footstep sounds (T-142). They are not a game event: the original's client plays one when the bot's action thread
// passes a foot trigger of the running sequence (stock `Player::updateActionThread`, `tge:game/player.cc:2062-2150`, the
// triggers `TSThread::animateTriggers` and `activateTriggers`, `tge:ts/tsThread.cc:220-300`). The simulation already
// owns the action thread (sequence and position in every snapshot, T-149), so this module only replays the engine's
// trigger bookkeeping over those two numbers and names the step; the sound itself is `FootLightHardSound` in
// `audio-table.ts`. It holds no game rule (INV-STRUCTURE-005).

/** Which foot a step was. */
export type Foot = 'left' | 'right';

/** One foot trigger of a sequence: `Trigger { state, pos }` (`tge:ts/tsShape.h:226-235`). */
export type FootTrigger = {
  /** `StateOn`: the trigger turns the state on; otherwise off. */
  readonly on: boolean;
  /** Position inside the sequence, 0 to 1. */
  readonly pos: number;
  /** The state number: 1 is the left foot, 2 the right (`Player::updateActionThread`'s `getTriggerState(1)` and `(2)`). */
  readonly state: 1 | 2;
};

/** `TSShape::Trigger::StateOn` (`tge:ts/tsShape.h:229`), bit 31. */
export const STATE_ON = 0x80000000;
/** `TSShape::Trigger::StateMask` (`tge:ts/tsShape.h:231`), `BIT(30) - 1`. */
export const STATE_MASK = 0x3fffffff;

/** Shorthand for a table row. */
const trigger = (pos: number, state: 1 | 2, on: boolean): FootTrigger => ({
  on,
  pos,
  state
});

/**
 * The triggers of the `Bot01` sequences that have any, by sequence index (`BOT01_SEQUENCES` in `body-animation.ts`:
 * 2 `run`, 3 `back`, 4 `strafeL`, 5 `strafeR`), read from the DSQ sequence records by `tooling/dts-to-gltf`
 * (`extras.dts.triggers` of `work/converted/data/shapes/player/bot01/player.glb`, from `player_run.dsq` and the
 * others `base/data/shapes/player/bot01/player.cs:2-28` names). The raw words are `0x40000001` (state 1 off),
 * `0x40000002`, `0xC0000001` (state 1 on) and `0xC0000002` (`StateOn` and `InvertOnReverse`, bit 30, state 2 on);
 * `footsteps.test.ts` decodes the glb and compares when it exists. Every other sequence has none.
 */
export const FOOT_TRIGGERS: Readonly<Record<number, readonly FootTrigger[]>> = {
  2: [
    trigger(0, 1, false),
    trigger(0.023809509351849556, 2, true),
    trigger(0.4761901795864105, 2, false),
    trigger(0.5714281797409058, 1, true)
  ],
  3: [
    trigger(0, 1, false),
    trigger(0.012658222578465939, 2, false),
    trigger(0.13924045860767365, 2, true),
    trigger(0.2911391258239746, 1, false),
    trigger(0.3924049139022827, 1, true),
    trigger(0.4810124635696411, 2, false),
    trigger(0.6329111456871033, 2, true),
    trigger(0.8734173774719238, 1, true)
  ],
  4: [
    trigger(0, 2, true),
    trigger(0.03999995067715645, 1, true),
    trigger(0.2399996966123581, 1, false),
    trigger(0.5999992489814758, 2, false),
    trigger(0.7199991345405579, 1, true)
  ],
  5: [
    trigger(0, 2, true),
    trigger(0.03999995067715645, 1, true),
    trigger(0.11999984830617905, 2, false),
    trigger(0.3199996054172516, 1, false),
    trigger(0.43999946117401123, 2, true),
    trigger(0.9599987864494324, 1, true)
  ]
};

/** The state bit of a state number (`setTriggerStateBit`'s `BIT(state - 1)` form: states 1 and 2 are bits 0 and 1). */
const bitOf = (state: 1 | 2) => (state === 1 ? 1 : 2);

/** The `[from, to)` range of the next `activate`: doubles passed as arguments would be heap numbers when the call is not inlined (T-331). */
const range = new Float64Array(2);

/**
 * Applies the triggers whose position is in `[from, to)`, in order, to the state bits
 * (`TSThread::activateTriggers`: the triggers from the first at or after `a` up to, not including, the first at or after `b`).
 */
const activate = (triggers: readonly FootTrigger[], bits: number) => {
  const from = range[0] ?? 0;
  const to = range[1] ?? 0;
  let next = bits;

  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the tick path (T-331)
  for (let index = 0; index < triggers.length; index += 1) {
    const trigger = triggers[index];

    if (trigger !== undefined && trigger.pos >= from && trigger.pos < to) {
      next = trigger.on
        ? next | bitOf(trigger.state)
        : next & ~bitOf(trigger.state);
    }
  }

  return next;
};

/** What `step` reads of a bot: read from the object, so the position is not a double passed across the call. */
export type FootSource = {
  readonly bodyPosition: number;
  readonly bodySequence: null | number;
  readonly defId?: string;
  readonly id: number;
};

/** What a tracked bot remembers between ticks: the thread it saw (`-1`: none), and the engine's `mTriggerStates` bits. */
type BotThread = {
  bits: number;
  readonly id: number;
  /** The tick number `step` last saw this bot in, so `endTick` can forget the ones a tick did not step. */
  mark: number;
  position: number;
  sequence: number;
};

/**
 * Replays the trigger bookkeeping of every bot. Each tick `step` gets the bot's sequence and position; the position
 * moves forward from the last tick's (a lower one means the cyclic sequence wrapped, `TSThread::animateTriggers`'
 * `path.loop` case), or from 0 when the sequence changed (`setActionThread` restarts the thread). Then, as the engine
 * does once per tick, the left foot's bit is read and cleared, else the right foot's; a second bit waits for the next tick.
 * The records are updated in place and walked by index, so a tick allocates nothing (T-331).
 */
export const createFootstepTracker = (
  footTriggers?: (
    defId: string,
    sequence: number
  ) => readonly FootTrigger[] | undefined
) => {
  const bots = new Map<number, BotThread>();
  /** The same records in a list, for `keepOnly` to walk without an iterator. */
  const list: BotThread[] = [];
  /** The number of the tick being stepped. */
  let tickNo = 0;

  /**
   * One tick of one bot: the foot that stepped, or `undefined`. The bot's sequence and position are read here, from the
   * object: passed as arguments the double would be a heap number per call (T-331).
   */
  const step = (bot: FootSource): Foot | undefined => {
    const { id } = bot;
    const sequence = bot.bodySequence;
    const position = bot.bodyPosition;
    let known = bots.get(id);

    if (known === undefined) {
      known = { bits: 0, id, mark: tickNo, position: 0, sequence: -1 };
      bots.set(id, known);
      list.push(known);
    }

    known.mark = tickNo;

    const code = sequence ?? -1;
    const triggers =
      sequence === null
        ? undefined
        : footTriggers && bot.defId !== undefined
          ? footTriggers(bot.defId, sequence)
          : FOOT_TRIGGERS[sequence];
    let { bits } = known;

    if (triggers !== undefined) {
      const from = known.sequence === code ? known.position : 0;

      if (position >= from) {
        range[0] = from;
        range[1] = position;
        bits = activate(triggers, bits);
      } else {
        range[0] = from;
        range[1] = 1;
        bits = activate(triggers, bits);
        range[0] = 0;
        range[1] = position;
        bits = activate(triggers, bits);
      }
    }

    let foot: Foot | undefined;

    if ((bits & 1) !== 0) {
      bits &= ~1;
      foot = 'left';
    } else if ((bits & 2) !== 0) {
      bits &= ~2;
      foot = 'right';
    }

    known.bits = bits;
    known.position = position;
    known.sequence = code;

    return foot;
  };

  /**
   * Ends a tick: forgets the bots `step` did not see in it (a removed bot's thread is gone). A mark per record stands for
   * the set of the tick's ids, which would be a `Set` cleared (a new table) every tick.
   */
  const endTick = () => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const bot = list[index];

      if (bot !== undefined && bot.mark !== tickNo) {
        bots.delete(bot.id);
        list.splice(index, 1);
      }
    }

    tickNo += 1;
  };

  /** Forgets every bot (a match restart). */
  const clear = () => {
    bots.clear();
    list.length = 0;
  };

  return { clear, endTick, step };
};
