// spec: docs/specs/ui/classic-menu.md#login-screen
// The container of the optional login screen (owner exception 1, `docs/specs/game/classic-menu.md`): it holds the
// form's state, asks the account session to log in, register, send a reset e-mail or set a new password, and mounts
// the Turnstile check. Without the account service the buttons stay disabled and the display keeps the news. The art is the
// Portuguese v1.16 `bg_login.png` in every locale (owner, 2026-11-28, T-507, T-512).
import type { JSX } from '@solidjs/web';

import { type LoginMode, LoginScreen } from '@botzin/ui/menu';
import { createSignal, onCleanup, onSettled, untrack } from 'solid-js';

import type {
  AccountFailure,
  AccountOutcome,
  AccountSession
} from '../../account/account-session.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { mountTurnstile, type Turnstile } from '../../account/turnstile.ts';

/** Localized text of a failed attempt. */
const failureText = (reason: AccountFailure) =>
  ({
    expired: m.account_reset_expired,
    invalid: m.account_invalid,
    invalid_email: m.account_invalid_email,
    offline: m.account_unknown,
    taken: m.account_taken,
    throttled: m.account_throttled,
    turnstile: m.account_turnstile,
    unavailable: m.account_reset_unavailable,
    unknown: m.account_unknown,
    unverified: m.account_unverified,
    wrong: m.account_wrong
  })[reason]();

/**
 * The login screen with its state.
 * @param props the account session, the art, the guest exit and an optional reset token
 * @param props.account the account session, absent when the account core failed to load
 * @param props.artUrl the login art
 * @param props.news the message of the day, shown in the big display like the original's news; the forgot and
 *   reset modes show their own copy there instead (owner, 2026-11-28)
 * @param props.onGuest leaves the screen as a guest
 * @param props.resetToken the token of a reset link the page was opened with
 * @param props.verifyToken the token of an e-mail verification link the page was opened with
 * @returns the screen
 */
export function LoginContainer(props: {
  readonly account: AccountSession | undefined;
  /** The menu art folder of any locale; the screen always draws the Portuguese art. */
  readonly artUrl: string;
  readonly news?: JSX.Element;
  readonly onGuest: () => void;
  readonly resetToken?: string;
  readonly verifyToken?: string;
}) {
  const [mode, setMode] = createSignal<LoginMode>(
    untrack(() => props.resetToken) ? 'reset' : 'login'
  );
  const [values, setValues] = createSignal({
    confirm: '',
    email: '',
    password: '',
    username: ''
  });
  const [remember, setRemember] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [notice, setNotice] = createSignal('');
  const [online, setOnline] = createSignal<boolean>();
  let turnstile: Turnstile | undefined;
  onSettled(() => {
    const account = props.account;
    if (!account) {
      setOnline(false);
      return;
    }
    void account.health().then(setOnline);
    const token = props.resetToken;
    if (token)
      void account.resetUsername(token).then((found) => {
        if (typeof found === 'string') {
          setMode('login');
          setNotice(failureText(found));
        } else setValues((current) => ({ ...current, ...found }));
      });
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    // A verification link logs in on success (the page reloads); a refused one leaves the login screen with its message.
    const verifyToken = props.verifyToken;
    if (verifyToken) {
      setBusy(true);
      void account.verify(verifyToken).then((outcome) => {
        if (outcome.kind === 'ok') return;
        setBusy(false);
        setNotice(
          outcome.reason === 'expired'
            ? m.account_verify_expired()
            : failureText(outcome.reason)
        );
      });
    }
  });
  onCleanup(() => turnstile?.dispose());
  /** Mounts the bot check into the screen's captcha slot once it exists. */
  const captchaSlot = (element: HTMLDivElement) => {
    turnstile = mountTurnstile(element, getLocale());
  };
  /** Whether the entered values can be sent in the current mode. */
  const valid = () => {
    const account = props.account;
    if (!account || online() === false) return false;
    const { confirm, email, password, username } = values();
    const name = username.trim();
    switch (mode()) {
      case 'forgot':
        return account.validUsername(name);
      case 'login':
        return account.valid(name, password);
      case 'register':
        return (
          account.valid(name, password) &&
          confirm === password &&
          account.validEmail(email.trim())
        );
      case 'reset':
        return account.valid(name, password) && confirm === password;
    }
  };
  /** Runs one request with the bot check, shows its failure, and resets the check for the next attempt. */
  const attempt = async (
    run: (
      account: AccountSession,
      turnstileToken: string | undefined
    ) => Promise<AccountOutcome>,
    done?: () => void
  ) => {
    const account = props.account;
    if (!account || busy()) return;
    setBusy(true);
    setNotice('');
    try {
      const outcome = await run(account, await turnstile?.token());
      turnstile?.reset();
      if (outcome.kind === 'failed') {
        if (outcome.reason === 'offline') setOnline(false);
        setNotice(failureText(outcome.reason));
      } else done?.();
    } finally {
      setBusy(false);
    }
  };
  /** Clears the passwords and switches mode. */
  const switchMode = (next: LoginMode) => {
    setMode(next);
    setNotice('');
    setValues((current) => ({ ...current, confirm: '', password: '' }));
  };
  return (
    <LoginScreen
      artUrl={props.artUrl}
      busy={busy()}
      captcha={<div ref={captchaSlot} />}
      labels={{
        back: m.account_back(),
        confirm: m.account_confirm(),
        create: m.account_create(),
        email: m.account_email(),
        forgot: m.account_forgot(),
        guest: m.account_guest(),
        login: m.account_login(),
        password: m.account_password(),
        register: m.account_register(),
        remember: m.account_remember(),
        save: m.account_save(),
        send: m.account_send(),
        username: m.account_username()
      }}
      mode={mode()}
      news={
        mode() === 'forgot' ? (
          <p>{m.account_forgot_news()}</p>
        ) : mode() === 'reset' ? (
          <p>{m.account_reset_news({ username: values().username })}</p>
        ) : (
          props.news
        )
      }
      onBack={() => {
        switchMode('login');
      }}
      onChange={(field, value) => {
        setValues((current) => ({ ...current, [field]: value }));
        setNotice('');
      }}
      onCreate={() => {
        const { email, password, username } = values();
        if (values().confirm !== password) {
          setNotice(m.account_mismatch());
          return;
        }
        const keep = remember();
        void attempt(
          (account, token) =>
            account.register(username.trim(), password, keep, {
              email: email.trim(),
              locale: getLocale(),
              turnstile: token
            }),
          () => {
            switchMode('login');
            setNotice(m.account_verify_sent());
          }
        );
      }}
      onForgot={() => {
        switchMode('forgot');
      }}
      onGuest={props.onGuest}
      onLogin={() => {
        const { password, username } = values();
        const keep = remember();
        void attempt((account, token) =>
          account.login(username.trim(), password, keep, getLocale(), token)
        );
      }}
      onRegister={() => {
        switchMode('register');
      }}
      onRemember={setRemember}
      onSave={() => {
        const token = props.resetToken;
        const { password, username } = values();
        if (!token) return;
        void attempt(
          (account) => account.reset(token, username, password),
          () => {
            switchMode('login');
            setNotice(m.account_reset_done());
          }
        );
      }}
      onSend={() => {
        const username = values().username.trim();
        void attempt(
          (account, token) => account.forgot(username, getLocale(), token),
          () => {
            switchMode('login');
            setNotice(m.account_reset_sent());
          }
        );
      }}
      remember={remember()}
      status={busy() ? m.account_connecting() : notice()}
      valid={valid()}
      values={values()}
    />
  );
}
