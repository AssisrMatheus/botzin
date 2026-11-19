// The chat window and the message line (T-176), drawn from the original's own images and bitmap fonts like the rest of
// the Classic HUD (dev only: the sheets come from the dev server, INV-ORIGINALS-002). Rules and evidence:
// `chat-rules.ts`, `docs/research/play-gui.md` "Chat".
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';

import {
  CHAT_COLOURS,
  CHAT_MAX_LENGTH,
  CHAT_RECTS,
  type ChatLine,
  editRect,
  rowTops,
  wrapLine
} from './chat-rules.ts';
import { placeStyle, px } from './classic-layout.ts';
import { glyphLayout } from './gui-font-metrics.ts';
import { createGuiFont, GuiText } from './gui-text.tsx';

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

/**
 * The message line: the label, the typed text and a caret, over a real input that takes the keys. The typed text and the
 * caret are the line's own state (INV-UI-001: nothing reads them back); a send hands the text to the owner.
 */
const MessageLine = (props: {
  readonly onClose: () => void;
  readonly onSend: (typed: string) => void;
  readonly team: boolean;
}) => {
  const font = createGuiFont(() => LINE_FONT);
  let input: HTMLInputElement | undefined;
  const [typed, setTyped] = createSignal('');
  const [caret, setCaret] = createSignal(0);

  // The line takes the keys as soon as it opens.
  onSettled(() => {
    input?.focus();
  });

  /** The width of a string in the line's font. */
  const widthOf = (text: string) => {
    const loaded = font();

    return loaded === undefined ? 0 : glyphLayout(loaded.metrics, text).width;
  };
  const label = createMemo(() => (props.team ? LABELS.team : LABELS.all));
  const edit = createMemo(() => editRect(widthOf(label())));
  const height = createMemo(() => font()?.metrics.height ?? 14);

  return (
    <div
      class="chat-line"
      data-testid="hud-chat-line"
      style={placeStyle(CHAT_RECTS.frame)}
    >
      <GuiText
        color={LINE_COLOUR}
        font={LINE_FONT}
        height={height() + 4}
        justify="left"
        left={CHAT_RECTS.label.left}
        testId="hud-chat-label"
        text={label()}
        top={0}
        width={widthOf(label())}
      />
      <GuiText
        color={LINE_COLOUR}
        font={LINE_FONT}
        height={height() + 4}
        justify="left"
        left={edit().left}
        testId="hud-chat-typed"
        text={typed()}
        top={0}
        width={edit().width}
      />
      <div
        class="chat-caret"
        data-testid="hud-chat-caret"
        style={{
          height: px(height()),
          left: px(edit().left + widthOf(typed().slice(0, caret()))),
          top: px(2)
        }}
      />
      <input
        aria-label="Chat message"
        class="chat-input"
        maxlength={CHAT_MAX_LENGTH}
        onInput={(event) => {
          const { selectionStart, value } = event.currentTarget;

          setTyped(value);
          setCaret(selectionStart ?? value.length);
        }}
        onKeyDown={(event) => {
          // The original deactivates the game keyboard while the line is open (`MessageHud::onWake`): the keys stay here.
          event.stopPropagation();

          if (event.key === 'Enter') {
            props.onSend(typed());
          } else if (event.key === 'Escape') {
            props.onClose();
          }
        }}
        onKeyUp={(event) => {
          event.stopPropagation();
          setCaret(event.currentTarget.selectionStart ?? typed().length);
        }}
        ref={(element) => {
          input = element;
        }}
        style={{ left: px(edit().left), width: px(edit().width) }}
        value={typed()}
      />
    </div>
  );
};

/** A log row's colour (`CHAT_COLOURS`, the first for an unknown index) as a CSS colour. */
const rowColour = (colour: number) => {
  const [red, green, blue] = CHAT_COLOURS[colour] ?? CHAT_COLOURS[0];

  return `rgb(${String(red)} ${String(green)} ${String(blue)})`;
};

/** The log window (always shown in a match, `playGui.cs:22`) and, while open, the message line. */
export const Chat = (props: ChatProps) => {
  const font = createGuiFont(() => LOG_FONT);
  // The log's rows, wrapped to the list's width in the log's font: made again when a line arrives or the font loads.
  const rows = createMemo(() => {
    const loaded = font();

    return loaded === undefined
      ? []
      : props.lines.flatMap((line) =>
          wrapLine(
            line.text,
            CHAT_RECTS.list.width,
            (text) => glyphLayout(loaded.metrics, text).width
          ).map((text) => ({ colour: line.colour, text }))
        );
  });
  const height = createMemo(() => font()?.metrics.height ?? 16);
  const tops = createMemo(() => rowTops(rows().length, height()));

  return (
    <>
      <div
        class="chat-window"
        data-testid="hud-chat"
        style={placeStyle(CHAT_RECTS.window)}
      >
        <div
          class="classic-image"
          style={{
            'background-image': import.meta.env.DEV
              ? 'url(/__dev/hud/hudfill.png)'
              : undefined,
            ...placeStyle(CHAT_RECTS.fill)
          }}
        />
        <For each={rows()} keyed={false}>
          {(row, index) => (
            <GuiText
              color={rowColour(row().colour)}
              font={LOG_FONT}
              height={height()}
              justify="left"
              left={CHAT_RECTS.list.left}
              testId="hud-chat-row"
              text={row().text}
              top={tops()[index] ?? 0}
              width={CHAT_RECTS.list.width}
            />
          )}
        </For>
      </div>
      <Show when={props.open}>
        {(open) => (
          <MessageLine
            onClose={props.onClose}
            onSend={props.onSend}
            team={open().team}
          />
        )}
      </Show>
    </>
  );
};
