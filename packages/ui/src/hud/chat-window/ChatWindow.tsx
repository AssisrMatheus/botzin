// spec: docs/specs/ui/hud.md#chatwindow
import { createEffect, For, omit, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry } from '../geometry.ts';
import {
  CHAT_LINE_TONES,
  chatWindowParts,
  chatWindowRecipe
} from './chat-window.recipe.ts';

/** One line of the log: its colour code (0 to 6) and its text, the code already taken out. */
export type ChatWindowLine = {
  readonly colour: number;
  readonly text: string;
};

/** Props of `ChatWindow`. */
export type ChatWindowProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /** The log, oldest first; the newest lines show. */
    readonly lines: readonly ChatWindowLine[];
  };

const GEOMETRY = componentGeometry('ChatWindow');

/**
 * The colour class of a line; an unknown code draws in the default colour, as the profile's unset slots do.
 * @param colour the colour code
 * @returns the class
 */
const toneOf = (colour: number): string =>
  CHAT_LINE_TONES[colour] ?? CHAT_LINE_TONES[0];

/**
 * The chat log: the messages over a scrim, each in its colour, the newest at the bottom.
 * @param props the log's props
 * @returns the log element
 */
export function ChatWindow(props: ChatWindowProps) {
  let log: HTMLDivElement | undefined;
  let hovered = false;
  createEffect(
    () => props.lines.at(-1),
    () => {
      // In a reversed column the newest row is at scrollTop zero.
      if (log && !(hovered && log.scrollTop < 0)) log.scrollTop = 0;
    }
  );
  const messages = useContext(MessagesContext);
  const rest = omit(props, 'class', 'lines', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={chatWindowRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      style={GEOMETRY.box}
    >
      <span
        aria-hidden="true"
        class={chatWindowParts.fill}
        style={GEOMETRY.part('fill')}
      />
      <div
        aria-label={resolveText(messages, 'port_aria_chat_log', {})}
        aria-live="polite"
        class={chatWindowParts.list}
        onPointerEnter={() => {
          hovered = true;
        }}
        onPointerLeave={() => {
          hovered = false;
          if (log) log.scrollTop = 0;
        }}
        ref={(element) => {
          log = element;
        }}
        role="log"
        style={GEOMETRY.value('lines')}
      >
        <div class={chatWindowParts.lines}>
          <For each={props.lines} keyed={false}>
            {(line) => (
              <Text
                as="p"
                class={[chatWindowParts.line, toneOf(line().colour)]}
                data-colour={line().colour}
                role="chat"
              >
                {line().text}
              </Text>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}
