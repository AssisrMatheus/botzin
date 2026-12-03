// spec: docs/specs/ui/classic-menu.md#rank
import { RankBoard, type RankBoardRow } from '@botzin/ui/menu/rank';
import { createSignal, onSettled } from 'solid-js';

import type { RankingPage, RankingViewer } from '../../account/account-api.ts';
import type { AccountSession } from '../../account/account-session.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  entryAt,
  missingPages,
  RANK_PAGE_SIZE,
  type RankPages
} from './rank-pages.ts';

/** How long a scroll must rest before the pages in view are requested, so a fast flick asks for none in between. */
const RANGE_DEBOUNCE_MS = 120;

/** How long a failed page waits before the next scroll may ask for it again. */
const RETRY_AFTER_MS = 3000;

/** Props of `RankContainer`. */
export type RankContainerProps = {
  /** The account session; absent when the account core could not load (the board then shows its failure). */
  readonly account?: Pick<
    AccountSession,
    'ranking' | 'rankingAround' | 'standing' | 'user'
  >;
  /** Base URL of the localized menu art (`MenuData.artRoot`). */
  readonly artRoot: string;
  /** How long a scroll rests before the pages in view load; the tests pass 0. */
  readonly debounceMs?: number;
};

/** The patente badge artwork (`gamelobby.cs:266`, the room card's badge), 1 to 9. */
const badgeArt = (artRoot: string, patent: number) =>
  `${artRoot}/lobby/level_0${String(Math.min(9, Math.max(1, patent)))}.png`;

/** Points as the menu shows them: the service has no floor, the client shows `max(0, points)`. */
const pointsText = (points: number) =>
  m.menu_rank_points({ points: String(Math.max(0, points)) });

/**
 * The Rank screen (the old Help screen's slot, ADR 0063): reads the account service's ranking, starts on the page that
 * holds the signed-in player and loads the pages above and below as the list scrolls.
 * @param props the account session and the art root
 * @returns the board
 */
export function RankContainer(props: RankContainerProps) {
  const [pages, setPages] = createSignal<RankPages>(new Map());
  const [state, setState] = createSignal<
    'empty' | 'error' | 'loading' | 'ready'
  >('loading');
  const [viewer, setViewer] = createSignal<RankingViewer | undefined>(
    undefined
  );
  const [total, setTotal] = createSignal(0);
  const inflight = new Set<number>();
  const failed = new Set<number>();
  let alive = true;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  /** Keeps a page the service answered. */
  const keep = (page: RankingPage) => {
    setPages((current) =>
      new Map(current).set(Math.floor(page.offset / RANK_PAGE_SIZE), page)
    );
  };

  /** Reads the first page: the one holding the player when signed in, else the top of the ranking. */
  const load = async () => {
    const account = props.account;
    if (!account) {
      setState('error');
      return;
    }
    setState('loading');
    failed.clear();
    const signedIn = account.user() !== undefined;
    let result = signedIn
      ? await account.rankingAround()
      : await account.ranking(0);
    // A session that ended since the page opened reads the same ranking as a guest.
    if (result.kind === 'unauthorized') result = await account.ranking(0);
    if (!alive) return;
    if (result.kind !== 'ok') {
      setState('error');
      return;
    }
    setPages(new Map());
    keep(result.value);
    setViewer(result.value.viewer);
    setTotal(result.value.total);
    setState(result.value.total === 0 ? 'empty' : 'ready');
  };

  /** Requests the pages the range still needs. */
  const fill = (first: number, last: number) => {
    const account = props.account;
    if (!account || state() !== 'ready') return;
    for (const page of missingPages({
      failed,
      first,
      inflight,
      last,
      loaded: pages(),
      total: total()
    })) {
      inflight.add(page);
      void account.ranking(page * RANK_PAGE_SIZE).then((result) => {
        inflight.delete(page);
        if (!alive) return;
        if (result.kind === 'ok') {
          keep(result.value);
          return;
        }
        failed.add(page);
        const timer = setTimeout(() => {
          failed.delete(page);
          timers.delete(timer);
        }, RETRY_AFTER_MS);
        timers.add(timer);
      });
    }
  };

  onSettled(() => {
    void load();
    return () => {
      alive = false;
      clearTimeout(debounce);
      for (const timer of timers) clearTimeout(timer);
    };
  });

  /** The row at an index with its text ready, or undefined while its page loads. */
  const rowAt = (index: number): RankBoardRow | undefined => {
    const entry = entryAt(pages(), index);
    if (!entry) return undefined;
    return {
      badgeSrc: badgeArt(props.artRoot, entry.patent),
      name: entry.username,
      points: pointsText(entry.points),
      position: String(entry.position),
      record:
        entry.matches === undefined
          ? undefined
          : rankRecord(entry.matches, entry.wins ?? 0, entry.losses ?? 0),
      self: viewer()?.username.toLowerCase() === entry.username.toLowerCase()
    };
  };

  /** The signed-in player's standing for the left half. */
  const self = () => {
    const own = viewer();
    if (!own) return undefined;
    const next = own.nextPatent;
    return {
      badgeSrc: badgeArt(props.artRoot, own.patent),
      name: own.username,
      ...(next
        ? {
            next: {
              badgeSrc: badgeArt(props.artRoot, next.patent),
              label: m.menu_rank_next({
                points: String(Math.max(0, next.points - own.points))
              })
            }
          }
        : {}),
      points: pointsText(own.points),
      position: String(own.position)
    };
  };

  return (
    <RankBoard
      cardArtSrc={`${props.artRoot}/lobby/tv01_n.png`}
      count={total()}
      fallbackBadgeSrc={badgeArt(
        props.artRoot,
        props.account?.standing()?.patent ?? 1
      )}
      guest={
        props.account?.user() === undefined
          ? m.menu_rank_guest()
          : m.menu_rank_unranked()
      }
      initialIndex={viewer()?.index}
      label={m.menu_rank_list()}
      onRange={(first, last) => {
        clearTimeout(debounce);
        debounce = setTimeout(() => {
          fill(first, last);
        }, props.debounceMs ?? RANGE_DEBOUNCE_MS);
      }}
      onRetry={() => {
        void load();
      }}
      readyArtSrc={`${props.artRoot}/lobby/ready.png`}
      rowAt={rowAt}
      self={self()}
      state={state()}
      status={{
        empty: m.menu_rank_empty(),
        error: m.menu_rank_error(),
        retry: m.menu_rank_retry()
      }}
    />
  );
}

/** Formats lifetime participation and the share of tracked matches won. */
function rankRecord(matches: number, wins: number, losses: number) {
  const tracked = wins + losses;
  const record = m.menu_rank_record({
    losses,
    matches,
    rate: tracked ? `${((100 * wins) / tracked).toFixed(1)}%` : '—',
    wins
  });
  return tracked < matches ? `${record} · ${m.menu_rank_tracked()}` : record;
}
