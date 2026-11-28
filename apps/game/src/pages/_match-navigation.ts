import { DEBUG_BUILD } from '../debug/debug-build.ts';
import { DEFAULT_SIM } from '../engine/versions/build-versions.ts';
import { allowLeave } from '../shell/leave-guard.ts';
import {
  type MatchAttributes,
  readPageParams,
  withAttributes
} from './_page-params.ts';
import { gameLink } from './_release-query.ts';
import {
  playerAdmission,
  prepareAdmission,
  watchLink
} from './_spectator-link.ts';

/** The public address identifies the round. Its authenticated setup stays in the browser. */
// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
export const matchAddress = (setup: URL, page: Window) => {
  const url = gameLink(setup.href);
  const assigned = setup.searchParams.get('match');
  const room = new URLSearchParams(setup.hash.slice(1)).get('r');
  const round =
    (assigned === '' ? null : assigned) ?? room ?? crypto.randomUUID();
  url.searchParams.set('match', round);
  const admission = playerAdmission(page, round);
  if (!admission) return url;
  const fragment = new URLSearchParams({ watch: admission.key });
  for (const name of ['sim', 'relay']) {
    const value = setup.searchParams.get(name);
    if (value && (name !== 'sim' || value !== DEFAULT_SIM))
      fragment.set(name, value);
  }
  url.hash = fragment.toString();
  return url;
};

/**
 * Keeps standalone setup in this tab's history entry, separate from its request URL. The attributes live there too,
 * never in a URL, so a reload restores them (T-506).
 */
const storeSetup = async (
  page: Window,
  setup: URL,
  method: 'pushState' | 'replaceState',
  attributes?: MatchAttributes
) => {
  const fragment = new URLSearchParams(setup.hash.slice(1));
  const assigned = setup.searchParams.get('match');
  const round =
    (assigned === '' ? null : assigned) ??
    fragment.get('r') ??
    crypto.randomUUID();
  setup.searchParams.set('match', round);
  const secret = fragment.get('s');
  await prepareAdmission(page, round, secret ?? undefined);
  const address = matchAddress(setup, page);
  page.history[method](
    {
      ...(attributes === undefined ? {} : { attributes }),
      matchId: address.searchParams.get('match'),
      setupHash: setup.hash,
      setupSearch: setup.search
    },
    '',
    address.href
  );
};

/**
 * Starts an offline or lobby-assigned game in a new history entry; reload can recover its private inputs.
 * `attributes` holds the player's saved allocation (and a room's seats), which no URL carries.
 */
// spec: docs/specs/game/player-attributes.md#validation
export const launchStandaloneMatch = async (
  page: Window,
  setupHref: string,
  attributes?: MatchAttributes
) => {
  await storeSetup(page, new URL(setupHref), 'pushState', attributes);
  allowLeave(() => {
    page.location.reload();
  });
};

/** Imports a legacy match link once. Debug fixtures and the internal benchmark frame use direct inputs. */
export const openMatchEntry = async (page: Window) => {
  const setup = new URL(page.location.href);
  if (
    !DEBUG_BUILD &&
    setup.searchParams.get('match') === '' &&
    !(
      page.frameElement?.localName === 'iframe' &&
      setup.searchParams.get('benchmarkScene') === '1'
    )
  ) {
    await storeSetup(page, setup, 'replaceState');
  }
  return readMatchEntry(page.location, page.history.state);
};

/**
 * Reads the attributes a history entry stored; anything else reads as none, and `resolve` validates what it gets.
 * @param raw the entry's `attributes` value
 * @returns the stored attributes
 */
const attributesOf = (raw: unknown): MatchAttributes => {
  if (raw === null || typeof raw !== 'object') return {};
  const local = 'local' in raw ? raw.local : undefined;
  const seats =
    'seats' in raw && Array.isArray(raw.seats) ? raw.seats : undefined;
  return {
    ...(local === undefined ? {} : { local }),
    ...(seats === undefined ? {} : { seats })
  };
};

/** A copied round ID alone carries no assignment. The Classic menu can recover a seat through the directory. */
export const readMatchEntry = (
  page: Pick<Location, 'hash' | 'search'>,
  entry: unknown
) => {
  const query = new URLSearchParams(page.search);
  const id = query.get('match');
  if (
    !id ||
    ((import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
      query.has('roster'))
  )
    return readPageParams(page);
  if (
    entry &&
    typeof entry === 'object' &&
    'matchId' in entry &&
    entry.matchId === id &&
    'setupSearch' in entry &&
    typeof entry.setupSearch === 'string' &&
    'setupHash' in entry &&
    typeof entry.setupHash === 'string'
  ) {
    return {
      ...withAttributes(
        readPageParams({ hash: entry.setupHash, search: entry.setupSearch }),
        'attributes' in entry ? attributesOf(entry.attributes) : {}
      ),
      invitation: watchLink(page),
      search: page.search
    };
  }
  return { ...readPageParams(page), match: null };
};
