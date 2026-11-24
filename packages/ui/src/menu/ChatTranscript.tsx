// spec: docs/specs/ui/classic-menu.md#control-layout
// spec: docs/specs/ui/classic-menu.md#chat-markup
import { For, Show } from 'solid-js';

import { ChatMarkup } from './ChatMarkup.tsx';
import { menuPart } from './menu.recipe.ts';

/** Already localized chat lines for a channel or game lobby. */
export type ChatTranscriptProps = {
  readonly introduction?: string;
  readonly lines: readonly {
    readonly id: number | string;
    readonly nickname: string;
    readonly text: string;
  }[];
  /**
   * Renders each line's inline Markdown and colour tags (`ChatMarkup`); off by default, so a transcript shows text as
   * typed unless its container opts in. Nicknames stay plain either way.
   */
  readonly markup?: boolean;
};

/** Displays peer chat in the original scrollable transcript slot. */
export function ChatTranscript(props: ChatTranscriptProps) {
  return (
    <div role="log" class={menuPart({ class: 'h-60', part: 'list' })}>
      <Show when={props.introduction}>{(line) => <p>{line()}</p>}</Show>
      <For each={props.lines} keyed={(line) => line.id}>
        {(line) => (
          <p>
            {line().nickname}:{' '}
            <Show when={props.markup} fallback={line().text}>
              <ChatMarkup text={line().text} />
            </Show>
          </p>
        )}
      </For>
    </div>
  );
}
