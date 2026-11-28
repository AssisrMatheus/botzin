// spec: docs/specs/networking/classic-directory.md#live-spectators
import { createSignal, onSettled, Show } from 'solid-js';

import type {
  Observer,
  ObserverReceiver
} from '../classic-network/match-peer.ts';
import type { PageParams } from '../pages/_page-params.ts';
import type { WatchLink } from '../pages/_spectator-link.ts';

import { m } from '../../__generated__/paraglide/messages.js';
import { spectatorNickname } from '../classic-network/player-profile.ts';
import { roundVerifier } from '../classic-network/round-proof.ts';
import { gameLink } from '../pages/_release-query.ts';
import { spectatorSetup } from '../pages/_spectator-setup.ts';
import { Game } from './Game.tsx';
import { chatMessage } from './hud/chat-rules.ts';
import { chat } from './hud/chat-store.ts';
import { replaceLocation } from './leave-guard.ts';

/** Joins the live peer group without acquiring the player's lease or allocating a seat. */
export const Spectator = (props: { readonly link: WatchLink }) => {
  const [status, setStatus] = createSignal<string>(m.spectator_waiting());
  const [game, setGame] = createSignal<PageParams>();
  let apply: ObserverReceiver | undefined;
  let request: (() => void) | undefined;
  let launched = false;
  const observer: Observer = {
    /** Connects incoming updates only to the observer's running local simulation. */
    bind: (receive) => {
      apply = receive;
      request?.();
      return () => {
        if (apply === receive) apply = undefined;
      };
    },
    name: spectatorNickname(window, m.spectator_title())
  };
  onSettled(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    const timeout = setTimeout(() => {
      setStatus(m.spectator_disconnected());
    }, 30_000);
    void Promise.all([
      import('../classic-network/match-connection.ts'),
      roundVerifier(props.link.key)
    ])
      .then(([{ createObserverEnd, enterMatchNetwork }, verifier]) => {
        if (disposed) return;
        const transport = enterMatchNetwork(
          props.link,
          {
            hash: window.location.hash,
            /** Reloads this peer on the required client release. */
            replace: (url) => {
              replaceLocation(url);
            },
            search: window.location.search
          },
          true
        );
        let synced = false;
        const peer = createObserverEnd({
          name: observer.name,
          /** Delivers normal seat departures. */
          onBye: (bytes) => {
            if (synced && !apply?.departure(bytes)) request?.();
          },
          /** Displays All chat from this match. */
          onChat: (name, text) => {
            chat.push(chatMessage(name, text, false));
          },
          /** Releases the local scene when the last player disconnects. */
          onEnd: () => {
            synced = false;
            launched = false;
            setGame(undefined);
            setStatus(m.spectator_disconnected());
          },
          /** Reports a refused connection before any player has been verified. */
          onFailure: () => setStatus(m.spectator_disconnected()),
          /** Delivers each player's regular rollback packets to the local simulation. */
          onFrame: (bytes, slot) => {
            if (synced && apply && !apply.frame(bytes, slot ?? 255)) {
              synced = false;
              request?.();
            }
          },
          /** Installs the same handover a returning player receives. */
          onResume: (bytes) => {
            synced = apply?.resume(bytes) === true;
            if (synced) {
              clearTimeout(timeout);
              setStatus('');
            }
          },
          /** Starts the local renderer using the authenticated players' original setup. */
          onSetup: (raw) => {
            if (launched || disposed) return;
            const params = spectatorSetup(raw);
            if (!params) {
              setStatus(m.spectator_disconnected());
              return;
            }
            launched = true;
            setGame(params);
          },
          transport,
          verifier
        });
        let seen = -1;
        const recovery = setInterval(() => {
          if (!apply) return;
          const tick = apply.tick();
          if (!synced || tick === seen) peer.requestHandover();
          seen = tick;
        }, 2000);
        request = peer.requestHandover;
        const unsend = chat.onSend((message) => {
          if (!message.team) peer.sendChat(message.text);
        });
        /** Closes the connection and removes its chat and recovery handlers. */
        stop = () => {
          request = undefined;
          clearInterval(recovery);
          unsend();
          void peer.dispose();
        };
      })
      .catch(() => {
        if (!disposed) setStatus(m.spectator_disconnected());
      });
    return () => {
      disposed = true;
      clearTimeout(timeout);
      stop?.();
    };
  });
  return (
    <div data-spectator="">
      <Show when={game()}>
        {(url) => <Game observer={observer} url={url()} />}
      </Show>
      <aside class="spectator-status">
        {m.spectator_title()} ·{' '}
        <a href={gameLink(window.location.href).href}>{m.menu_back()}</a>
        <Show when={status()}>
          {(message) => <p role="status">{message()}</p>}
        </Show>
      </aside>
    </div>
  );
};
