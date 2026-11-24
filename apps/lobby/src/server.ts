import { decode, encode } from '@botzin/codec/msgpack';
import { lobbyCommand } from '@botzin/transport/lobby';

import { createLobbyHub } from './hub.ts';

/** Hosts one lobby shard locally or behind a managed TLS WebSocket ingress. */
// spec: docs/specs/networking/lobby.md#hosting
export const startLobby = (options: {
  hostname?: string;
  origins: readonly string[];
  port: number;
  relayUrl: null | string;
}) => {
  const hub = createLobbyHub(options.relayUrl);
  return Bun.serve({
    /** Checks browser origin and lobby capacity before upgrading. */
    fetch(req, server) {
      const origin = req.headers.get('origin');
      if (origin !== null && !options.origins.includes(origin))
        return new Response(null, { status: 403 });
      if (server.pendingWebSockets >= 256)
        return new Response(null, { status: 503 });
      if (server.upgrade(req, { data: { session: null } })) return;
      return new Response(null, { status: 426 });
    },
    hostname: options.hostname ?? '127.0.0.1',
    port: options.port,
    websocket: {
      backpressureLimit: 512 * 1024,
      /** Withdraws presence and reservations immediately. */
      close(socket) {
        socket.data.session?.disconnect();
      },
      closeOnBackpressureLimit: true,
      data: {} as { session: null | ReturnType<typeof hub.connect> },
      idleTimeout: 60,
      maxPayloadLength: 32 * 1024,
      /** Rejects malformed or oversized client messages. */
      message(socket, frame) {
        if (typeof frame === 'string') {
          socket.close(1003);
          return;
        }
        const parsed = decode(frame);
        const command = 'ok' in parsed && lobbyCommand.safeParse(parsed.value);
        if (!command || !command.success) {
          socket.close(1007);
          return;
        }
        socket.data.session?.receive(command.data);
      },
      /** Allocates an independent session for this socket. */
      open(socket) {
        socket.data.session = hub.connect((event) => {
          socket.send(encode(event));
        });
      }
    }
  });
};

if (import.meta.main)
  startLobby({
    hostname: Bun.env.HOST ?? '127.0.0.1',
    origins: (
      Bun.env.LOBBY_ORIGINS ?? 'http://127.0.0.1:4321,http://localhost:4321'
    ).split(','),
    port: Number(Bun.env.PORT ?? 8788),
    relayUrl: Bun.env.MATCH_RELAY_URL ?? null
  });
