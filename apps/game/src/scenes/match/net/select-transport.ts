// Which `Transport` a networked match runs over (T-085, INV-PLATFORM-004). The renderer asks for one and never names an
// implementation: peer-to-peer (Trystero) is the default, and a relay is chosen by configuration alone, either the
// `?relay=<url>` query parameter (a test and development knob) or the `PUBLIC_BOTZIN_RELAY_URL` build variable.
// Neither changes a line of simulation or match code: both implementations meet the same `Transport` contract.
import {
  checkRelayUrl,
  createRelayTransport
} from '@botzin/relay-transport/relay';
import { type Transport } from '@botzin/transport/transport';
import { createTrysteroTransport } from '@botzin/transport/trystero';

/** What `net.info()` reports about the choice, so a test can see which transport ran. */
export type TransportInfo = {
  /** `direct` or `relay-only` ICE for peer-to-peer; `none` over a relay, which has no ICE. */
  readonly iceMode: 'direct' | 'none' | 'relay-only';
  readonly transport: 'relay' | 'trystero';
  readonly turnServers: number;
};

/** The room a transport joins; both fields come from the URL fragment (`chooseRoom`). */
export type TransportRoom = {
  readonly roomId: string;
  readonly secret: string;
};

/** The relay URL named by the page URL or the build, or undefined for peer-to-peer. The query parameter wins. */
export const configuredRelayUrl = (
  href: string,
  buildValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_URL
) => {
  const fromQuery = new URL(href).searchParams.get('relay');

  if (fromQuery !== null && fromQuery !== '') {
    return fromQuery;
  }

  return typeof buildValue === 'string' && buildValue !== ''
    ? buildValue
    : undefined;
};

/**
 * Decides the transport from configuration and returns a function that joins a room with it, or the error that
 * makes the configuration unusable (a relay URL that is not `wss://`, INV-NET-003). Deciding is separate from
 * joining so a bad configuration fails before the match allocates anything.
 */
export const planTransport = (
  href: string,
  buildValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_URL,
  allowlistValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_ALLOWLIST,
  signalingValue: unknown = import.meta.env.PUBLIC_BOTZIN_SIGNALING_URLS,
  stunValue: unknown = import.meta.env.PUBLIC_BOTZIN_STUN_URLS,
  turnValue: unknown = import.meta.env.PUBLIC_BOTZIN_TURN_SERVERS,
  iceModeValue: unknown = import.meta.env.PUBLIC_BOTZIN_ICE_MODE
) => {
  const relayUrl = configuredRelayUrl(href, buildValue);

  if (relayUrl === undefined) {
    const signaling =
      typeof signalingValue === 'string'
        ? signalingValue
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
    const stun =
      typeof stunValue === 'string'
        ? stunValue
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
    if (
      signaling.length === 0 ||
      signaling.some((url) => !('ok' in checkRelayUrl(url)))
    ) {
      return new Error('Configure at least one secure signaling relay URL.');
    }
    if (stun.some((url) => !/^stuns?:[^\s]+$/u.test(url))) {
      return new Error('Invalid STUN URL.');
    }
    let parsed: unknown;
    try {
      parsed =
        typeof turnValue === 'string' && turnValue !== ''
          ? JSON.parse(turnValue)
          : [];
    } catch {
      return new Error('Invalid TURN configuration.');
    }
    if (
      !Array.isArray(parsed) ||
      parsed.some(
        (item: unknown) =>
          typeof item !== 'object' ||
          item === null ||
          !('urls' in item) ||
          typeof item.urls !== 'string' ||
          !/^turns?:[^\s]+$/u.test(item.urls) ||
          !('username' in item) ||
          typeof item.username !== 'string' ||
          !('credential' in item) ||
          typeof item.credential !== 'string'
      )
    ) {
      return new Error('Invalid TURN configuration.');
    }
    const turnServers = parsed as {
      credential: string;
      urls: string;
      username: string;
    }[];
    if (
      iceModeValue !== undefined &&
      iceModeValue !== '' &&
      iceModeValue !== 'direct' &&
      iceModeValue !== 'relay-only'
    ) {
      return new Error('Invalid ICE mode.');
    }
    const iceMode =
      iceModeValue === 'direct'
        ? 'direct'
        : iceModeValue === 'relay-only' || turnServers.length > 0
          ? 'relay-only'
          : 'direct';
    if (iceMode === 'relay-only' && turnServers.length === 0) {
      return new Error('Relay-only ICE requires a TURN server.');
    }
    return {
      /** Joins the room using the configured signaling and ICE servers. */
      connect: (room: TransportRoom): Transport =>
        createTrysteroTransport({
          ...room,
          iceMode,
          relayUrls: signaling,
          stunUrls: stun,
          turnServers
        }),
      info: {
        iceMode,
        transport: 'trystero',
        turnServers: turnServers.length
      } satisfies TransportInfo
    };
  }

  const checked = checkRelayUrl(relayUrl);

  if (!('ok' in checked)) {
    return checked;
  }

  const entries = [
    ...(typeof buildValue === 'string' ? [buildValue] : []),
    ...(typeof allowlistValue === 'string' ? allowlistValue.split(',') : [])
  ];
  const allowed = entries.some((entry) => {
    const candidate = checkRelayUrl(entry.trim());

    return 'ok' in candidate && candidate.url === checked.url;
  });

  if (!allowed) {
    return new Error('Relay URL is not allowed by this game configuration.');
  }

  return {
    /** Joins the room through the relay; frames are encrypted with the room secret before they leave. */
    connect: (room: TransportRoom): Transport =>
      createRelayTransport({ ...room, url: checked.url }),
    info: {
      iceMode: 'none',
      transport: 'relay',
      turnServers: 0
    } satisfies TransportInfo
  };
};
