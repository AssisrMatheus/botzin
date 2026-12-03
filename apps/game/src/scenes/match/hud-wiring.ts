// Feeds the Classic HUD from the match layer (T-180): the chat over the net link, the kill lines from the tick's events,
// the lag icon and the crosshair. One object per match; the engine calls `onTick` per report and `receive` per reliable
// frame, and `dispose` at the end.
import type { MatchHud } from '../../shell/game-bus.ts';
import type { ChatClient } from './net/chat-net.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { crosshairFeed, laggingFeed } from './hud-feeds.ts';
import { killLines } from './kill-lines.ts';
import { createChatNet } from './net/chat-net.ts';

/** Events kept to drop a replay of one the rollback re-simulated. */
const SEEN_LIMIT = 256;

/** What the wiring needs of the engine. */
export type HudWiringOptions = {
  /** The controlled player's chase camera has reached its eye (GuiCrossHairHud, bin:0x4e44cf–0x4e4501). */
  readonly atPlayerEye: () => boolean;
  readonly chat: Parameters<typeof createChatNet>[0]['chat'];
  readonly controls: () => {
    readonly firstPerson: boolean;
    readonly trajectoryMode: 0 | 1 | 2;
  };
  readonly local: boolean;
  readonly localClient: () => null | number;
  readonly now: () => number;
  readonly random: () => number;
  readonly sendReliable: (bytes: Uint8Array, slot?: number) => boolean;
  readonly sinceLastReceivedMs: () => null | number;
};

/** Creates the match's HUD feeds. */
export const createHudWiring = (options: HudWiringOptions) => {
  let clients: readonly ChatClient[] = [];
  const seen = new Set<number>();
  /** The feed returned every tick, rewritten in place; the engine spreads it into the HUD at once. */
  const feed: { crosshair: MatchHud['crosshair']; lagging: boolean } = {
    crosshair: undefined,
    lagging: false
  };
  /** Supplies opponent client to the match layer. */
  const opponentClient = () => {
    const local = options.localClient();

    return local === null ? null : 1 - local;
  };
  const net = options.local
    ? undefined
    : createChatNet({
        chat: options.chat,
        /** Supplies clients to the match layer. */
        clients: () => clients,
        localClient: options.localClient,
        now: options.now,
        opponentClient,
        sendReliable: options.sendReliable
      });

  /** Samples the camera after framing and reuses the HUD value while its display state is stable. */
  const readCrosshair = () => {
    const view = options.controls();
    const firstPerson = options.atPlayerEye();
    // The original draws the bitmap at 0x4e4523. The optional damage-ray branch
    // at 0x4e4528 is disabled by default (constructor 0x4e4424).
    if (
      feed.crosshair?.firstPerson !== firstPerson ||
      feed.crosshair.mode !== view.trajectoryMode
    ) {
      feed.crosshair = crosshairFeed(firstPerson, view.trajectoryMode, null);
    }

    return feed.crosshair;
  };

  /** The values one tick adds to the match HUD, and the kill lines it pushes to the chat log. */
  const onTick = ({ events, snapshot }: TickReport) => {
    clients = snapshot.hud.clients;

    // Events are rare: the bookkeeping below runs only on a tick that reported some (T-331).
    if (events.length > 0) {
      const fresh = events.filter(({ id }) => !seen.has(id));

      for (const { id } of fresh) {
        seen.add(id);
      }

      if (seen.size > SEEN_LIMIT) {
        const [oldest] = seen;

        if (oldest !== undefined) {
          seen.delete(oldest);
        }
      }

      for (const line of killLines(
        fresh,
        {
          /** Supplies client name to the match layer. */
          clientName: (client) => clients.find(({ id }) => id === client)?.name
        },
        options.random
      )) {
        options.chat.push(m[line.key](line));
      }
    }

    readCrosshair();
    feed.lagging = laggingFeed(options.local, options.sinceLastReceivedMs());

    return feed;
  };

  return {
    /** Supplies dispose to the match layer. */
    dispose: () => {
      net?.dispose();
    },
    onTick,
    readCrosshair,
    /** Supplies receive to the match layer. */
    receive: (bytes: Uint8Array, slot?: number) => {
      net?.receive(bytes, slot);
    }
  };
};
