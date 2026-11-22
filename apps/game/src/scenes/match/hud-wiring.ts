// Feeds the Classic HUD from the match layer (T-180): the chat over the net link, the kill lines from the tick's events,
// the lag icon and the crosshair. One object per match; the engine calls `onTick` per report and `receive` per reliable
// frame, and `dispose` at the end.
import type { MatchHud } from '../../shell/game-bus.ts';
import type { ChatClient } from './net/chat-net.ts';
import type { TickReport } from './sim/tick-driver.ts';

import {
  aimTargetShare,
  crosshairFeed,
  laggingFeed,
  type RayTarget
} from './hud-feeds.ts';
import { killLines } from './kill-lines.ts';
import { createChatNet } from './net/chat-net.ts';

/** Events kept to drop a replay of one the rollback re-simulated. */
const SEEN_LIMIT = 256;

/** What the wiring needs of the engine. */
export type HudWiringOptions = {
  /** A bot datablock's `armor.boundingBox` by `defId` (the content's `bots`), or undefined. */
  readonly boundingBox: (
    defId: string
  ) => readonly [number, number, number] | undefined;
  /** The camera ray in Torque coordinates; `range` is the visible distance. */
  readonly camera: () => {
    readonly direction: readonly [number, number, number];
    readonly origin: readonly [number, number, number];
    readonly range: number;
  };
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
  /** The session's ray cast: the segment fraction at the first terrain or static surface, `-1` for none. */
  readonly terrainT: (
    from: readonly [number, number, number],
    to: readonly [number, number, number]
  ) => number;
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
        options.chat.push(line);
      }
    }

    const view = options.controls();
    let targetHealth: null | number = null;

    if (view.firstPerson && view.trajectoryMode !== 2) {
      const ray = options.camera();
      const targets: RayTarget[] = [];

      for (const entity of snapshot.entities) {
        const box = options.boundingBox(entity.defId);

        // Named shapes only (`obj->getShapeName()`), and not the control object itself (`control->disableCollision()`).
        if (
          entity.kind === 'bot' &&
          entity.name !== '' &&
          entity.id !== snapshot.camera.follow &&
          box !== undefined &&
          entity.maxHealth > 0
        ) {
          targets.push({
            box,
            position: entity.curr.position,
            share: entity.health / entity.maxHealth,
            yaw: entity.curr.yaw
          });
        }
      }

      targetHealth = aimTargetShare(
        ray.origin,
        ray.direction,
        ray.range,
        targets,
        options.terrainT
      );
    }

    // The same crosshair object while its three values are unchanged, so the tick does not make one.
    if (
      feed.crosshair?.firstPerson !== view.firstPerson ||
      feed.crosshair.mode !== view.trajectoryMode ||
      feed.crosshair.targetHealth !== targetHealth
    ) {
      feed.crosshair = crosshairFeed(
        view.firstPerson,
        view.trajectoryMode,
        targetHealth
      );
    }

    feed.lagging = laggingFeed(options.local, options.sinceLastReceivedMs());

    return feed;
  };

  return {
    /** Supplies dispose to the match layer. */
    dispose: () => {
      net?.dispose();
    },
    onTick,
    /** Supplies receive to the match layer. */
    receive: (bytes: Uint8Array, slot?: number) => {
      net?.receive(bytes, slot);
    }
  };
};
