import { LAN_BROWSER_PORT, lanAddress } from '@botzin/transport/lan';
// spec: docs/specs/networking/lobby.md#offline-lan-play
import { hostname } from 'node:os';
import { parseArgs } from 'node:util';

import { discoveryPage } from './browser.ts';
import { discover, lanInterfaces } from './discovery.ts';
import { startLanHost } from './host.ts';

/** Parses a TCP port before any listening socket is created. */
const portOf = (text: string) => {
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid port: ' + text);
  return port;
};

/** Runs a local discovery browser, optionally serving and announcing the player's own HTTPS game. */
const start = async () => {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      cert: { type: 'string' },
      'game-origin': { type: 'string' },
      help: { type: 'boolean' },
      host: { type: 'string' },
      key: { type: 'string' },
      name: { default: hostname(), type: 'string' },
      port: { default: '8443', type: 'string' },
      'release-port': { default: '8765', type: 'string' }
    }
  });
  if (values.help) {
    console.info(
      'lan [--game-origin <origin>] [--host <private IPv4> --cert <PEM> --key <PEM> [--name <label>] [--port 8443] [--release-port 8765]]'
    );
    return;
  }
  const addresses = lanInterfaces();
  const port = portOf(values.port);
  const releasePort = portOf(values['release-port']);
  if (
    values.host &&
    (!lanAddress(values.host) ||
      !addresses.includes(values.host) ||
      !values.cert ||
      !values.key ||
      !values.name.trim() ||
      values.name.length > 80)
  )
    throw new Error(
      'A LAN host requires a local private IPv4 address, certificate and key, and a name of 1–80 characters.'
    );
  const local =
    values.host && values.cert && values.key
      ? startLanHost({
          address: values.host,
          cert: Bun.file(values.cert),
          key: Bun.file(values.key),
          port,
          releasePort
        })
      : undefined;
  try {
    const discovery = await discover(
      local && values.host
        ? { address: values.host, name: values.name, port, rooms: local.rooms }
        : undefined,
      addresses
    );
    try {
      const browser = Bun.serve({
        /** Only the local player can read the roster of nearby hosts. */
        fetch: (req) =>
          discoveryPage(
            req,
            discovery.list(),
            LAN_BROWSER_PORT,
            values['game-origin']
          ),
        hostname: '127.0.0.1',
        port: LAN_BROWSER_PORT
      });
      console.info('LAN discovery: http://127.0.0.1:8790/');
      if (local) console.info('LAN game: ' + String(local.server.url));
      /** Releases the listener, any active player sockets and the multicast membership on shutdown. */
      const stop = () => {
        discovery.close();
        void browser.stop(true);
        void local?.server.stop(true);
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    } catch (error) {
      discovery.close();
      throw error;
    }
  } catch (error) {
    await local?.server.stop(true);
    throw error;
  }
};
if (import.meta.main) await start();
