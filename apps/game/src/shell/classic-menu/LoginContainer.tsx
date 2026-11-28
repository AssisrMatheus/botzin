// spec: docs/specs/ui/classic-menu.md#login-screen
// The container of the optional login screen (owner exception 1, `docs/specs/game/classic-menu.md`): it holds the
// form's state, asks the account session to log in or register, and shows the original's OFFLINE when the account
// service does not answer. The art is the Portuguese v1.16 `bg_login.png` in every locale (owner, 2026-11-28, T-507).
import { LoginScreen } from '@botzin/ui/menu';
import { createSignal, onSettled } from 'solid-js';

import type {
  AccountFailure,
  AccountSession
} from '../../account/account-session.ts';

import { m } from '../../../__generated__/paraglide/messages.js';

/** Localized text of a failed attempt. */
const failureText = (reason: AccountFailure) =>
  ({
    invalid: m.account_invalid,
    offline: m.account_offline,
    taken: m.account_taken,
    throttled: m.account_throttled,
    unknown: m.account_unknown,
    wrong: m.account_wrong
  })[reason]();

/**
 * The login screen with its state.
 * @param props the account session (absent when the account core failed to load), the art folder and the guest exit
 * @param props.account the account session, absent when the account core failed to load
 * @param props.artUrl the login art
 * @param props.onGuest leaves the screen as a guest
 * @returns the screen
 */
export function LoginContainer(props: {
  readonly account: AccountSession | undefined;
  /** The menu art folder of any locale; the screen always draws the Portuguese art. */
  readonly artUrl: string;
  readonly onGuest: () => void;
}) {
  const [mode, setMode] = createSignal<'login' | 'register'>('login');
  const [values, setValues] = createSignal({
    confirm: '',
    password: '',
    username: ''
  });
  const [remember, setRemember] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal('');
  const [online, setOnline] = createSignal<boolean>();
  onSettled(() => {
    const account = props.account;
    if (!account) {
      setOnline(false);
      return;
    }
    void account.health().then(setOnline);
  });
  /** Whether the entered credentials can be sent. */
  const valid = () => {
    const { confirm, password, username } = values();
    return (
      online() !== false &&
      (props.account?.valid(username.trim(), password) ?? false) &&
      (mode() === 'login' || confirm === password)
    );
  };
  /** Runs one login or register attempt and shows its failure. */
  const attempt = async (kind: 'login' | 'register') => {
    const account = props.account;
    if (!account || busy()) return;
    const { confirm, password, username } = values();
    if (kind === 'register' && confirm !== password) {
      setFailure(m.account_mismatch());
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      const outcome = await account[kind](
        username.trim(),
        password,
        remember()
      );
      if (outcome.kind === 'failed') {
        if (outcome.reason === 'offline') setOnline(false);
        setFailure(failureText(outcome.reason));
      } else if (kind === 'register') props.onGuest();
    } finally {
      setBusy(false);
    }
  };
  return (
    <LoginScreen
      artUrl={props.artUrl}
      busy={busy()}
      labels={{
        back: m.account_back(),
        confirm: m.account_confirm(),
        create: m.account_create(),
        guest: m.account_guest(),
        login: m.account_login(),
        password: m.account_password(),
        register: m.account_register(),
        remember: m.account_remember(),
        username: m.account_username()
      }}
      mode={mode()}
      onBack={() => {
        setMode('login');
        setFailure('');
      }}
      onChange={(field, value) => {
        setValues((current) => ({ ...current, [field]: value }));
        setFailure('');
      }}
      onCreate={() => {
        void attempt('register');
      }}
      onGuest={props.onGuest}
      onLogin={() => {
        void attempt('login');
      }}
      onRegister={() => {
        setMode('register');
        setFailure('');
      }}
      onRemember={setRemember}
      remember={remember()}
      status={
        busy()
          ? m.account_connecting()
          : failure() || (online() === false ? m.account_offline() : '')
      }
      valid={valid()}
      values={values()}
    />
  );
}
