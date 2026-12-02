// spec: docs/specs/ui/classic-menu.md#control-layout
import type { ComponentProps } from '@solidjs/web';

import { Button } from '@ui-sdk/solid/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip';
import { createSignal, omit, Show } from 'solid-js';

/** Button props and the optional description supplied by the menu. */
export type PointerHintProps = Pick<
  ComponentProps<'button'>,
  'aria-pressed' | 'children' | 'class' | 'onDblClick'
> & {
  readonly disabled?: boolean;
  readonly hint?: string | undefined;
  readonly onClick?: () => void;
};

/** A menu button whose description follows the pointer or anchors to the focused control. */
export function PointerHint(props: PointerHintProps) {
  const [anchor, setAnchor] = createSignal<{ x: number; y: number }>();
  const trigger = omit(props, 'hint');
  return (
    <Show when={props.hint} fallback={<Button {...trigger} />}>
      <Tooltip type="description">
        <TooltipTrigger
          {...trigger}
          onPointerMove={(event) =>
            setAnchor({ x: event.clientX, y: event.clientY })
          }
          onPointerLeave={() => {
            setAnchor(undefined);
          }}
        />

        <TooltipContent
          anchor={anchor() ?? null}
          side="bottom"
          align="start"
          class="pointer-events-none max-w-[min(320px,90vw)] whitespace-pre-line border border-game-divider bg-game-metal-shadow p-6 text-game-fg-default shadow-game-bevel-raised"
        >
          {props.hint}
        </TooltipContent>
      </Tooltip>
    </Show>
  );
}
