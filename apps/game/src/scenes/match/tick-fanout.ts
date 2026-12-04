// The match's tick fan-out (T-059, T-393 moved it out of the old body): one tick's report goes to the sound, the effects
// and the HUD in that order, and its events to the log, the Inspector and the test seam's trail; a restart clears the
// entities, then the effects, then the HUD; the stepped path ages the effects with every slice it advances. It decides no
// rule: the report is what the simulation produced.
import type { GameEvent } from '@botzin/snapshot/types';

import type { MatchDriver } from './driver.ts';
import type { createMatchEffects } from './effect-triggers.ts';
import type { Hud } from './hud.ts';
import type { createSimLoop } from './sim/sim-loop.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { MAX_FRAME_MS } from './sim/sim-loop.ts';

/** How many events the test seam keeps. */
export const EVENT_TRAIL = 500;

/** One event the seam's trail holds. */
export type NetEvent = {
  botId: null | number;
  event: GameEvent;
  id: number;
  kind: string;
  tick: number;
};

/** The fan-out. */
export type TickFanout = Readonly<{
  /** Steps the fixed loop by `milliseconds` of fed time in the slices a frame accepts, aging the effects with each. */
  advance: (milliseconds: number) => {
    failure: null | string;
    ticks: number;
  };
  /** Releases every entity object and what is drawn of the match. */
  clear: () => void;
  /** The events the module reported (confirmed ticks only), oldest first, as the trail keeps them. */
  events: () => NetEvent[];
  /** Sends a tick's report to the sound, the effects, the HUD and the log. */
  onTick: (report: TickReport) => void;
  /** Frees the previous session and every entity object. */
  stop: () => void;
}>;

/** What the fan-out calls. */
export type TickFanoutDeps = Readonly<{
  driver: Pick<MatchDriver, 'clear'>;
  hud: Pick<Hud, 'clear' | 'onTick'>;
  /** The dev Inspector's log, when it is attached. */
  inspector: undefined | { log: (type: 'info', text: string) => void };
  /** Logs a game event at debug level. */
  log: { debug: (message: string, fields: Record<string, unknown>) => void };
  matchEffects: Pick<
    ReturnType<typeof createMatchEffects>,
    'advance' | 'onTick' | 'reset'
  >;
  simLoop: Pick<
    ReturnType<typeof createSimLoop>,
    'advance' | 'driver' | 'failure' | 'latest' | 'stop' | 'time'
  >;
  snowWind?: undefined | { onTick: (snapshot: TickReport['snapshot']) => void };
  sound: { handleTick: (report: TickReport) => void };
  /** The stutter capture's tap (T-552, debug sessions of a debug build only): sees each report first. */
  tap?: ((report: TickReport) => void) | undefined;
}>;

/**
 * Builds the fan-out over the match's pieces.
 * @param deps - The pieces.
 * @returns The functions the sim loop, the net driver and the seam call.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const createTickFanout = (deps: TickFanoutDeps): TickFanout => {
  const { driver, hud, inspector, log, matchEffects, simLoop, sound } = deps;
  const netEvents: NetEvent[] = [];

  /** Releases every entity object and what is drawn of the match. */
  const clear = () => {
    driver.clear();
    matchEffects.reset();
    hud.clear();
  };

  return {
    /** Steps the fixed loop in slices, ageing the effects with each. */
    advance: (milliseconds: number) => {
      // In slices the loop accepts, as that many frames would: one frame never runs more than a few ticks.
      for (let left = milliseconds; left > 0; left -= MAX_FRAME_MS) {
        simLoop.time.deltaMs = Math.min(left, MAX_FRAME_MS);
        simLoop.advance();
        // The effects age with the same slices, as a frame would age them (T-150).
        matchEffects.advance(Math.min(left, MAX_FRAME_MS), simLoop.latest());
      }

      // No draw here: the animation loop draws the latest snapshot on the next frame (a test that steps thousands of
      // ticks would otherwise queue thousands of renders on the GPU).
      return {
        failure: simLoop.failure()?.message ?? null,
        ticks: simLoop.driver()?.stats().ticksRun ?? 0
      };
    },
    clear,
    /** The events handler of this fake or option. */
    events: () => [...netEvents],
    /** Sends a tick's report to the HUD through the bus, and its events to the log and the test seam. */
    onTick: (report: TickReport) => {
      deps.tap?.(report);
      deps.snowWind?.onTick(report.snapshot);
      sound.handleTick(report);
      matchEffects.onTick(report);
      // The aid's upload and the match HUD's feed (`scenes/match/hud.ts`).
      hud.onTick(report);
      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
      for (let index = 0; index < report.events.length; index += 1) {
        const entry = report.events[index];

        if (entry === undefined) {
          continue;
        }

        const { event, id, tick } = entry;

        log.debug('game event', { event: event.kind, id, tick });
        inspector?.log('info', `botzin: tick ${String(tick)} ${event.kind}`);
        netEvents.push({
          botId: 'botId' in event ? event.botId : null,
          event,
          id,
          kind: event.kind,
          tick
        });

        if (netEvents.length > EVENT_TRAIL) {
          netEvents.shift();
        }
      }
    },
    /** Frees the previous session and every entity object. */
    stop: () => {
      simLoop.stop();
      clear();
    }
  };
};
