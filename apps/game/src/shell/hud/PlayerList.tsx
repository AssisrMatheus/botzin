// The player list of the Classic HUD (T-161): `PlayerListGui` at its authored rectangle, drawn from the original's
// fill and border images and its Arial 14 bitmap font (dev only, INV-ORIGINALS-002). Props in, markup out.
import { createMemo, For } from 'solid-js';

import { placeStyle, px, relativeRect } from './classic-layout.ts';
import { GuiText } from './gui-text.tsx';
import {
  BORDER_IMAGE,
  borderPieces,
  clientsSame,
  COLUMNS,
  FONT_HEIGHT,
  HEADER_COLOR,
  LIST,
  type PlayerListClient,
  playerListRows,
  ROW_COLOR,
  ROW_COLOR_TEAM1,
  ROW_HEIGHT,
  VISIBLE_ROWS
} from './player-list.ts';

/** `$Str::MsgPlayerListMsg` (`lang/en-us.lng:239`): one string, spaces set the columns. */
const HEADER = 'Name                 Points   Botz';

/** The dev server's original-image route (INV-ORIGINALS-002); production builds have none. */
const image = (name: string) =>
  import.meta.env.DEV ? `url(/__dev/hud/${name})` : undefined;

/** The props: the client lines the rows come from, and the box the list is placed in (`relativeRect` edges). */
export type PlayerListProps = {
  readonly box: { readonly height: number; readonly width: number };
  readonly clients: readonly PlayerListClient[];
};

/** One border piece: its slice of the border image, scaled to the piece's rectangle. */
const pieceStyle = ({
  destination,
  source
}: ReturnType<typeof borderPieces>[number]) => {
  const scaleX = destination.width / source.width;
  const scaleY = destination.height / source.height;

  return {
    'background-image': image('playerlistHudBorderArray.png'),
    'background-position': `${px(-source.left * scaleX)} ${px(-source.top * scaleY)}`,
    'background-size': `${px(BORDER_IMAGE.width * scaleX)} ${px(BORDER_IMAGE.height * scaleY)}`,
    ...placeStyle(destination)
  };
};

/** The list as `PlayerListGui` draws it: fill, header and rows, then the border over them. */
export const PlayerList = (props: PlayerListProps) => {
  // The same clients give the same rows: a match update that leaves the list alone makes no row elements (T-331).
  const clients = createMemo(() => props.clients, { equals: clientsSame });
  const rows = createMemo(() =>
    playerListRows(clients()).slice(0, VISIBLE_ROWS)
  );
  const border = createMemo(() => relativeRect(LIST.border, props.box));
  const pieces = createMemo(() =>
    borderPieces(border().width, border().height)
  );

  return (
    <div data-testid="hud-player-list">
      <div
        class="classic-image"
        style={{
          'background-image': image('hudfill.png'),
          ...placeStyle(relativeRect(LIST.fill, props.box))
        }}
      />
      <GuiText
        {...relativeRect(LIST.header, props.box)}
        color={HEADER_COLOR}
        font="Arial_14"
        justify="left"
        testId="hud-player-list-header"
        text={HEADER}
      />
      <For each={rows()} keyed={(row) => row.id}>
        {(row, index) => (
          <div data-testid="hud-player-list-row">
            <For each={COLUMNS}>
              {(column) => (
                <GuiText
                  {...relativeRect(
                    {
                      height: FONT_HEIGHT,
                      left: LIST.rows.left + column.x,
                      top: LIST.rows.top + index() * ROW_HEIGHT,
                      width: column.width
                    },
                    props.box
                  )}
                  color={row().red ? ROW_COLOR_TEAM1 : ROW_COLOR}
                  font="Arial_14"
                  justify="left"
                  testId={`hud-player-list-${String(row().id)}-${column.key}`}
                  text={row()[column.key]}
                />
              )}
            </For>
          </div>
        )}
      </For>
      <div
        style={{
          ...placeStyle(border()),
          position: 'absolute'
        }}
      >
        <For each={pieces()} keyed={false}>
          {(piece) => <div class="classic-image" style={pieceStyle(piece())} />}
        </For>
      </div>
    </div>
  );
};
