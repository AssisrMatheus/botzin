// spec: docs/specs/ui/classic-menu.md#login-screen
// The original's login screen (`base/client/ui/loginGui.gui`, art `menu/login/bg_login.png`, 800 x 600) as a pure
// form. Measured from the Portuguese art (originals/game-pt-br/lang/pt-br/base/client/ui/menu/login/bg_login.png):
// the big blue display is x 404..678, y 151..375 (the original's `NewsText`/`LoginGUIStatus` text sits in it); the
// lower display is x 436..678, y 392..467 with two bracketed field slots at x 490..672, y 400..417 and y 422..439
// (labels baked right-aligned to x 481 at y 405 and 426); the baked "LEMBRAR SENHA" is x 559..648, y 449..456; the
// bottom silver strip is y 483..501 with 1 px dividers at x 393, 434, 516, 598, 680, 709, so three 81-wide slots sit
// at x 435, 517 and 599 between the small end caps. Display-coloured boxes hide the baked labels and the localized
// ones are drawn in the art's black Ozone pixel face (8 px caps, regular weight), so every locale reads like the
// Portuguese screen.
// Modes (owner, 2026-11-28, T-512): login, register (required e-mail row in the big display), forgot (username only)
// and reset (the username from the link, read-only, and the new password twice). The `captcha` slot holds the
// Turnstile widget, which shows itself only when Cloudflare asks for an interaction.

import type { JSX } from '@solidjs/web';

import { createEffect, createUniqueId, For, Show } from 'solid-js';

import { Button } from '../button/Button.tsx';
import { Checkbox } from '../checkbox/Checkbox.tsx';
import { TextField } from '../text-field/TextField.tsx';
import { FitLabel } from '../text/FitLabel.tsx';
import { menuPart } from './menu.recipe.ts';

/** The fields the screen edits. */
export type LoginField = 'confirm' | 'email' | 'password' | 'username';

/** Localized captions. */
export type LoginLabels = {
  readonly back: string;
  readonly confirm: string;
  readonly create: string;
  readonly email: string;
  readonly forgot: string;
  readonly guest: string;
  readonly login: string;
  readonly password: string;
  readonly register: string;
  readonly remember: string;
  readonly save: string;
  readonly send: string;
  readonly username: string;
};

/** What the form does: log in, create an account, ask for a reset e-mail, or set a new password from one. */
export type LoginMode = 'forgot' | 'login' | 'register' | 'reset';

/** Props of `LoginScreen`: all text and state come from the container. */
export type LoginScreenProps = {
  /** URL of `bg_login.png`. */
  readonly artUrl: string;
  /** Holds every control while a request runs. */
  readonly busy?: boolean;
  /** The bot check (Turnstile); it stays empty until Cloudflare asks for an interaction. */
  readonly captcha?: JSX.Element;
  readonly labels: LoginLabels;
  readonly mode: LoginMode;
  /** The news under the status in the big display (the original's `NewsText`; the port's message of the day). */
  readonly news?: JSX.Element;
  /** Returns to login mode. */
  readonly onBack: () => void;
  readonly onChange: (field: LoginField, value: string) => void;
  readonly onCreate: () => void;
  /** Switches to forgot mode. */
  readonly onForgot: () => void;
  readonly onGuest: () => void;
  readonly onLogin: () => void;
  /** Switches to register mode. */
  readonly onRegister: () => void;
  readonly onRemember: (value: boolean) => void;
  /** Saves the new password in reset mode. */
  readonly onSave: () => void;
  /** Asks for the reset e-mail in forgot mode. */
  readonly onSend: () => void;
  readonly remember: boolean;
  /** One status line above the news (the original's `LoginGUIStatus`, such as `Conectando...`). */
  readonly status?: string;
  /** Whether the primary action (LOGIN, CREATE, SEND or SAVE) may run. */
  readonly valid: boolean;
  readonly values: Readonly<Record<LoginField, string>>;
};

/** Slot geometry (design units) of the three strip buttons. */
const STRIP_LEFT = [435, 517, 599] as const;

/**
 * The login, register, forgot and reset forms over the original art.
 * @param props the screen's props
 * @returns the form
 */
export function LoginScreen(props: LoginScreenProps) {
  /**
   * The primary action of the mode.
   * @returns the callback Enter and the middle strip slot run
   */
  const primary = () =>
    ({
      forgot: props.onSend,
      login: props.onLogin,
      register: props.onCreate,
      reset: props.onSave
    })[props.mode];
  /**
   * The three strip buttons for the mode.
   * @returns label, action and whether the slot submits
   */
  const strip = () => {
    const middle = {
      forgot: props.labels.send,
      login: props.labels.login,
      register: props.labels.create,
      reset: props.labels.save
    }[props.mode];
    return [
      props.mode === 'login'
        ? { label: props.labels.register, run: props.onRegister }
        : { label: props.labels.back, run: props.onBack },
      { label: middle, run: primary(), submit: true },
      { label: props.labels.guest, run: props.onGuest }
    ] as const;
  };
  /**
   * Whether the mode sets a password.
   * @returns true in register and reset modes
   */
  const newPassword = () => props.mode === 'register' || props.mode === 'reset';
  return (
    <form
      aria-busy={props.busy ? 'true' : undefined}
      class={menuPart({ part: 'login' })}
      data-login-mode={props.mode}
      style={{ 'background-image': `url("${props.artUrl}")` }}
      onSubmit={(event) => {
        event.preventDefault();
        if (props.valid && !props.busy) primary()();
      }}
    >
      <div class={menuPart({ part: 'loginDisplay' })}>
        <div
          aria-live="polite"
          class={menuPart({ part: 'loginStatus' })}
          data-long={(props.status?.length ?? 0) > 16 ? '' : undefined}
          role="status"
        >
          {props.status}
        </div>
        <div class={menuPart({ part: 'loginNews' })}>{props.news}</div>
      </div>
      <div class={menuPart({ part: 'loginCaptcha' })}>{props.captcha}</div>
      <Show when={props.mode === 'login'}>
        <button
          class={menuPart({ part: 'loginLink' })}
          disabled={props.busy}
          onClick={() => {
            props.onForgot();
          }}
          type="button"
        >
          {props.labels.forgot}
        </button>
      </Show>
      <Show when={props.mode === 'register'}>
        <Row
          autocomplete="email"
          busy={props.busy}
          inDisplay
          label={props.labels.email}
          maxLength={254}
          onChange={(value) => {
            props.onChange('email', value);
          }}
          required
          top={350}
          type="email"
          value={props.values.email}
        />
      </Show>
      <Row
        autocomplete="username"
        busy={props.busy}
        label={props.labels.username}
        maxLength={12}
        onChange={(value) => {
          props.onChange('username', value);
        }}
        readOnly={props.mode === 'reset'}
        top={400}
        value={props.values.username}
      />
      <span
        aria-hidden="true"
        class="absolute top-420 left-440 block h-44 w-236 bg-game-display-face-lobby"
        hidden={props.mode !== 'forgot'}
      />
      <Show when={props.mode !== 'forgot'}>
        <Row
          autocomplete={newPassword() ? 'new-password' : 'current-password'}
          busy={props.busy}
          label={props.labels.password}
          maxLength={128}
          onChange={(value) => {
            props.onChange('password', value);
          }}
          top={422}
          type="password"
          value={props.values.password}
        />
      </Show>
      <span
        aria-hidden="true"
        class="absolute top-442 left-440 block h-22 w-236 bg-game-display-face-lobby"
      />
      <Show when={props.mode === 'login'}>
        <span class="absolute top-443 left-536 block h-20">
          <Checkbox
            checked={props.remember}
            disabled={props.busy}
            onCheckedChange={(next) => {
              props.onRemember(next === true);
            }}
            tone="login"
          >
            {/* The art's baked LEMBRAR SENHA: black Ozone, 8 px caps, not bold (x 559..648, y 449..456). */}
            <span class="block h-12 w-100 font-game-menu-value text-game-menu-value font-normal text-game-fg-default">
              <FitLabel align="left" text={props.labels.remember} />
            </span>
          </Checkbox>
        </span>
      </Show>
      <Show when={newPassword()}>
        <Row
          autocomplete="new-password"
          busy={props.busy}
          label={props.labels.confirm}
          maxLength={128}
          onChange={(value) => {
            props.onChange('confirm', value);
          }}
          top={444}
          type="password"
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
                (props.busy ?? false) || ('submit' in slot && !props.valid)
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
  /** Draws the row inside the big display (the register e-mail) instead of the lower one. */
  readonly inDisplay?: boolean;
  readonly label: string;
  /** Longest accepted input: the username rule (12), the e-mail rule (254) or the password rule (128). */
  readonly maxLength: number;
  readonly onChange: (value: string) => void;
  readonly readOnly?: boolean;
  /** Marks the field required (the register e-mail, spec: docs/specs/networking/accounts.md#e-mail-verification). */
  readonly required?: boolean;
  readonly top: number;
  readonly type?: 'email' | 'password';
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
        class="absolute box-border flex h-16 justify-end bg-game-display-face-lobby pr-8"
        style={{
          left: `${String(props.inDisplay ? 408 : 438)}px`,
          top: `${String(props.top)}px`,
          width: `${String(props.inDisplay ? 81 : 51)}px`
        }}
      >
        <span class="h-full w-fit max-w-full">
          <FitLabel text={props.label} />
        </span>
      </label>
      <span
        class="absolute left-494 block h-15 w-175 data-framed:bg-game-display-face-deep data-framed:shadow-[inset_0_0_0_1px_var(--game-color-display-rim)]"
        data-framed={props.inDisplay || props.top === 444 ? '' : undefined}
        style={{ top: `${String(props.top + 1)}px` }}
      >
        <TextField
          id={id}
          autocomplete={props.autocomplete}
          disabled={props.busy}
          maxlength={props.maxLength}
          onValueChange={props.onChange}
          profile="digital"
          readonly={props.readOnly}
          required={props.required}
          size="fill"
          spellcheck={false}
          surface="embedded"
          type={props.type ?? 'text'}
          defaultValue={props.value}
          ref={(element: HTMLInputElement) => {
            input = element;
          }}
        />
      </span>
    </>
  );
}
