// The player list of the Classic HUD (T-161): `PlayerListGui` at its authored rectangle, drawn from the original's
// fill and border images and its Arial 14 bitmap font (dev only, INV-ORIGINALS-002). Props in, markup out.
import { type CSSProperties, memo, useMemo } from 'react';

import type { Rect } from './classic-layout.ts';

import { relativeRect } from './classic-layout.ts';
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

/** Pixel style of a rectangle. */
const place = ({ height, left, top, width }: Rect) =>
  ({ height, left, top, width }) satisfies CSSProperties;

/** The list as `PlayerListGui` draws it: fill, header and rows, then the border over them. */
export const PlayerList = memo(
  ({ box, clients }: PlayerListProps) => {
    const rows = useMemo(() => playerListRows(clients), [clients]);
    const border = relativeRect(LIST.border, box);
    const fill = relativeRect(LIST.fill, box);
    const pieces = borderPieces(border.width, border.height);

    return (
      <div data-testid="hud-player-list">
        <div
          className="classic-image"
          style={{
            backgroundImage: image('hudfill.png'),
            ...place(fill)
          }}
        />
        <GuiText
          {...relativeRect(LIST.header, box)}
          color={HEADER_COLOR}
          font="Arial_14"
          justify="left"
          testId="hud-player-list-header"
          text={HEADER}
        />
        {rows.slice(0, VISIBLE_ROWS).map((row, index) => (
          <div data-testid="hud-player-list-row" key={row.id}>
            {COLUMNS.map((column) => (
              <GuiText
                {...relativeRect(
                  {
                    height: FONT_HEIGHT,
                    left: LIST.rows.left + column.x,
                    top: LIST.rows.top + index * ROW_HEIGHT,
                    width: column.width
                  },
                  box
                )}
                color={row.red ? ROW_COLOR_TEAM1 : ROW_COLOR}
                font="Arial_14"
                justify="left"
                key={column.key}
                testId={`hud-player-list-${String(row.id)}-${column.key}`}
                text={row[column.key]}
              />
            ))}
          </div>
        ))}
        <div
          style={{
            height: border.height,
            left: border.left,
            position: 'absolute',
            top: border.top,
            width: border.width
          }}
        >
          {pieces.map(({ destination, source }, index) => {
            const scaleX = destination.width / source.width;
            const scaleY = destination.height / source.height;

            return (
              <div
                className="classic-image"
                key={index}
                style={{
                  backgroundImage: image('playerlistHudBorderArray.png'),
                  backgroundPosition: `${String(-source.left * scaleX)}px ${String(-source.top * scaleY)}px`,
                  backgroundSize: `${String(BORDER_IMAGE.width * scaleX)}px ${String(BORDER_IMAGE.height * scaleY)}px`,
                  ...place(destination)
                }}
              />
            );
          })}
        </div>
      </div>
    );
  },
  // Skipped while the same rows would be drawn in the same box: a render of the Classic HUD for another value (the
  // clock, the angle) makes no row elements (T-331).
  (previous, next) =>
    previous.box.height === next.box.height &&
    previous.box.width === next.box.width &&
    clientsSame(previous.clients, next.clients)
);
