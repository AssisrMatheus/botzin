// spec: docs/specs/ui/classic-menu.md#control-layout
import type { JSX } from '@solidjs/web';

import { onSettled, Show } from 'solid-js';

import { ArrowButton } from '../arrow-button/ArrowButton.tsx';
import { Button } from '../button/Button.tsx';
import { menuPart } from './menu.recipe.ts';

/** A message or editable body with the actions available in its current state. */
export type MenuNoticeProps = {
  readonly artRoot?: string;
  readonly children?: JSX.Element;
  readonly closeLabel?: string;
  readonly label: string;
  readonly onAccept: () => void;
  readonly onCancel?: () => void;
  readonly primary: string;
  /** A native modal owner supplies dialog semantics and keyboard dismissal when this is presentation. */
  readonly role?: 'alertdialog' | 'dialog' | 'presentation';
  /** Paint the dimming scrim behind the frame (default true); false when a stage scrim already dims. */
  readonly scrim?: boolean;
  readonly secondary?: string;
};

/** Centers the original MessageBox frame and keeps its controls inside the scaled menu. */
export function MenuNotice(props: MenuNoticeProps) {
  /** The title-bar X and Escape cancel a question or acknowledge an informational notice. */
  const dismiss = () => {
    if (props.onCancel) props.onCancel();
    else if (!props.secondary) props.onAccept();
  };
  let frame!: HTMLDivElement;
  onSettled(() => {
    if (props.role === 'presentation') return;
    const previous = document.activeElement;
    frame.querySelector<HTMLElement>('input, [data-notice-primary]')?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  });
  return (
    <div
      ref={frame}
      role={props.role ?? 'dialog'}
      aria-label={props.role === 'presentation' ? undefined : props.label}
      aria-modal={props.role === 'presentation' ? undefined : 'true'}
      class={menuPart({
        class: `pointer-events-auto z-10 grid place-items-center${props.scrim === false ? ' bg-transparent' : ''}`,
        part: 'dialog'
      })}
      onKeyDown={(event) => {
        if (props.role === 'presentation') return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        } else if (event.key === 'Tab') {
          const controls = frame.querySelectorAll<HTMLElement>(
            'input:enabled, button:enabled'
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
      }}
    >
      <div
        class={menuPart({ part: 'notice' })}
        style={{
          'background-image': props.artRoot
            ? `url("${props.artRoot}/common/popup/${props.secondary ? 'bg_popupmsg' : 'bg_singlebutton'}.png")`
            : 'none'
        }}
      >
        <div
          class="absolute top-20 left-5 grid h-123 w-370 place-items-center overflow-auto overscroll-contain px-9 text-center font-game-heading text-[16px] leading-tight font-bold text-game-fg-default wrap-anywhere data-fallback:bg-game-display-face data-fallback:shadow-game-display"
          data-fallback={props.artRoot ? undefined : ''}
        >
          {props.children ?? props.label}
        </div>
        <div class="absolute top-150 right-26 flex gap-px">
          <Button
            data-notice-primary=""
            size="sm"
            class="w-89 uppercase"
            onClick={props.onAccept}
          >
            {props.primary}
          </Button>
          <Show when={props.secondary}>
            {(label) => (
              <Button size="sm" class="w-89 uppercase" onClick={dismiss}>
                {label()}
              </Button>
            )}
          </Show>
        </div>
        <ArrowButton
          direction="close"
          aria-label={props.closeLabel ?? props.secondary ?? props.primary}
          class="absolute top-5 right-5 size-15"
          onClick={dismiss}
        />
      </div>
    </div>
  );
}
