// spec: docs/specs/ui/classic-menu.md#rank
// The Rank screen's content: the player's own badge and standing on the left, everyone ranked in a virtualized list on
// the right. Pure: the container owns the pages, the account and the strings (ADR 0063).
import {
  observeElementOffset,
  observeElementRect,
  type VirtualItem,
  Virtualizer
} from '@tanstack/virtual-core';
import {
  createEffect,
  createSignal,
  For,
  onSettled,
  Show,
  untrack
} from 'solid-js';

import type { PresetThemeProps } from '../../lib/variants.ts';

import { menuPart } from '../menu.recipe.ts';
import { RoomTeamRoster } from '../room/RoomTeamRoster.tsx';
import {
  RANK_ROW_HEIGHT,
  rankBadgeRecipe,
  rankBoardRecipe,
  rankCardSlotRecipe,
  rankFactsRecipe,
  rankListRecipe,
  rankNameRecipe,
  rankNextRecipe,
  rankPointsRecipe,
  rankPositionRecipe,
  rankRowRecipe,
  rankSelfRecipe,
  rankSkeletonRecipe,
  rankStandingRecipe,
  rankStatusRecipe
} from './rank.recipe.ts';

/** Props of `RankBoard`. */
export type RankBoardProps = PresetThemeProps & {
  /** Team card artwork the hover card uses (`tv01_n`). */
  readonly cardArtSrc: string;
  /** Ranked players in all; the list reserves a row for each, so loading more pages never moves the scrollbar. */
  readonly count: number;
  /** First badge artwork, shown large when there is no `self`. */
  readonly fallbackBadgeSrc: string;
  /** Message of a guest or an unranked player in place of the self panel (the first badge stays). */
  readonly guest: string;
  /** The row to centre on when the list first shows, normally the player's own. */
  readonly initialIndex?: number;
  /** The list's accessible name. */
  readonly label: string;
  /** Called with the first and last row index to have ready (rows in view plus the overscan), when they change. */
  readonly onRange?: (first: number, last: number) => void;
  /** Called when the player asks to load the list again after a failure. */
  readonly onRetry?: () => void;
  /** Ready-mark artwork the room card needs (never drawn on this screen). */
  readonly readyArtSrc: string;
  /** The row at an index, or undefined while its page is still on the way. */
  readonly rowAt: (index: number) => RankBoardRow | undefined;
  /** The player's own standing; absent for a guest or an unranked player. */
  readonly self?: RankBoardSelf;
  /** `loading` before the first page, `error` when it failed, `empty` when nobody is ranked, else `ready`. */
  readonly state: 'empty' | 'error' | 'loading' | 'ready';
  /** Localized status texts. */
  readonly status: {
    readonly empty: string;
    readonly error: string;
    readonly retry: string;
  };
};

/** One ranked player as a row shows it; every string is already localized and formatted. */
export type RankBoardRow = {
  /** Patente badge artwork URL (`lobby/level_0N.png`). */
  readonly badgeSrc: string;
  readonly name: string;
  /** Committed points, formatted. */
  readonly points: string;
  /** The shared position, formatted. */
  readonly position: string;
  /** Localized match record. */
  readonly record?: string;
  /** Whether this row is the signed-in player. */
  readonly self?: boolean;
};

/** The signed-in player's standing for the left half. */
export type RankBoardSelf = {
  readonly badgeSrc: string;
  readonly name: string;
  /** The next patente: its badge and what is missing, e.g. "250 points to go"; absent at the top badge. */
  readonly next?: { readonly badgeSrc: string; readonly label: string };
  readonly points: string;
  readonly position: string;
};

/** Rows kept ready beyond the edge of the view. */
const OVERSCAN = 8;

/** The list's inner size in layout units (the right column of the board): the first paint's viewport. */
const VIEWPORT = { height: 354, width: 437 };

/**
 * The scroll offset that puts row `index` in the middle of the viewport, kept inside the list.
 * @param count the rows in all
 * @param index the row to centre
 * @param height the viewport's height
 * @returns the offset in layout units
 */
const centeredOffset = (
  count: number,
  index: number | undefined,
  height = VIEWPORT.height
) => {
  if (index === undefined || count <= 0) return 0;
  const middle = Math.min(index, count - 1) * RANK_ROW_HEIGHT;
  const offset = middle + RANK_ROW_HEIGHT / 2 - height / 2;
  return Math.max(0, Math.min(offset, count * RANK_ROW_HEIGHT - height));
};

/**
 * Renders the Rank screen: the player's standing, the next patente, and the whole ranking in a virtualized listbox
 * that starts centred on the player. Hovering or focusing a row shows its room player card, name and badge only, in
 * a reserved slot.
 * @param props the board's props
 * @returns the board
 */
export function RankBoard(props: RankBoardProps) {
  let scroller: HTMLDivElement | undefined;
  let centered = false;
  /**
   * The virtualizer is built while rendering with the centred window as its first answer, so the server's markup and
   * the client's first paint hold the same rows; the scroll element joins it on mount.
   */
  const first = untrack(() => ({
    count: props.count,
    index: props.initialIndex
  }));
  const initialOffset = centeredOffset(first.count, first.index);
  const virtualizer = new Virtualizer<HTMLDivElement, Element>({
    count: first.count,
    /** Every row has the same height. */
    estimateSize: () => RANK_ROW_HEIGHT,
    /** The listbox, once it exists (never on the server). */
    getScrollElement: () => scroller ?? null,
    initialOffset,
    initialRect: VIEWPORT,
    observeElementOffset,
    /** Reports the listbox's size, ignoring a 0 x 0 report from a list that is not laid out (hidden, or no layout engine) so the last real size stays. */
    observeElementRect: (instance, callback) =>
      observeElementRect(instance, (rect) => {
        if (rect.height > 0) callback(rect);
      }),
    /** Reads the visible slice whenever the virtualizer's window moves. */
    onChange: () => {
      publish();
    },
    overscan: OVERSCAN,
    /** Writes the offset straight to the listbox. */
    scrollToFn: (offset, { adjustments = 0 }) => {
      if (scroller) scroller.scrollTop = offset + adjustments;
    }
  });
  centered = first.count > 0 && first.index !== undefined;
  const [items, setItems] = createSignal<readonly VirtualItem[]>(
    virtualizer.getVirtualItems()
  );
  const [total, setTotal] = createSignal(virtualizer.getTotalSize());
  const [mounted, setMounted] = createSignal(false);
  const [hovered, setHovered] = createSignal<number | undefined>(undefined);
  const [active, setActive] = createSignal<number | undefined>(undefined);

  /**
   * Scrolls the list to `offset` and tells the virtualizer. The offset is written directly rather than through the
   * virtualizer's frame-based `scrollToIndex`, so the first centring lands in the same pass the data does.
   */
  function scrollTo(offset: number) {
    const element = scroller;
    if (!element) return;
    element.scrollTop = offset;
    element.dispatchEvent(new Event('scroll'));
  }

  /** Reads the visible slice into signals and tells the container which rows to have ready. */
  function publish() {
    const visible = virtualizer.getVirtualItems();
    setItems(visible);
    setTotal(virtualizer.getTotalSize());
    const first = visible[0];
    const last = visible[visible.length - 1];
    if (first && last) props.onRange?.(first.index, last.index);
  }

  onSettled(() => {
    const element = scroller;
    if (!element) return;
    element.scrollTop = initialOffset;
    const stop = virtualizer._didMount();
    virtualizer._willUpdate();
    publish();
    setMounted(true);
    return stop;
  });

  createEffect(
    () => ({
      count: props.count,
      initial: props.initialIndex,
      mounted: mounted(),
      state: props.state
    }),
    ({ count, initial, mounted: ready, state }) => {
      if (!ready) return;
      virtualizer.setOptions({ ...virtualizer.options, count });
      virtualizer._willUpdate();
      publish();
      if (state !== 'ready' || count === 0 || centered) return;
      centered = true;
      const height = scroller?.clientHeight;
      scrollTo(
        centeredOffset(count, initial ?? 0, height === 0 ? undefined : height)
      );
    }
  );

  /** The row the hover card describes: the pointer's, else the keyboard's. */
  const previewIndex = () => hovered() ?? active();
  /** The row the hover card draws, once its page has loaded. */
  const preview = () => {
    const index = previewIndex();
    return index === undefined ? undefined : props.rowAt(index);
  };

  /**
   * Moves the keyboard row like a listbox: arrows, page keys, Home and End.
   * @param event the key event
   */
  const onKeyDown = (event: KeyboardEvent) => {
    const last = props.count - 1;
    if (last < 0) return;
    const page = Math.max(
      1,
      Math.floor((scroller?.clientHeight ?? 0) / RANK_ROW_HEIGHT) - 1
    );
    const current = active() ?? props.initialIndex ?? 0;
    const steps: Record<string, number> = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      End: last,
      Home: 0,
      PageDown: current + page,
      PageUp: current - page
    };
    const wanted = steps[event.key];
    if (wanted === undefined) return;
    event.preventDefault();
    const next = Math.min(last, Math.max(0, wanted));
    setActive(next);
    const measured = scroller?.clientHeight ?? 0;
    const height = measured === 0 ? VIEWPORT.height : measured;
    const top = next * RANK_ROW_HEIGHT;
    const view = scroller?.scrollTop ?? 0;
    if (top < view) scrollTo(top);
    else if (top + RANK_ROW_HEIGHT > view + height)
      scrollTo(top + RANK_ROW_HEIGHT - height);
  };

  return (
    <div
      class={rankBoardRecipe({ preset: props.preset, theme: props.theme })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <div
        class={rankStandingRecipe({
          preset: props.preset,
          theme: props.theme
        })}
      >
        <div
          class={rankSelfRecipe({ preset: props.preset, theme: props.theme })}
          data-rank-self=""
        >
          <img
            alt=""
            class={rankBadgeRecipe({
              preset: props.preset,
              size: 'large',
              theme: props.theme
            })}
            draggable="false"
            src={props.self?.badgeSrc ?? props.fallbackBadgeSrc}
          />
          <Show
            when={props.self}
            fallback={<p class={rankNameRecipe()}>{props.guest}</p>}
          >
            {(self) => (
              <div
                class={rankFactsRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
              >
                <span
                  class={rankPositionRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                >
                  {self().position}
                </span>
                <span
                  class={rankNameRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                >
                  {self().name}
                </span>
                <span
                  class={rankPointsRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                >
                  {self().points}
                </span>
              </div>
            )}
          </Show>
        </div>
        <Show when={props.self?.next}>
          {(next) => (
            <div
              class={rankNextRecipe({
                preset: props.preset,
                theme: props.theme
              })}
              data-rank-next=""
            >
              <img
                alt=""
                class={rankBadgeRecipe({
                  preset: props.preset,
                  size: 'medium',
                  theme: props.theme
                })}
                draggable="false"
                src={next().badgeSrc}
              />
              <span class={rankPointsRecipe({ preset: props.preset })}>
                {next().label}
              </span>
            </div>
          )}
        </Show>
        <div
          aria-hidden="true"
          class={rankCardSlotRecipe({
            preset: props.preset,
            theme: props.theme
          })}
          data-rank-card=""
        >
          <Show when={preview()}>
            {(row) => (
              <RoomTeamRoster
                cardArtSrc={props.cardArtSrc}
                players={[
                  {
                    bare: true,
                    dx: 0,
                    host: false,
                    ht: 0,
                    iq: 0,
                    nickname: row().name,
                    rankArtSrc: row().badgeSrc,
                    ranking: '',
                    ready: false,
                    st: 0
                  }
                ]}
                preset={props.preset}
                readyArtSrc={props.readyArtSrc}
                theme={props.theme}
              />
            )}
          </Show>
        </div>
      </div>
      <div class="relative min-h-0">
        <div
          aria-activedescendant={
            active() === undefined ? undefined : `rank-row-${String(active())}`
          }
          aria-busy={props.state === 'loading' ? 'true' : undefined}
          aria-label={props.label}
          class={rankListRecipe({ preset: props.preset, theme: props.theme })}
          data-rank-list=""
          onFocus={() => {
            if (active() === undefined && props.count > 0)
              setActive(Math.min(props.initialIndex ?? 0, props.count - 1));
          }}
          onKeyDown={onKeyDown}
          ref={(element) => {
            scroller = element;
          }}
          role="listbox"
          tabindex="0"
        >
          <div
            class="relative w-full"
            style={{ height: `${String(total())}px` }}
          >
            <For each={items()} keyed={(item) => item.index}>
              {(item) => (
                <RankRowView
                  active={active() === item().index}
                  count={props.count}
                  index={item().index}
                  onHover={(on) => {
                    setHovered(on ? item().index : undefined);
                  }}
                  onPick={() => {
                    setActive(item().index);
                  }}
                  preset={props.preset}
                  row={props.rowAt(item().index)}
                  start={item().start}
                  theme={props.theme}
                />
              )}
            </For>
          </div>
        </div>
        <Show when={props.state === 'error' || props.state === 'empty'}>
          <div
            class={rankStatusRecipe({
              preset: props.preset,
              theme: props.theme
            })}
            role="status"
          >
            <p>
              {props.state === 'error'
                ? props.status.error
                : props.status.empty}
            </p>
            <Show when={props.state === 'error'}>
              <button
                class={menuPart({
                  class: 'size-auto px-12 py-6',
                  part: 'button'
                })}
                onClick={() => props.onRetry?.()}
                type="button"
              >
                {props.status.retry}
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}

/** One virtual row: the loaded player, or a skeleton while the page is on the way. */
function RankRowView(props: {
  readonly active: boolean;
  readonly count: number;
  readonly index: number;
  readonly onHover: (on: boolean) => void;
  readonly onPick: () => void;
  readonly preset?: RankBoardProps['preset'];
  readonly row: RankBoardRow | undefined;
  readonly start: number;
  readonly theme?: RankBoardProps['theme'];
}) {
  return (
    <div
      // A row whose page is on the way is spacing to a reader: it is no option until it has a name.
      {...(props.row
        ? {
            'aria-posinset': props.index + 1,
            'aria-selected': props.active
              ? ('true' as const)
              : ('false' as const),
            'aria-setsize': props.count,
            role: 'option' as const
          }
        : { 'aria-hidden': 'true' as const, role: 'none' as const })}
      class={rankRowRecipe({ preset: props.preset, theme: props.theme })}
      data-active={props.active ? '' : undefined}
      data-loading={props.row ? undefined : ''}
      data-self={props.row?.self ? '' : undefined}
      id={`rank-row-${String(props.index)}`}
      // eslint-disable-next-line solid/reactivity -- a row's handler is the board's own function, which does not change
      onClick={props.onPick}
      onPointerEnter={() => {
        props.onHover(true);
      }}
      onPointerLeave={() => {
        props.onHover(false);
      }}
      style={{ translate: `0 ${String(props.start)}px` }}
    >
      <Show
        when={props.row}
        fallback={
          <>
            <span class={rankSkeletonRecipe({ preset: props.preset })} />
            <span class={rankSkeletonRecipe({ preset: props.preset })} />
            <span />
          </>
        }
      >
        {(row) => (
          <>
            <span class="text-right tabular-nums">{row().position}</span>
            <span class="flex min-w-0 items-center gap-4">
              <img alt="" class="h-18 w-auto" src={row().badgeSrc} />
              <span class="truncate">{row().name}</span>
            </span>
            <span class="tabular-nums">{row().points}</span>
            <span class="col-span-3 text-[11px] tabular-nums">
              {row().record}
            </span>
          </>
        )}
      </Show>
    </div>
  );
}
