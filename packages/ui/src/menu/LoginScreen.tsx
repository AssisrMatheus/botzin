// spec: docs/specs/ui/classic-menu.md#login-screen
// The original's login screen (`base/client/ui/loginGui.gui`, art `menu/login/bg_login.png`, 800 x 600) as a pure
// form. Measured from the Portuguese art (originals/game-pt-br/lang/pt-br/base/client/ui/menu/login/bg_login.png):
// the big blue display is x 404..678, y 151..375 (the original's `NewsText`/`LoginGUIStatus` text sits in it); the
// lower display is x 436..678, y 392..467 with two bracketed field slots at x 490..672, y 400..417 and y 422..439
// (labels baked right-aligned to x 481 at y 405 and 426); the baked "LEMBRAR SENHA" is x 559..648, y 449..456; the
// bottom silver strip is y 483..501 with 1 px dividers at x 393, 434, 516, 598, 680, 709, so three 81-wide slots sit
// at x 435, 517 and 599 between the small end caps. Display-coloured boxes hide the baked labels and the localized
// ones are drawn in the dotted heading face, so every locale reads like the Portuguese screen.
import { createEffect, createUniqueId, For, Show } from 'solid-js';

import { Button } from '../button/Button.tsx';
import { Checkbox } from '../checkbox/Checkbox.tsx';
import { TextField } from '../text-field/TextField.tsx';
import { FitLabel } from '../text/FitLabel.tsx';
import { menuPart } from './menu.recipe.ts';

/** The three fields the screen edits. */
export type LoginField = 'confirm' | 'password' | 'username';

/** Localized captions. */
export type LoginLabels = {
  readonly back: string;
  readonly confirm: string;
  readonly create: string;
  readonly guest: string;
  readonly login: string;
  readonly password: string;
  readonly register: string;
  readonly remember: string;
  readonly username: string;
};

/** Props of `LoginScreen`: all text and state come from the container. */
export type LoginScreenProps = {
  /** URL of `bg_login.png`. */
  readonly artUrl: string;
  /** Holds every control while a request runs. */
  readonly busy?: boolean;
  readonly labels: LoginLabels;
  readonly mode: 'login' | 'register';
  readonly onBack: () => void;
  readonly onChange: (field: LoginField, value: string) => void;
  readonly onCreate: () => void;
  readonly onGuest: () => void;
  readonly onLogin: () => void;
  /** Switches to register mode. */
  readonly onRegister: () => void;
  readonly onRemember: (value: boolean) => void;
  readonly remember: boolean;
  /** Text centred in the big display (the original's "OFFLINE"). */
  readonly status?: string;
  /** Whether the primary action (LOGIN or CREATE) may run. */
  readonly valid: boolean;
  readonly values: Readonly<Record<LoginField, string>>;
};

/** Slot geometry (design units) of the three strip buttons. */
const STRIP_LEFT = [435, 517, 599] as const;

/**
 * The login / register form over the original art.
 * @param props the screen's props
 * @returns the form
 */
export function LoginScreen(props: LoginScreenProps) {
  /**
   * Whether the form creates an account.
   * @returns true in register mode
   */
  const register = () => props.mode === 'register';
  /**
   * The three strip buttons for the mode.
   * @returns label, action and whether the slot submits
   */
  const strip = () =>
    register()
      ? ([
          { label: props.labels.back, run: props.onBack },
          { label: props.labels.create, run: props.onCreate, submit: true },
          { label: props.labels.guest, run: props.onGuest }
        ] as const)
      : ([
          { label: props.labels.register, run: props.onRegister },
          { label: props.labels.login, run: props.onLogin, submit: true },
          { label: props.labels.guest, run: props.onGuest }
        ] as const);
  return (
    <form
      aria-busy={props.busy ? 'true' : undefined}
      class={menuPart({ part: 'login' })}
      style={{ 'background-image': `url("${props.artUrl}")` }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!props.valid || props.busy) return;
        if (register()) props.onCreate();
        else props.onLogin();
      }}
    >
      <div
        aria-live="polite"
        class={menuPart({ part: 'loginStatus' })}
        role="status"
      >
        {props.status}
      </div>
      <Row
        autocomplete="username"
        busy={props.busy}
        label={props.labels.username}
        maxLength={12}
        onChange={(value) => {
          props.onChange('username', value);
        }}
        top={400}
        value={props.values.username}
      />
      <Row
        autocomplete={register() ? 'new-password' : 'current-password'}
        busy={props.busy}
        label={props.labels.password}
        maxLength={128}
        onChange={(value) => {
          props.onChange('password', value);
        }}
        password
        top={422}
        value={props.values.password}
      />
      <span
        aria-hidden="true"
        class="absolute top-442 left-440 block h-22 w-236 bg-game-display-face-lobby"
      />
      <Show
        when={register()}
        fallback={
          <span class="absolute top-443 left-536 block h-20">
            <Checkbox
              checked={props.remember}
              disabled={props.busy}
              onCheckedChange={(next) => {
                props.onRemember(next === true);
              }}
              tone="login"
            >
              <span class="block h-12 w-100">
                <FitLabel align="left" text={props.labels.remember} />
              </span>
            </Checkbox>
          </span>
        }
      >
        <Row
          autocomplete="new-password"
          busy={props.busy}
          label={props.labels.confirm}
          maxLength={128}
          onChange={(value) => {
            props.onChange('confirm', value);
          }}
          password
          top={444}
          value={props.values.confirm}
        />
      </Show>
      <For each={strip()}>
        {(slot, index) => (
          <span
            class="absolute top-483 block h-19 w-81"
            style={{ left: `${String(STRIP_LEFT[index()])}px` }}
          >
            <Button
              aria-label={slot.label}
              class={menuPart({ part: 'button' })}
              disabled={
                (props.busy ?? false) ||
                ('submit' in slot && !props.valid)
              }
              onClick={'submit' in slot ? undefined : slot.run}
              type={'submit' in slot ? 'submit' : 'button'}
            >
              <FitLabel text={slot.label} />
            </Button>
          </span>
        )}
      </For>
    </form>
  );
}

/** One bracketed field slot with its label cover. */
function Row(props: {
  readonly autocomplete: string;
  readonly busy: boolean | undefined;
  readonly label: string;
  /** Longest accepted input: the username rule (12) or the password rule (128). */
  readonly maxLength: number;
  readonly onChange: (value: string) => void;
  readonly password?: boolean;
  readonly top: number;
  readonly value: string;
}) {
  const id = createUniqueId();
  let input: HTMLInputElement | undefined;
  // The field is uncontrolled so the server and the client write the same `value` attribute; the container's value
  // still wins whenever it changes (a cleared form, a restored login).
  createEffect(
    () => props.value,
    (value) => {
      if (input && input.value !== value) input.value = value;
    }
  );
  return (
    <>
      <label
        for={id}
        class="absolute left-438 box-border flex h-17 w-51 justify-end bg-game-display-face-lobby pr-8"
        style={{ top: `${String(props.top)}px` }}
      >
        <span class="h-full w-fit max-w-full">
          <FitLabel text={props.label} />
        </span>
      </label>
      <span
        class="absolute left-494 block h-15 w-175"
        style={{ top: `${String(props.top + 1)}px` }}
      >
        <TextField
          id={id}
          autocomplete={props.autocomplete}
          disabled={props.busy}
          maxlength={props.maxLength}
          onValueChange={props.onChange}
          profile="digital"
          size="fill"
          spellcheck={false}
          surface="embedded"
          type={props.password ? 'password' : 'text'}
          defaultValue={props.value}
          ref={(element: HTMLInputElement) => {
            input = element;
          }}
        />
      </span>
    </>
  );
}

