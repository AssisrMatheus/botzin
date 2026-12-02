// spec: docs/specs/networking/lobby.md#offline-lan-play
import type { Guest } from '@botzin/classic-directory/contacts';
import type { FinishedMatch } from '@botzin/classic-directory/finish';
import type { ChatLine } from '@botzin/transport/classic-room';

import {
  directoryRequest,
  roomExpiresAt,
  type Rooms
} from '@botzin/classic-directory/directory';
import { createRelayHub } from '@botzin/classic-directory/relay';
import {
  createSignalingHub,
  isSameOriginUpgrade
} from '@botzin/classic-directory/signaling';

/** The player-hosted shard uses the same admission, key agreement and rollback rendezvous as the hosted game. */
export const startLanHost = (options: {
  address: string;
  cert: Bun.BunFile;
  key: Bun.BunFile;
  port: number;
  releasePort: number;
}) => {
  const rooms: Rooms = [];
  const guests: Guest[] = [];
  const channels: ChatLine[][] = [];
  const finished: FinishedMatch[] = [];
  const signaling = createSignalingHub();
  const relay = createRelayHub();
  const origin =
    'https://' +
    options.address +
    (options.port === 443 ? '' : ':' + String(options.port));
  const server = Bun.serve({
    /** Terminates TLS on the chosen interface and keeps release files and public-room operations on that origin. */
    async fetch(request, listener) {
      const url = new URL(request.url);
      if (url.origin !== origin) return new Response(null, { status: 403 });
      if (url.pathname === '/classic-directory')
        return directoryRequest(request, (change) =>
          Promise.resolve(change(rooms, channels, guests, finished))
        );
      if (
        url.pathname === '/classic-signaling' ||
        url.pathname === '/classic-relay'
      ) {
        if (
          !isSameOriginUpgrade(request) ||
          request.headers.get('origin') !== origin
        )
          return new Response(null, { status: 403 });
        if (listener.pendingWebSockets >= 256)
          return new Response(null, { status: 503 });
        if (
          listener.upgrade(request, {
            data: { signaling: url.pathname === '/classic-signaling' }
          })
        )
          return;
        return new Response(null, { status: 426 });
      }
      if (!['GET', 'HEAD'].includes(request.method))
        return new Response(null, { status: 405 });
      // The configured loopback release server owns file containment, MIME types, version redirects and asset caching.
      const source = new URL('http://127.0.0.1:' + String(options.releasePort));
      source.pathname = url.pathname;
      source.search = url.search;
      try {
        const headers = new Headers();
        if (request.headers.get('sec-fetch-mode') === 'navigate')
          headers.set('sec-fetch-mode', 'navigate');
        const range = request.headers.get('range');
        if (range) headers.set('range', range);
        return await fetch(source, {
          headers,
          method: request.method,
          redirect: 'manual',
          signal: request.signal
        });
      } catch {
        return new Response('Local release unavailable', { status: 503 });
      }
    },
    hostname: options.address,
    maxRequestBodySize: 1024 * 1024,
    port: options.port,
    tls: { cert: options.cert, key: options.key },
    websocket: {
      backpressureLimit: 512 * 1024,
      /** Releases only this connection's rooms and peer state. */
      close(socket) {
        if (socket.data.signaling) signaling.disconnect(socket);
        else relay.disconnect(socket);
      },
      closeOnBackpressureLimit: true,
      data: {} as { signaling: boolean },
      maxPayloadLength: 262464,
      /** Forwards local encrypted game traffic or WebRTC rendezvous frames to the existing protocol. */
      message(socket, data) {
        if (socket.data.signaling) signaling.receive(socket, data);
        else relay.receive(socket, data);
      },
      /** Starts a signaling subscription set; relay peers instead join on their first authenticated frame. */
      open(socket) {
        if (socket.data.signaling && !signaling.connect(socket))
          socket.close(1013, 'Server busy');
      }
    }
  });
  return {
    /** Lists only the public title, channel and id of live waiting rooms. */
    rooms: () =>
      rooms
        .filter((room) => !room.launch && roomExpiresAt(room) > Date.now())
        .map(({ id, name, settings }) => ({
          channel: settings.channel,
          id,
          name
        })),
    server
  };
};
