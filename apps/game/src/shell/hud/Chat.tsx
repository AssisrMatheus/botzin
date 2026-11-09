// The chat window and the message line (T-176), drawn from the original's own images and bitmap fonts like the rest of
// the Classic HUD (dev only: the sheets come from the dev server, INV-ORIGINALS-002). Rules and evidence:
// `chat-rules.ts`, `docs/research/play-gui.md` "Chat".
import { useEffect, useRef, useState } from 'react';

import { glyphLayout } from '../../renderer/gui-font.ts';
import {
  CHAT_COLOURS,
  CHAT_MAX_LENGTH,
  CHAT_RECTS,
  type ChatLine,
  editRect,
  rowTops,
  wrapLine
} from './chat-rules.ts';
import { GuiText, useGuiFont } from './gui-text.tsx';

/** The log's profile font (`ChatHudMessageProfile`: Arial 16, `customProfiles.cs:41-43`) and the line's (`ChatHudTextProfile`: the default, Arial 14). */
const LOG_FONT = 'Arial_16';
const LINE_FONT = 'Arial_14';

/** `ChatHudTextProfile` and `ChatHudEditProfile` `fontColor "255 245 19"` (`customProfiles.cs:1-32`). */
const LINE_COLOUR = 'rgb(255 245 19)';

/** `MsgGameMsgAll` and `MsgGameMsgTeam` (`lang:283-284`). */
const LABELS = { all: 'ALL:', team: 'TEAM:' } as const;

/** What the chat needs from its owner. */
export type ChatProps = {
  readonly lines: readonly ChatLine[];
  readonly onClose: () => void;
  readonly onSend: (typed: string) => void;
  readonly open: null | { readonly team: boolean };
};

/** The message line: the label, the typed text and a caret, over a real input that takes the keys. */
const MessageLine = ({
  onClose,
  onSend,
  team
}: {
  readonly onClose: () => void;
  readonly onSend: (typed: string) => void;
  readonly team: boolean;
}) => {
  const font = useGuiFont(LINE_FONT);
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const [caret, setCaret] = useState(0);

  useEffect(() => {
    input.current?.focus();
  }, []);

  /** The width of a string in the line's font. */
  const widthOf = (text: string) =>
    font === undefined ? 0 : glyphLayout(font.metrics, text).width;
  const label = team ? LABELS.team : LABELS.all;
  const edit = editRect(widthOf(label));
  const height = font?.metrics.height ?? 14;

  return (
    <div
      className="chat-line"
      data-testid="hud-chat-line"
      style={{
        height: CHAT_RECTS.frame.height,
        left: CHAT_RECTS.frame.left,
        top: CHAT_RECTS.frame.top,
        width: CHAT_RECTS.frame.width
      }}
    >
      <GuiText
        color={LINE_COLOUR}
        font={LINE_FONT}
        height={height + 4}
        justify="left"
        left={CHAT_RECTS.label.left}
        testId="hud-chat-label"
        text={label}
        top={0}
        width={widthOf(label)}
      />
      <GuiText
        color={LINE_COLOUR}
        font={LINE_FONT}
        height={height + 4}
        justify="left"
        left={edit.left}
        testId="hud-chat-typed"
        text={typed}
        top={0}
        width={edit.width}
      />
      <div
        className="chat-caret"
        data-testid="hud-chat-caret"
        style={{
          height,
          left: edit.left + widthOf(typed.slice(0, caret)),
          top: 2
        }}
      />
      <input
        aria-label="Chat message"
        className="chat-input"
        maxLength={CHAT_MAX_LENGTH}
        onChange={(event) => {
          setTyped(event.target.value);
          setCaret(event.target.selectionStart ?? event.target.value.length);
        }}
        onKeyDown={(event) => {
          // The original deactivates the game keyboard while the line is open (`MessageHud::onWake`): the keys stay here.
          event.nativeEvent.stopPropagation();

          if (event.key === 'Enter') {
            onSend(typed);
          } else if (event.key === 'Escape') {
            onClose();
          }
        }}
        onKeyUp={(event) => {
          event.nativeEvent.stopPropagation();
          setCaret(event.currentTarget.selectionStart ?? typed.length);
        }}
        ref={input}
        style={{ left: edit.left, width: edit.width }}
        value={typed}
      />
    </div>
  );
};

/** The log window (always shown in a match, `playGui.cs:22`) and, while open, the message line. */
export const Chat = ({ lines, onClose, onSend, open }: ChatProps) => {
  const font = useGuiFont(LOG_FONT);
  const rows =
    font === undefined
      ? []
      : lines.flatMap((line) =>
          wrapLine(
            line.text,
            CHAT_RECTS.list.width,
            (text) => glyphLayout(font.metrics, text).width
          ).map((text) => ({ colour: line.colour, text }))
        );
  const height = font?.metrics.height ?? 16;
  const tops = rowTops(rows.length, height);
  const { window: box } = CHAT_RECTS;

  return (
    <>
      <div
        className="chat-window"
        data-testid="hud-chat"
        style={{
          height: box.height,
          left: box.left,
          top: box.top,
          width: box.width
        }}
      >
        <div
          className="classic-image"
          style={{
            backgroundImage: import.meta.env.DEV
              ? 'url(/__dev/hud/hudfill.png)'
              : undefined,
            ...CHAT_RECTS.fill
          }}
        />
        {rows.map((row, index) => {
          const [red, green, blue] =
            CHAT_COLOURS[row.colour] ?? CHAT_COLOURS[0];

          return (
            <GuiText
              color={`rgb(${String(red)} ${String(green)} ${String(blue)})`}
              font={LOG_FONT}
              height={height}
              justify="left"
              key={index}
              left={CHAT_RECTS.list.left}
              testId="hud-chat-row"
              text={row.text}
              top={tops[index] ?? 0}
              width={CHAT_RECTS.list.width}
            />
          );
        })}
      </div>
      {open === null ? null : (
        <MessageLine onClose={onClose} onSend={onSend} team={open.team} />
      )}
    </>
  );
};
