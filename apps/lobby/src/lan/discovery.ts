// spec: docs/specs/networking/lobby.md#offline-lan-play
import { decode, encode } from '@botzin/codec/msgpack';
import { lanAddress } from '@botzin/transport/lan';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

/** The administratively scoped IPv4 multicast group and link-local lifetime of a Botzin announcement. */
const GROUP = '239.255.87.91';
const PORT = 37919;
const PROTOCOL = 'botzin-lan-1';
const BEACON_MS = 1500;
const EXPIRY_MS = 6000;

/** The public fields of one waiting room. No session, password verifier or round key is advertised. */
export type LanRoom = { channel: number; id: string; name: string };
/** One visible secure host, with any waiting rooms seen in its latest beacons. */
type Host = {
  address: string;
  name: string;
  port: number;
  rooms: Map<string, LanRoom & { seen: number }>;
  seen: number;
};

/** Encodes a bounded advertisement. Its destination URL is always constructed from the observed sender. */
export const beacon = (name: string, port: number, room?: LanRoom) =>
  encode([
    PROTOCOL,
    port,
    name,
    ...(room ? [room.id, room.channel, room.name] : [])
  ]);

/** Caches only validated advertisements from the local network, expiring unplugged hosts and closed rooms. */
export function lanRegistry(now = Date.now) {
  const hosts = new Map<string, Host>();
  /** Expires disconnected senders and withdraws rooms which have stopped announcing. */
  const prune = () => {
    const cutoff = now() - EXPIRY_MS;
    for (const [key, host] of hosts) {
      if (host.seen <= cutoff) hosts.delete(key);
      else
        for (const [id, room] of host.rooms)
          if (room.seen <= cutoff) host.rooms.delete(id);
    }
  };
  /** Handles a single small datagram without resolving any advertised hostname or probing an address. */
  const receive = (address: string, frame: Uint8Array) => {
    if (!lanAddress(address) || frame.byteLength > 768) return;
    const result = decode(frame);
    if (!('ok' in result) || !Array.isArray(result.value)) return;
    const fields: unknown[] = result.value;
    const [protocol, port, name, id, channel, title] = fields;
    if (
      protocol !== PROTOCOL ||
      typeof port !== 'number' ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      typeof name !== 'string' ||
      !name.length ||
      name.length > 80
    )
      return;
    if (
      fields.length !== 3 &&
      !(
        fields.length === 6 &&
        typeof id === 'string' &&
        /^[\da-f]{32}$/u.test(id) &&
        typeof channel === 'number' &&
        [1, 2, 3, 888].includes(channel) &&
        typeof title === 'string' &&
        title.length > 0 &&
        title.length <= 80
      )
    )
      return;
    prune();
    const key = address + ':' + String(port);
    const existing = hosts.get(key);
    if (!existing && hosts.size >= 64) return;
    const seen = now();
    const host = existing ?? {
      address,
      name,
      port,
      rooms: new Map<string, LanRoom & { seen: number }>(),
      seen
    };
    host.name = name;
    host.seen = seen;
    hosts.set(key, host);
    if (
      typeof id === 'string' &&
      typeof channel === 'number' &&
      typeof title === 'string' &&
      (host.rooms.has(id) || host.rooms.size < 48)
    )
      host.rooms.set(id, { channel, id, name: title, seen });
  };
  return {
    /** Returns only live hosts, in a stable order for the browser's selection page. */
    list: () => {
      prune();
      return [...hosts.values()].sort(
        (a, b) =>
          a.name.localeCompare(b.name) ||
          a.address.localeCompare(b.address) ||
          a.port - b.port
      );
    },
    receive
  };
}

/** The private IPv4 addresses attached to this machine on which multicast discovery can run. */
export const lanInterfaces = () =>
  Object.values(networkInterfaces()).flatMap((entries) =>
    (entries ?? [])
      .filter(
        (entry) =>
          !entry.internal &&
          entry.family === 'IPv4' &&
          lanAddress(entry.address)
      )
      .map((entry) => entry.address)
  );

/** Listens on attached interfaces and optionally announces the local game on its chosen interface. */
export async function discover(
  host?: {
    address: string;
    name: string;
    port: number;
    rooms: () => LanRoom[];
  },
  interfaces = lanInterfaces()
) {
  if (!interfaces.length) throw new Error('No private IPv4 LAN interface');
  if (host && !interfaces.includes(host.address))
    throw new Error('Host address must belong to a private LAN interface');
  const socket = createSocket({ reuseAddr: true, type: 'udp4' });
  const registry = lanRegistry();
  socket.on('message', (data, sender) => {
    registry.receive(sender.address, data);
  });
  const ready = Promise.withResolvers<undefined>();
  socket.once('error', ready.reject);
  socket.bind(PORT, '0.0.0.0', () => {
    ready.resolve(undefined);
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await ready.promise;
    // Wireless links can disappear between beacons. Keep the HTTPS game and loopback browser alive
    // while subsequent advertisements on the still-open socket get another chance to reach the LAN.
    let reported = false;
    socket.on('error', (error) => {
      if (!reported) console.warn('LAN discovery socket: ' + error.message);
      reported = true;
    });
    socket.off('error', ready.reject);
    for (const address of new Set(interfaces))
      socket.addMembership(GROUP, address);
    socket.setMulticastTTL(1);
    if (host) {
      socket.setMulticastInterface(host.address);
      /** Publishes one small datagram per open room so a busy lobby never fragments its listing. */
      const announce = () => {
        socket.send(beacon(host.name, host.port), PORT, GROUP);
        for (const room of host.rooms())
          socket.send(beacon(host.name, host.port, room), PORT, GROUP);
      };
      announce();
      timer = setInterval(announce, BEACON_MS);
    }
  } catch (error) {
    socket.close();
    throw error;
  }
  return {
    /** Stops advertising immediately and releases multicast membership. */
    close: () => {
      clearInterval(timer);
      socket.close();
    },
    list: registry.list
  };
}
