// spec: docs/specs/networking/relay-protocol.md#signaling-and-ice-configuration-t-090
import { createRelayHub } from '@botzin/classic-directory/relay';
import { createSignalingHub } from '@botzin/classic-directory/signaling';
import { Buffer } from 'node:buffer';
import { WebSocketServer } from 'ws';

/**
 * The local dev server provides Trystero rendezvous (`/classic-signaling`) and the encrypted
 * match relay (`/classic-relay`) on its own origin, matching the production Cloudflare Worker.
 * @returns {import('vite').Plugin} The development-only rendezvous and relay plugin.
 */
export const classicSignalingDev = () => ({
  apply: 'serve',
  /**
   * Mount only the dedicated WebSocket upgrade paths, preserving the Vite HMR socket.
   * @param {import('vite').ViteDevServer} server Local asset, signaling and relay host.
   */
  configureServer(server) {
    const http = server.httpServer;
    if (!http) return;
    const signalingSockets = new WebSocketServer({
      maxPayload: 32768,
      noServer: true
    });
    const relaySockets = new WebSocketServer({
      maxPayload: 262464,
      noServer: true
    });
    const signaling = createSignalingHub();
    const relay = createRelayHub();
    const openSockets = new Set();

    signalingSockets.on('connection', (socket) => {
      if (!signaling.connect(socket)) {
        socket.close(1013, 'Server busy');
        return;
      }
      openSockets.add(socket);
      socket.on('close', () => {
        openSockets.delete(socket);
        signaling.disconnect(socket);
      });
      socket.on('error', () => {
        openSockets.delete(socket);
        signaling.disconnect(socket);
        socket.terminate();
      });
      socket.on('message', (bytes) => {
        signaling.receive(socket, bytes.toString());
      });
    });

    relaySockets.on('connection', (socket) => {
      openSockets.add(socket);
      socket.on('close', () => {
        openSockets.delete(socket);
        relay.disconnect(socket);
      });
      socket.on('error', () => {
        openSockets.delete(socket);
        relay.disconnect(socket);
        socket.terminate();
      });
      socket.on('message', (bytes, isBinary) => {
        if (!isBinary) {
          relay.receive(socket, bytes.toString());
          return;
        }
        const raw = Array.isArray(bytes) ? Buffer.concat(bytes) : bytes;
        relay.receive(
          socket,
          raw instanceof Uint8Array ? raw : new Uint8Array(raw)
        );
      });
    });

    /**
     * Accepts only browser connections originating from this dev host.
     * @param {import('node:http').IncomingMessage} req Incoming upgrade request.
     * @param {import('node:stream').Duplex} socket Pending websocket connection.
     * @param {import('node:buffer').Buffer} head Bytes already read from the initial frame.
     */
    const upgrade = (req, socket, head) => {
      const target =
        req.url === '/classic-signaling'
          ? signalingSockets
          : req.url === '/classic-relay'
            ? relaySockets
            : null;
      if (!target) return;
      const host = req.headers.host;
      if (
        !host ||
        !['http://' + host, 'https://' + host].includes(req.headers.origin) ||
        openSockets.size >= 256
      ) {
        socket.destroy();
        return;
      }
      target.handleUpgrade(req, socket, head, (client) =>
        target.emit('connection', client, req)
      );
    };
    http.on('upgrade', upgrade);
    http.once('close', () => {
      http.off('upgrade', upgrade);
      for (const client of openSockets) client.terminate();
      openSockets.clear();
      signalingSockets.close();
      relaySockets.close();
    });
  },
  name: 'classic-signaling'
});
