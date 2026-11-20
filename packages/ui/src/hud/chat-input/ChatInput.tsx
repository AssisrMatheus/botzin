// spec: docs/specs/ui/hud.md#chatinput
import { omit, onSettled, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry } from '../geometry.ts';
import {
  CHAT_INPUT_MAX_LENGTH,
  chatInputParts,
  chatInputRecipe
} from './chat-input.recipe.ts';

/** Which line is open: everyone's (`toggleMessageHud`, `u`) or the team's (`teamMessageHud`, `y`). */
export type ChatChannel = 'all' | 'team';

/** Props of `ChatInput`. */
export type ChatInputProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /** The longest message (default 120, `MessageHud_Edit.maxLength`). */
    readonly maxLength?: number;
    /** Escape: the line closes without sending (`MessageHud::close`). */
    readonly onClose?: () => void;
    /** Enter: the typed text, as typed (`MessageHud_Edit::eval`); the owner trims, sends and closes. */
    readonly onSend?: (text: string) => void;
    /** The open line's channel, or null while the line is closed (default). */
    readonly open?: ChatChannel | null;
    /** Overrides the "CHAT" header. */
    readonly title?: string;
  };

const GEOMETRY = componentGeometry('ChatInput');

/**
 * The chat strip: the CHAT header and the trough, and, while open, the message line in it.
 * @param props the strip's props
 * @returns the strip element
 */
export function ChatInput(props: ChatInputProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'maxLength',
    'onClose',
    'onSend',
    'open',
    'preset',
    'theme',
    'title'
  );
  return (
    <div
      {...rest}
      class={chatInputRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-open={props.open ?? undefined}
      style={GEOMETRY.box}
    >
      <span
        aria-hidden="true"
        class={chatInputParts.header}
        style={GEOMETRY.part('header')}
      />
      <span
        aria-hidden="true"
        class={chatInputParts.divider}
        style={GEOMETRY.part('divider')}
      />
      <span
        aria-hidden="true"
        class={chatInputParts.trough}
        style={GEOMETRY.part('trough')}
      />
      <span
        aria-hidden="true"
        class={chatInputParts.rule}
        style={GEOMETRY.part('rule')}
      />
      <Text
        aria-hidden="true"
        class={chatInputParts.label}
        role="hud-label-strong"
        style={GEOMETRY.label('title')}
        trim
      >
        {resolveText(messages, 'hud_chat', {}, props.title)}
      </Text>
      <Show when={props.open ?? null}>
        {(channel) => (
          <MessageLine
            channel={channel()}
            maxLength={props.maxLength ?? CHAT_INPUT_MAX_LENGTH}
            onClose={props.onClose}
            onSend={props.onSend}
          />
        )}
      </Show>
    </div>
  );
}

/**
 * The open message line: its prompt and the field, which takes the keys as soon as it opens. The typed text is the
 * field's own (an uncontrolled input; nothing reads it back until Enter).
 * @param props the line's channel and handlers
 * @param props.channel the open channel
 * @param props.maxLength the longest message
 * @param props.onClose called on Escape
 * @param props.onSend called on Enter with the typed text
 * @returns the line
 */
function MessageLine(props: {
  readonly channel: ChatChannel;
  readonly maxLength: number;
  readonly onClose?: (() => void) | undefined;
  readonly onSend?: ((text: string) => void) | undefined;
}) {
  const messages = useContext(MessagesContext);
  let field: HTMLInputElement | undefined;
  onSettled(() => {
    field?.focus();
  });
  return (
    <div class={chatInputParts.line} style={GEOMETRY.value('entry')}>
      <Text role="body">
        {props.channel === 'team'
          ? resolveText(messages, 'MsgGameMsgTeam', {})
          : resolveText(messages, 'MsgGameMsgAll', {})}
      </Text>
      <input
        aria-label={resolveText(messages, 'port_aria_chat_message', {})}
        autocomplete="off"
        class={chatInputParts.field}
        maxlength={props.maxLength}
        onKeyDown={(event) => {
          // The original deactivates the game's keys while the line is open (`MessageHud::onWake`): they stay here.
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            props.onSend?.(event.currentTarget.value);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            props.onClose?.();
          }
        }}
        onKeyUp={(event) => {
          event.stopPropagation();
        }}
        ref={(element) => {
          field = element;
        }}
        spellcheck="false"
        type="text"
      />
    </div>
  );
}
