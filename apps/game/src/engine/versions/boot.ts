// The boot check: what the page does before it loads any scene, given its own versions, the active-match record, the
// published clients and the URL (versions.md, "Opening the game during a match"). `decideBoot` is pure; `bootVersions`
// does the reads and the reload at the edge, with every I/O passed in.

import { parseRoomFragment } from '@botzin/transport/room-url';

import type {
  ActiveMatchRecord,
  RecordStorage,
  RejoinEntry
} from './active-match.ts';
import type { Versions } from './versions.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  clearActiveMatch,
  readActiveMatch,
  readRejoin,
  rejoinLink
} from './active-match.ts';
import { parseClientReleases, ReleaseFileError } from './release-files.ts';

/** What the boot check decided. */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export type BootDecision =
  | {
      /**
       * The record's client is this page's, the fragment does not carry that room and its seat can still be
       * reclaimed: offer the match page's own link.
       */
      readonly kind: 'invite';
      readonly link: string;
      readonly room: string;
      /** When the seat's grace ends (epoch ms): the link leads nowhere after it. */
      readonly until: number;
    }
  | {
      /**
       * The record names another client but the published list could not be read (offline, or the CDN failed): the
       * record is kept, since the client may still be published, and the page says so.
       */
      readonly kind: 'unavailable';
      readonly reason: string;
    }
  | {
      /**
       * The seat's grace ran out since the match page last ran (or no link was kept): the peers removed the seat, so
       * the room no longer exists for this device. The record is cleared and the page loads as usual, saying nothing.
       */
      readonly kind: 'expired';
    }
  | {
      /** No record: load as usual. */
      readonly kind: 'continue';
    }
  | {
      /** The record's client is this page's and the fragment carries that room: rejoin it. */
      readonly kind: 'rejoin';
      readonly room: string;
    }
  | {
      /** The record names a client that is no longer published: the record was cleared, and the page says why. */
      readonly kind: 'cleared';
      readonly reason: string;
    }
  | {
      /** The record names another published client: reload into its URL, keeping the query and the fragment. */
      readonly kind: 'reload';
      readonly url: string;
    };

/** A client version's URL: `<client base>/<version>/` with this page's query and fragment (the room secret). */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const clientUrl = (
  clientBase: string,
  version: string,
  search: string,
  hash: string
) => {
  const query = new URLSearchParams(search);
  if (query.has('version')) {
    query.set('version', version);
    return `?${query.toString()}${hash}`;
  }
  return `${clientBase.replace(/\/+$/u, '')}/${encodeURIComponent(version)}/${search}${hash}`;
};

/**
 * Decides the boot step from the page's versions, the record (if any), the rejoin entry (if any) at `now` (epoch ms),
 * the published clients (undefined when they could not be read) and the page's query and fragment.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const decideBoot = (input: {
  readonly clientBase: string;
  readonly hash: string;
  readonly now: number;
  readonly page: Pick<Versions, 'client'>;
  readonly published: readonly string[] | undefined;
  readonly record: ActiveMatchRecord | undefined;
  readonly rejoin: RejoinEntry | undefined;
  readonly search: string;
}): BootDecision => {
  const { record } = input;

  if (record === undefined) {
    return { kind: 'continue' };
  }

  const required = record.versions.client;
  const fragment = parseRoomFragment(input.hash);
  const opensRoom =
    !(fragment instanceof Error) && fragment.roomId === record.room;
  const rejoin = rejoinLink(input.rejoin, record.room, input.now);

  // An entry for this room whose seat grace ran out: nothing is left to reopen, on this client or another. A page that
  // opens the room itself still rejoins it.
  if (
    rejoin === undefined &&
    input.rejoin?.room === record.room &&
    !(opensRoom && required === input.page.client)
  ) {
    return { kind: 'expired' };
  }

  if (required !== input.page.client) {
    if (input.published === undefined) {
      return {
        kind: 'unavailable',
        reason: m.port_boot_unavailable({ required, room: record.room })
      };
    }

    if (!input.published.includes(required)) {
      return {
        kind: 'cleared',
        reason: m.port_boot_cleared({ required, room: record.room })
      };
    }

    return {
      kind: 'reload',
      url: clientUrl(input.clientBase, required, input.search, input.hash)
    };
  }

  if (opensRoom) {
    return { kind: 'rejoin', room: record.room };
  }

  return rejoin === undefined
    ? { kind: 'expired' }
    : { kind: 'invite', ...rejoin, room: record.room };
};

/**
 * Reads the published client versions through `fetchReleases`: undefined when the list cannot be read (the fetch
 * failed or the file is malformed).
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const readPublishedClients = async (
  fetchReleases: () => Promise<unknown>
): Promise<readonly string[] | undefined> => {
  const releases = parseClientReleases(
    await fetchReleases().catch(() => undefined)
  );

  return releases instanceof ReleaseFileError ? undefined : releases.clients;
};

/** The page's I/O the boot check uses: storage, the clock, the published-client list, the URL and a reload. */
export type BootIo = {
  readonly clientBase: string;
  /** Reads `<client base>/releases.json` (no-cache), or an error. */
  readonly fetchReleases: () => Promise<unknown>;
  readonly hash: string;
  /** The wall clock (epoch ms) the rejoin entry's `seen` is compared with (`Date.now`). */
  readonly now: () => number;
  /** Replaces the page with another URL (`location.replace`). */
  readonly reload: (url: string) => void;
  readonly search: string;
  readonly storage: RecordStorage;
};

/** What the page acts on: every decision but a reload, after which nothing more runs on the page. */
export type PageDecision = Exclude<BootDecision, { readonly kind: 'reload' }>;

/**
 * Runs the boot check before the first scene: reads the record, and when it names another client, the published
 * list; then reloads, clears the record or returns the decision for the page to act on (rejoin, ask for an invite or
 * say why the record was cleared or kept). A reload replaces the page, so on a reload the returned promise never
 * settles: nothing after the boot check runs on a page that is being replaced (step 2; T-366 escalation: the stop is
 * pinned here by a unit test rather than left to the shell).
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const bootVersions = async (
  page: Pick<Versions, 'client'>,
  io: BootIo
): Promise<PageDecision> => {
  const record = readActiveMatch(io.storage);
  const rejoin = readRejoin(io.storage);
  const now = io.now();
  let published: readonly string[] | undefined;

  if (
    record !== undefined &&
    record.versions.client !== page.client &&
    (rejoin?.room !== record.room ||
      rejoinLink(rejoin, record.room, now) !== undefined)
  ) {
    published = await readPublishedClients(io.fetchReleases);
  }

  const decision = decideBoot({
    clientBase: io.clientBase,
    hash: io.hash,
    now,
    page,
    published,
    record,
    rejoin,
    search: io.search
  });

  if (decision.kind === 'reload') {
    io.reload(decision.url);

    return new Promise<never>(() => {
      // Never settles: the page is being replaced by the required client.
    });
  }

  if (decision.kind === 'cleared' || decision.kind === 'expired') {
    clearActiveMatch(io.storage);
  }

  return decision;
};

/**
 * The notice the page shows for a decision, or undefined when it shows none: why the record was cleared, that the
 * published list could not be read (step 4), or the request to open the invite link (step 3).
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const bootNotice = (decision: PageDecision): string | undefined => {
  switch (decision.kind) {
    case 'cleared':
    case 'unavailable': {
      return decision.reason;
    }
    case 'continue':
    case 'expired':
    case 'rejoin': {
      return undefined;
    }
    case 'invite': {
      return m.port_boot_invite({ room: decision.room });
    }
  }
};

/**
 * The notice a page that can show a link shows for a decision: the whole text links to the match page while its seat
 * can still be reclaimed; every other decision has no link (`bootNotice` holds their text).
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const bootLink = (
  decision: PageDecision
):
  | undefined
  | { readonly href: string; readonly text: string; readonly until: number } =>
  decision.kind === 'invite'
    ? {
        href: decision.link,
        text: m.port_boot_rejoin({ room: decision.room }),
        until: decision.until
      }
    : undefined;
