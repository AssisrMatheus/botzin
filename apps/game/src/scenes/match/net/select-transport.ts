import type { Transport } from '@botzin/transport/transport';

// Which `Transport` a networked match runs over (T-085, INV-PLATFORM-004). The renderer asks for one and never names an
// implementation: peer-to-peer (Trystero) is the default, and a relay is chosen by configuration alone, either the
// `?relay=<url>` query parameter (a test and development knob) or the `PUBLIC_BOTZIN_RELAY_URL` build variable.
// Neither changes a line of simulation or match code: both implementations meet the same `Transport` contract.
import {
  checkRelayUrl,
  createRelayTransport
} from '@botzin/relay-transport/relay';
import { createTrysteroTransport } from '@botzin/transport/trystero';

import type { Versions } from '../../../engine/versions/versions.ts';

import {
  BUILD_RELEASE,
  CLIENT_BASE
} from '../../../engine/versions/build-versions.ts';
import { DEV } from '../../../engine/versions/compatibility.ts';
import { fetchJson } from '../../../engine/versions/fetch-json.ts';
import { type GateIo, gateVersions } from './version-gate.ts';

/** What `net.info()` reports about the choice, so a test can see which transport ran. */
export type TransportInfo = {
  /** `direct` or `relay-only` ICE for peer-to-peer; `none` over a relay, which has no ICE. */
  readonly iceMode: 'direct' | 'none' | 'relay-only';
  readonly transport: 'relay' | 'trystero';
  readonly turnServers: number;
};

/** The room a transport joins; both fields come from the URL fragment (`chooseRoom`). */
export type TransportRoom = {
  /** The page's I/O for a reload into the match's client: `gateIoOf` of the page's capabilities, or a fake in a test. */
  readonly io: GateIo;
  readonly roomId: string;
  readonly secret: string;
  /** The versions this page declares; defaults to this build's (a test seam). */
  readonly versions?: Versions;
};

/**
 * The versions this page declares in its `hello`: its build's client and assets, and the sim `dev`; the match passes its own
 * versions (`room.versions`), the ones its active-match record carries too.
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const localVersions = (): Versions => ({
  assets: BUILD_RELEASE.assets,
  client: BUILD_RELEASE.client,
  sim: DEV
});

/** The part of the page a reload into the match's client needs: what the page read from its URL, and its `replace`. */
export type GatePage = {
  /** The page's fragment as the page read it (the room's secret: it only ever goes back into a URL fragment). */
  readonly hash: string;
  /** Replaces the page with another URL. */
  readonly replace: (url: string) => void;
  /** The page's query as the page read it. */
  readonly search: string;
};

/**
 * The gate's I/O over the page's capabilities: the client base the build configures, the published-client list, and
 * the page's query, fragment and `replace`. Nothing here reads `location`: the page hands these in.
 */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const gateIoOf = (page: GatePage): GateIo => ({
  clientBase: CLIENT_BASE,
  /** Reads the published-client list (no HTTP cache). */
  fetchReleases: () =>
    fetchJson(`${CLIENT_BASE.replace(/\/+$/u, '')}/releases.json`, fetch),
  hash: page.hash,
  reload: page.replace,
  search: page.search
});

/**
 * What the plan takes from the page, already read from its URL by the page (the match's params carry both): the relay
 * it names and whether it joins a room.
 */
export type RelaySource = {
  /** Whether the page joins an existing room rather than creating one. */
  readonly joining: boolean;
  /** The relay URL the page names, or null for the build's choice. */
  readonly relay: null | string;
};

/** Resolves a same-origin WebSocket path against the page's `baseURI`, or undefined outside an HTTP(S) page. */
export const sameOriginSocketUrl = (
  path: string,
  baseUri: string | undefined = typeof document === 'undefined'
    ? undefined
    : document.baseURI
): string | undefined => {
  if (!baseUri || !/^https?:\/\//u.test(baseUri)) return undefined;
  const url = new URL(path, baseUri);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
};

/** Resolves an origin-relative relay path against the page origin while preserving absolute URLs. */
const resolveRelayUrl = (
  raw: string,
  baseUri: string | undefined = typeof document === 'undefined'
    ? undefined
    : document.baseURI
): string =>
  raw.startsWith('/') ? (sameOriginSocketUrl(raw, baseUri) ?? raw) : raw;

/** The relay URL the page names, else the build's, or undefined for peer-to-peer. The page's choice wins. */
export const configuredRelayUrl = (
  source: RelaySource,
  buildValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_URL
) => {
  const fromQuery = source.relay;

  if (fromQuery !== null && fromQuery !== '') {
    return fromQuery;
  }

  return typeof buildValue === 'string' && buildValue !== ''
    ? buildValue
    : undefined;
};

/** Explicit signaling wins; otherwise both development and production default to the same-origin Worker socket. */
export const pageSignaling = (
  configured: unknown = import.meta.env.PUBLIC_BOTZIN_SIGNALING_URLS,
  baseUri: string | undefined = typeof document === 'undefined'
    ? undefined
    : document.baseURI
) => {
  if (typeof configured === 'string' && configured.trim() !== '') {
    return configured;
  }
  return sameOriginSocketUrl('/classic-signaling', baseUri) ?? configured;
};

/** The two transport implementations a plan may connect with (a test seam: a test passes recording fakes). */
export type TransportFactories = {
  readonly relay: (
    options: Parameters<typeof createRelayTransport>[0]
  ) => Transport;
  readonly trystero: (
    options: Parameters<typeof createTrysteroTransport>[0]
  ) => Transport;
};

/** The real implementations. */
const DEFAULT_FACTORIES: TransportFactories = {
  relay: createRelayTransport,
  trystero: createTrysteroTransport
};

/**
 * Decides the transport from configuration and returns a function that joins a room with it, or the error that
 * makes the configuration unusable (a relay URL that is not `wss://`, INV-NET-003). Deciding is separate from
 * joining so a bad configuration fails before the match allocates anything.
 */
export const planTransport = (
  source: RelaySource,
  buildValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_URL,
  allowlistValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_ALLOWLIST,
  signalingValue: unknown = pageSignaling(),
  stunValue: unknown = import.meta.env.PUBLIC_BOTZIN_STUN_URLS,
  turnValue: unknown = import.meta.env.PUBLIC_BOTZIN_TURN_SERVERS,
  iceModeValue: unknown = import.meta.env.PUBLIC_BOTZIN_ICE_MODE,
  factories: TransportFactories = DEFAULT_FACTORIES
) => {
  const relayUrl = configuredRelayUrl(source, buildValue);
  // Decided now, while the URL still says whether this page created the room: `?host` is replaced by the fragment
  // once the match starts. Only the joiner may reload into the host's client (the room's settings are the host's).
  const { joining } = source;

  /** Declares our versions and holds back any peer whose versions differ (versions.md, "When versions do not fit"). */
  const withVersions = (
    make: (versions: Versions) => Transport,
    room: TransportRoom
  ) => {
    const versions = room.versions ?? localVersions();

    return gateVersions(make(versions), {
      io: room.io,
      joining,
      local: versions,
      room: room.roomId
    });
  };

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
        withVersions(
          (versions) =>
            factories.trystero({
              iceMode,
              relayUrls: signaling,
              roomId: room.roomId,
              secret: room.secret,
              stunUrls: stun,
              turnServers,
              versions
            }),
          room
        ),
      info: {
        iceMode,
        transport: 'trystero',
        turnServers: turnServers.length
      } satisfies TransportInfo
    };
  }

  const checked = checkRelayUrl(resolveRelayUrl(relayUrl));

  if (!('ok' in checked)) {
    return checked;
  }

  const localRelay = sameOriginSocketUrl('/classic-relay');
  const entries = [
    ...(localRelay ? [localRelay] : []),
    ...(typeof buildValue === 'string' && buildValue.trim() !== ''
      ? [resolveRelayUrl(buildValue.trim())]
      : []),
    ...(typeof allowlistValue === 'string'
      ? allowlistValue
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
          .map((entry) => resolveRelayUrl(entry))
      : [])
  ];
  const allowed = entries.some((entry) => {
    const candidate = checkRelayUrl(entry);

    return 'ok' in candidate && candidate.url === checked.url;
  });

  if (!allowed) {
    return new Error('Relay URL is not allowed by this game configuration.');
  }

  return {
    /** Joins the room through the relay; frames are encrypted with the room secret before they leave. */
    connect: (room: TransportRoom): Transport =>
      withVersions(
        (versions) =>
          factories.relay({
            roomId: room.roomId,
            secret: room.secret,
            url: checked.url,
            versions
          }),
        room
      ),
    info: {
      iceMode: 'none',
      transport: 'relay',
      turnServers: 0
    } satisfies TransportInfo
  };
};
