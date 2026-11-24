// spec: docs/specs/networking/relay-protocol.md#signaling-and-ice-configuration-t-090
import { WebSocketServer } from 'ws';

/**
 * The Nostr topic in the Trystero signaling event.
 * @param {object} event The published signaling envelope.
 * @returns {string[]} The topics advertised by that envelope.
 */
const topicsOf = (event) =>
  Array.isArray(event?.tags)
    ? event.tags
        .filter(
          (tag) =>
            Array.isArray(tag) && tag[0] === 'x' && typeof tag[1] === 'string'
        )
        .map((tag) => tag[1])
    : [];

/**
 * The local dev server provides Trystero rendezvous on its own origin. Game frames stay on DTLS.
 * @returns {import('vite').Plugin} The development-only rendezvous plugin.
 */
export const classicSignalingDev = () => ({
  apply: 'serve',
  /**
   * Mount only the dedicated WebSocket upgrade path, preserving the Vite HMR socket.
   * @param {import('vite').ViteDevServer} server Local asset and signaling host.
   */
  configureServer(server) {
    const http = server.httpServer;
    if (!http) return;
    const sockets = new WebSocketServer({ maxPayload: 32768, noServer: true });
    const clients = new Map();
    const recent = new Map();
    /** Prune old handshake events before replaying a subscription or accepting a fresh event. */
    const prune = () => {
      const cutoff = Date.now() - 30000;
      for (const [id, message] of recent) {
        if (message.time >= cutoff && recent.size < 256) break;
        recent.delete(id);
      }
    };
    sockets.on('connection', (socket) => {
      const subscriptions = new Map();
      clients.set(socket, subscriptions);
      socket.on('close', () => clients.delete(socket));
      socket.on('error', () => socket.terminate());
      socket.on('message', (bytes) => {
        let frame;
        try {
          frame = JSON.parse(bytes.toString());
        } catch {
          socket.close(1003);
          return;
        }
        if (!Array.isArray(frame)) return;
        const [kind, id, filter] = frame;
        if (kind === 'CLOSE') {
          subscriptions.delete(id);
          return;
        }
        prune();
        if (
          kind === 'REQ' &&
          typeof id === 'string' &&
          id.length <= 128 &&
          Array.isArray(filter?.['#x']) &&
          subscriptions.size < 16
        ) {
          const topics = filter['#x']
            .filter((t) => typeof t === 'string')
            .slice(0, 16);
          subscriptions.set(id, topics);
          for (const { event } of recent.values()) {
            if (topicsOf(event).some((t) => topics.includes(t)))
              socket.send(JSON.stringify(['EVENT', id, event]));
          }
          socket.send(JSON.stringify(['EOSE', id]));
        } else if (
          kind === 'EVENT' &&
          typeof id?.id === 'string' &&
          topicsOf(id).length
        ) {
          recent.set(id.id, { event: id, time: Date.now() });
          socket.send(JSON.stringify(['OK', id.id, true, '']));
          for (const [peer, entries] of clients) {
            for (const [subscription, topics] of entries) {
              if (topicsOf(id).some((t) => topics.includes(t)))
                peer.send(JSON.stringify(['EVENT', subscription, id]));
            }
          }
        }
      });
    });
    /**
     * Accepts only browser connections originating from this dev host.
     * @param {import('node:http').IncomingMessage} req Incoming upgrade request.
     * @param {import('node:stream').Duplex} socket Pending websocket connection.
     * @param {import('node:buffer').Buffer} head Bytes already read from the initial frame.
     */
    const upgrade = (req, socket, head) => {
      if (req.url !== '/classic-signaling') return;
      const host = req.headers.host;
      if (
        !host ||
        !['http://' + host, 'https://' + host].includes(req.headers.origin) ||
        clients.size >= 256
      ) {
        socket.destroy();
        return;
      }
      sockets.handleUpgrade(req, socket, head, (client) =>
        sockets.emit('connection', client, req)
      );
    };
    http.on('upgrade', upgrade);
    http.once('close', () => {
      http.off('upgrade', upgrade);
      for (const client of clients.keys()) client.terminate();
      sockets.close();
    });
  },
  name: 'classic-signaling'
});
