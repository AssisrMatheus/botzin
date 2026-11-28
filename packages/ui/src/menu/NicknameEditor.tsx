// spec: docs/specs/ui/classic-menu.md#local-player-profiles
// The original's Add Buddy dialog (`base/client/ui/findContactsDlg.gui`, art `menu/buddylist/bg_addfriend.png`, 284
// units wide) cut down to its nickname row: the dotted grip and LCD title on the steel (rows 0..23), the blue display
// at x 5..258 with the label right-aligned to x 67 and the bracketed 173x16 field slot at x 77, and the full-width
// strip of silver segments whose 74x19 slots at x 108 and 183 hold the action and the close button. The NIP row and
// the result list are dropped. Like `Canvas.pushDialog` it appears and goes on the frame it changes (no tween); Enter
// in the field runs the action (`altCommand`) and Escape closes (the close button's `accelerator = "escape"`).
// Opening focuses the field with the current name selected (ui-sdk's initial focus), so typing replaces it.
import { Dialog, DialogContent, DialogTitle } from '@ui-sdk/solid/dialog';
import { createUniqueId, Show } from 'solid-js';

import { Button } from '../button/Button.tsx';
import { Panel } from '../panel/Panel.tsx';
import { TextField } from '../text-field/TextField.tsx';
import { FitLabel } from '../text/FitLabel.tsx';
import { menuPart } from './menu.recipe.ts';

/** Localized, controlled single-field editor for a guest's display name. */
export type NicknameEditorProps = {
  /** An optional account action (log in or log out) in the strip's free segment. */
  readonly account?: { readonly label: string; readonly onClick: () => void };
  readonly busy?: boolean;
  readonly cancel: string;
  readonly error?: string;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onChange: (value: string) => void;
  readonly onSave: () => void;
  readonly open: boolean;
  readonly save: string;
  readonly title: string;
  readonly valid: boolean;
  readonly value: string;
};

/** A plain silver segment of the dialog's button strip. */
const STRIP_FACE =
  'bg-game-button-face bg-(image:--game-gradient-button-face) shadow-game-bevel-raised';

/** The compact metal-and-blue dialog used to rename a guest without leaving the menu. */
export function NicknameEditor(props: NicknameEditorProps) {
  const fieldId = createUniqueId();
  const errorId = createUniqueId();
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onCancel();
      }}
    >
      <DialogContent
        inline
        class={menuPart({
          class: 'pointer-events-auto z-10 grid place-items-center',
          part: 'dialog'
        })}
      >
        <Panel class="w-284 overflow-hidden pb-8">
          <div class="flex h-24 items-center gap-8 pl-5">
            <span
              aria-hidden="true"
              class="h-12 w-26 shrink-0 bg-[conic-gradient(at_1px_1px,transparent_75%,var(--game-color-divider)_0)] bg-size-[3px_3px]"
            />
            <DialogTitle class="min-w-0 truncate typo-menu-value-lg text-game-fg-default uppercase">
              {props.title}
            </DialogTitle>
          </div>
          <form
            aria-busy={props.busy ? 'true' : undefined}
            onSubmit={(event) => {
              event.preventDefault();
              if (props.valid && !props.busy) props.onSave();
            }}
          >
            <div class="mx-5 grid grid-cols-[62px_173px] items-center gap-x-10 gap-y-8 bg-game-display-face pt-13 pb-10 shadow-game-display">
              <label
                for={fieldId}
                class="flex h-16 min-w-0 justify-end font-game-heading text-[12px] leading-none font-bold text-game-fg-label uppercase"
              >
                <span class="h-full w-fit max-w-full">
                  <FitLabel text={props.label} />
                </span>
              </label>
              <span class="relative block h-16 bg-game-display-face-deep">
                <span
                  aria-hidden="true"
                  class="pointer-events-none absolute inset-0 border border-game-display-rim [mask:conic-gradient(at_4px_4px,transparent_75%,black_0)_0_0/calc(100%_-_4px)_calc(100%_-_4px)]"
                />
                <TextField
                  id={fieldId}
                  aria-label={props.label}
                  aria-invalid={props.error ? 'true' : undefined}
                  aria-describedby={props.error ? errorId : undefined}
                  autocomplete="off"
                  spellcheck={false}
                  maxlength={32}
                  profile="digital"
                  size="fill"
                  surface="embedded"
                  value={props.value}
                  onValueChange={props.onChange}
                  disabled={props.busy}
                />
              </span>
              <Show when={props.error}>
                {(error) => (
                  <span
                    id={errorId}
                    role="alert"
                    class="col-start-2 block font-game-heading text-[12px] leading-[16px] font-bold text-game-fg-label"
                  >
                    {error()}
                  </span>
                )}
              </Show>
            </div>
            <div class="mt-6 flex h-21 divide-x divide-game-divider border-y border-game-divider">
              <span aria-hidden="true" class={`w-6 shrink-0 ${STRIP_FACE}`} />
              <Show
                when={props.account}
                fallback={
                  <span aria-hidden="true" class={`grow ${STRIP_FACE}`} />
                }
              >
                {(account) => (
                  <span class="min-w-0 grow">
                    <Button
                      type="button"
                      aria-label={account().label}
                      class={menuPart({ part: 'button' })}
                      disabled={props.busy}
                      onClick={account().onClick}
                    >
                      <FitLabel text={account().label} />
                    </Button>
                  </span>
                )}
              </Show>
              <span class="w-75 shrink-0">
                <Button
                  type="submit"
                  aria-label={props.save}
                  class={menuPart({ part: 'button' })}
                  disabled={!props.valid || props.busy}
                >
                  <FitLabel text={props.save} />
                </Button>
              </span>
              <span class="w-75 shrink-0">
                <Button
                  type="button"
                  aria-label={props.cancel}
                  class={menuPart({ part: 'button' })}
                  disabled={props.busy}
                  onClick={props.onCancel}
                >
                  <FitLabel text={props.cancel} />
                </Button>
              </span>
              <span aria-hidden="true" class={`w-26 shrink-0 ${STRIP_FACE}`} />
            </div>
          </form>
        </Panel>
      </DialogContent>
    </Dialog>
  );
}
