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

import type { Versions } from '../../../engine/versions/versions.ts';

import {
  BUILD_RELEASE,
  CLIENT_BASE
} from '../../../engine/versions/build-versions.ts';
import { DEV } from '../../../engine/versions/compatibility.ts';
import { fetchJson } from '../../../engine/versions/fetch-json.ts';
import { chooseRoom } from './room.ts';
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
  /** The page's I/O for a reload into the match's client; defaults to the page's (a test seam). */
  readonly io?: GateIo;
  readonly roomId: string;
  readonly secret: string;
  /** The versions this page declares; defaults to this build's (a test seam). */
  readonly versions?: Versions;
};

/**
 * The versions this page declares in its `hello`: its build's client and assets, and the sim the match runs, which is
 * `dev` until the match is a scene with a sim release (the same value `match-engine.ts` writes in the active-match
 * record).
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const localVersions = (): Versions => ({
  assets: BUILD_RELEASE.assets,
  client: BUILD_RELEASE.client,
  sim: DEV
});

/** The page's own I/O for a reload: `location`, `fetch` and the client base the build configures. */
const pageIo = (): GateIo => ({
  clientBase: CLIENT_BASE,
  /** Reads the published-client list (no HTTP cache). */
  fetchReleases: () =>
    fetchJson(`${CLIENT_BASE.replace(/\/+$/u, '')}/releases.json`, fetch),
  hash: location.hash,
  /** Replaces the page with the match's client. */
  reload: (url) => {
    location.replace(url);
  },
  search: location.search
});

/** Whether the page URL joins an existing room (a fragment names it) rather than creating one, as `chooseRoom` decides. */
const isJoining = (href: string) => {
  const url = new URL(href);
  const choice = chooseRoom({
    hash: url.hash,
    host: url.searchParams.has('host')
  });

  return 'kind' in choice && choice.kind === 'join';
};

/**
 * What the plan reads of the page: its URL (`?relay=`, and whether it joins a room), or those two values already read
 * from it (the match's params carry them, T-378).
 */
export type RelaySource =
  | string
  | {
      /** Whether the page joins an existing room rather than creating one. */
      readonly joining: boolean;
      /** The relay URL the page names, or null for the build's choice. */
      readonly relay: null | string;
    };

/** Whether the page joins an existing room: read from its URL, or the value already read from it. */
export const joiningOf = (href: RelaySource): boolean =>
  typeof href === 'string' ? isJoining(href) : href.joining;

/** The relay URL named by the page URL or the build, or undefined for peer-to-peer. The query parameter wins. */
export const configuredRelayUrl = (
  href: RelaySource,
  buildValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_URL
) => {
  const fromQuery =
    typeof href === 'string'
      ? new URL(href).searchParams.get('relay')
      : href.relay;

  if (fromQuery !== null && fromQuery !== '') {
    return fromQuery;
  }

  return typeof buildValue === 'string' && buildValue !== ''
    ? buildValue
    : undefined;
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
  href: RelaySource,
  buildValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_URL,
  allowlistValue: unknown = import.meta.env.PUBLIC_BOTZIN_RELAY_ALLOWLIST,
  signalingValue: unknown = import.meta.env.PUBLIC_BOTZIN_SIGNALING_URLS,
  stunValue: unknown = import.meta.env.PUBLIC_BOTZIN_STUN_URLS,
  turnValue: unknown = import.meta.env.PUBLIC_BOTZIN_TURN_SERVERS,
  iceModeValue: unknown = import.meta.env.PUBLIC_BOTZIN_ICE_MODE,
  factories: TransportFactories = DEFAULT_FACTORIES
) => {
  const relayUrl = configuredRelayUrl(href, buildValue);
  // Decided now, while the URL still says whether this page created the room: `?host` is replaced by the fragment
  // once the match starts. Only the joiner may reload into the host's client (the room's settings are the host's).
  const joining = joiningOf(href);

  /** Declares our versions and holds back any peer whose versions differ (versions.md, "When versions do not fit"). */
  const withVersions = (
    make: (versions: Versions) => Transport,
    room: TransportRoom
  ) => {
    const versions = room.versions ?? localVersions();

    return gateVersions(make(versions), {
      io: room.io ?? pageIo(),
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
