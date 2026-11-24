// spec: docs/specs/ui/classic-menu.md#control-layout
import type { JSX } from '@solidjs/web';

import { For } from 'solid-js';

/** Props of the data-driven Classic menu layer. */
export type MenuLayerProps<Control extends MenuPlacement = MenuPlacement> = {
  readonly controls: readonly Control[];
  readonly renderControl: (control: Control) => JSX.Element;
};

/** One visible control in paint order, positioned on the original 800 by 600 canvas. */
export type MenuPlacement = {
  readonly height: number;
  readonly id: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
};

/**
 * Places the menu's real DOM controls at their authored positions. Each caller supplies its own
 * localized labels and input handlers. Empty areas let input through to the layer underneath.
 */
export function MenuLayer<Control extends MenuPlacement>(
  props: MenuLayerProps<Control>
) {
  return (
    <div class="pointer-events-none absolute inset-0 overflow-hidden">
      <For each={props.controls} keyed={(control) => control.id}>
        {(control) => (
          <div
            class="absolute"
            data-control={control().id}
            style={{
              height: `${String(control().height)}px`,
              left: `${String(control().left)}px`,
              top: `${String(control().top)}px`,
              width: `${String(control().width)}px`
            }}
          >
            {props.renderControl(control())}
          </div>
        )}
      </For>
    </div>
  );
}
