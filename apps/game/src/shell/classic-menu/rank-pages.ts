// spec: docs/specs/ui/classic-menu.md#rank
// Page arithmetic of the Rank screen: the account service answers 50 rows from a multiple of 50 (`GET ranking`,
// `docs/specs/networking/accounts.md#progression`), the list holds a row for every ranked player, and pages load as
// rows come into view.
import type { RankingEntry, RankingPage } from '../../account/account-api.ts';

/** Rows per page, as the service answers them. */
export const RANK_PAGE_SIZE = 50;

/** Loaded pages by their zero-based number (`offset / 50`). */
export type RankPages = ReadonlyMap<number, RankingPage>;

/**
 * The page number that holds a row.
 * @param index the zero-based row
 * @returns the page number
 */
export const pageOf = (index: number) => Math.floor(index / RANK_PAGE_SIZE);

/**
 * The ranking entry at a row, once its page has loaded.
 * @param pages the loaded pages
 * @param index the zero-based row
 * @returns the entry, or undefined while its page is missing
 */
export const entryAt = (
  pages: RankPages,
  index: number
): RankingEntry | undefined => {
  const page = pages.get(pageOf(index));
  return page?.entries[index - page.offset];
};

/**
 * The pages a range of rows still needs, nearest to the middle of the range first, so the rows the player is looking
 * at fill before the ones above and below.
 * @param options the loaded and in-flight pages, the range and the ranking size
 * @param options.failed the pages whose last request failed (retried only by an explicit retry)
 * @param options.first the first row wanted
 * @param options.inflight the pages being requested now
 * @param options.last the last row wanted
 * @param options.loaded the loaded pages
 * @param options.total the ranked players in all
 * @returns the page numbers to request
 */
export const missingPages = (options: {
  readonly failed: ReadonlySet<number>;
  readonly first: number;
  readonly inflight: ReadonlySet<number>;
  readonly last: number;
  readonly loaded: RankPages;
  readonly total: number;
}) => {
  const lastRow = Math.min(options.last, options.total - 1);
  if (lastRow < options.first || options.first < 0) return [];
  const middle = (options.first + lastRow) / 2;
  const wanted: number[] = [];
  for (let page = pageOf(options.first); page <= pageOf(lastRow); page += 1) {
    if (
      !options.loaded.has(page) &&
      !options.inflight.has(page) &&
      !options.failed.has(page)
    )
      wanted.push(page);
  }
  /** Distance of a page's middle from the middle of the range. */
  const centre = (page: number) =>
    Math.abs(page * RANK_PAGE_SIZE + RANK_PAGE_SIZE / 2 - middle);
  return wanted.toSorted((a, b) => centre(a) - centre(b));
};
