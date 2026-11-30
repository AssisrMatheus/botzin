import type { ChatLine } from '@botzin/transport/classic-room';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Guest } from './contacts.ts';
import type { FinishedMatch } from './finish.ts';

import { directoryRequest, type Rooms } from './directory.ts';

/** Local equivalent of the same-origin Worker route. Each Vite instance owns one room shard. */
export const classicDirectoryDev = () => {
  const guests: Guest[] = [];
  const rooms: Rooms = [];
  const channels: ChatLine[][] = [];
  const finished: FinishedMatch[] = [];
  return {
    /** Registers the directory alongside the dev asset routes. */
    configureServer(server: {
      middlewares: {
        use(
          path: string,
          handler: (
            request: IncomingMessage,
            response: ServerResponse
          ) => Promise<void>
        ): void;
      };
    }) {
      server.middlewares.use(
        '/classic-directory',
        async (incoming, outgoing) => {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const part of incoming as AsyncIterable<Uint8Array>) {
            const chunk = Buffer.from(part);
            size += chunk.length;
            // A match report carries its replay (T-528); every other frame is small.
            if (size > 1024 * 1024) {
              outgoing.writeHead(413).end();
              return;
            }
            chunks.push(chunk);
          }
          const origin = incoming.headers.origin;
          const secure =
            'encrypted' in incoming.socket && incoming.socket.encrypted;
          const url = new URL(
            '/classic-directory',
            `${secure ? 'https' : 'http'}://${incoming.headers.host ?? 'localhost'}`
          );
          const request = new Request(url, {
            body: Buffer.concat(chunks),
            headers: {
              'content-type':
                incoming.method === 'POST'
                  ? (incoming.headers['content-type'] ?? '')
                  : '',
              ...(origin ? { origin } : {})
            },
            method: 'POST'
          });
          const result = await directoryRequest(request, (change) =>
            Promise.resolve(change(rooms, channels, guests, finished))
          );
          outgoing
            .writeHead(result.status, Object.fromEntries(result.headers))
            .end(Buffer.from(await result.arrayBuffer()));
        }
      );
    },
    name: 'classic-directory'
  };
};
