import { DEBUG_BUILD } from '../debug/debug-build.ts';
import { readPageParams } from './_page-params.ts';
import { gameLink } from './_release-query.ts';

/** The public address identifies the round. Its authenticated setup stays in the browser. */
// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
export const matchAddress = (setup: URL) => {
  const url = gameLink(setup.href);
  const assigned = setup.searchParams.get('match');
  const room = new URLSearchParams(setup.hash.slice(1)).get('r');
  const round =
    (assigned === '' ? null : assigned) ?? room ?? crypto.randomUUID();
  url.searchParams.set('match', round);
  return url;
};

/** Keeps standalone setup in this tab's history entry, separate from its request URL. */
const storeSetup = (
  page: Window,
  setup: URL,
  method: 'pushState' | 'replaceState'
) => {
  const address = matchAddress(setup);
  page.history[method](
    {
      matchId: address.searchParams.get('match'),
      setupHash: setup.hash,
      setupSearch: setup.search
    },
    '',
    address.href
  );
};

/** Starts an offline or lobby-assigned game in a new history entry; reload can recover its private inputs. */
export const launchStandaloneMatch = (page: Window, setupHref: string) => {
  storeSetup(page, new URL(setupHref), 'pushState');
  page.location.reload();
};

/** Imports a legacy match link once. Debug fixtures and the internal benchmark frame use direct inputs. */
export const openMatchEntry = (page: Window) => {
  const setup = new URL(page.location.href);
  if (
    !DEBUG_BUILD &&
    setup.searchParams.get('match') === '' &&
    !(
      page.frameElement?.localName === 'iframe' &&
      setup.searchParams.get('benchmarkScene') === '1'
    )
  ) {
    storeSetup(page, setup, 'replaceState');
  }
  return readMatchEntry(page.location, page.history.state);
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
      ...readPageParams({ hash: entry.setupHash, search: entry.setupSearch }),
      search: page.search
    };
  }
  return { ...readPageParams(page), match: null };
};
