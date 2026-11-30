// spec: docs/specs/ui/classic-menu.md#control-layout
import type { JSX } from '@solidjs/web';

import { onSettled } from 'solid-js';

/** A localized caption in a fixed-width slot, measured in the control's inherited font. */
export type FitLabelProps = {
  readonly align?: 'center' | 'left' | 'right';
  readonly text: JSX.Element;
};

/** Uniformly fits a single line after font loading or resizing without changing the button's hit area. */
export function FitLabel(props: FitLabelProps) {
  let slot: HTMLSpanElement | undefined;
  let line: HTMLSpanElement | undefined;
  onSettled(() => {
    if (!slot || !line || typeof ResizeObserver === 'undefined') return;
    const frame = slot;
    const ink = line;
    /** Local layout sizes exclude viewport scaling as well as the caption's own transform. */
    const fit = () => {
      if (
        !ink.offsetWidth ||
        !ink.offsetHeight ||
        !frame.clientWidth ||
        !frame.clientHeight
      )
        return;
      const scale = Math.min(
        1,
        frame.clientWidth / ink.offsetWidth,
        frame.clientHeight / ink.offsetHeight
      );
      ink.style.scale = String(scale);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    observer.observe(ink);
    return () => {
      observer.disconnect();
    };
  });
  return (
    <span
      class="grid size-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] items-center overflow-hidden"
      data-fit-label=""
      ref={(node) => {
        slot = node;
      }}
    >
      <span
        class={
          props.align === 'left'
            ? 'w-max origin-left justify-self-start whitespace-nowrap'
            : props.align === 'right'
              ? 'w-max origin-right justify-self-end whitespace-nowrap'
              : 'w-max origin-center justify-self-center whitespace-nowrap'
        }
        ref={(node) => {
          line = node;
        }}
      >
        {props.text}
      </span>
    </span>
  );
}
