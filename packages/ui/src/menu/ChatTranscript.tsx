// spec: docs/specs/ui/classic-menu.md#control-layout
import { For, Show } from 'solid-js';

import { menuPart } from './menu.recipe.ts';

/** Already localized chat lines for a channel or game lobby. */
export type ChatTranscriptProps = {
  readonly introduction?: string;
  readonly lines: readonly {
    readonly id: number | string;
    readonly nickname: string;
    readonly text: string;
  }[];
};

/** Displays peer chat in the original scrollable transcript slot. */
export function ChatTranscript(props: ChatTranscriptProps) {
  return (
    <div role="log" class={menuPart({ class: 'h-60', part: 'list' })}>
      <Show when={props.introduction}>{(line) => <p>{line()}</p>}</Show>
      <For each={props.lines} keyed={(line) => line.id}>
        {(line) => (
          <p>
            {line().nickname}: {line().text}
          </p>
        )}
      </For>
    </div>
  );
}
