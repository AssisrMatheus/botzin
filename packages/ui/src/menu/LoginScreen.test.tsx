// spec: docs/specs/ui/classic-menu.md#login-screen
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, mock, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { portuguese, sample } from './LoginScreen.cases.tsx';
import { LoginScreen } from './LoginScreen.tsx';

test('login mode: two fields, remember box and the NEW ACCOUNT, LOGIN, GUEST strip', async () => {
  const view = render(() => <LoginScreen {...sample} />);
  const pass = view.getByLabelText<HTMLInputElement>('Password');
  expect(pass.type).toBe('password');
  expect(pass.autocomplete).toBe('current-password');
  expect(view.getByLabelText<HTMLInputElement>('Username').autocomplete).toBe(
    'username'
  );
  expect(view.getByRole('checkbox')).toBeInTheDocument();
  for (const name of ['New account', 'Login', 'Guest'])
    expect(view.getByRole('button', { name })).toBeInTheDocument();
  expect(view.queryByLabelText('Confirm')).toBeNull();
  expect(
    await checkServerRendering(
      new URL('LoginScreen.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});

test('register mode swaps the remember box for the confirm field and the strip', async () => {
  const view = render(() => <LoginScreen {...sample} mode="register" />);
  const confirm = view.getByLabelText<HTMLInputElement>('Confirm');
  expect(confirm.type).toBe('password');
  expect(confirm.autocomplete).toBe('new-password');
  expect(view.queryByRole('checkbox')).toBeNull();
  for (const name of ['Back', 'Create', 'Guest'])
    expect(view.getByRole('button', { name })).toBeInTheDocument();
  await checkAccessibility(view.container);
});

test('localizes the labels', () => {
  const view = render(() => <LoginScreen {...sample} labels={portuguese} />);
  expect(view.getByRole('button', { name: 'Nova conta' })).toBeInTheDocument();
  expect(view.getByLabelText('Senha')).toBeInTheDocument();
});

test('Enter submits login, or create in register mode, only when valid', async () => {
  const onLogin = mock(() => undefined);
  const onCreate = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <LoginScreen {...sample} onLogin={onLogin} onCreate={onCreate} />
  ));
  await user.click(view.getByLabelText('Username'));
  await user.keyboard('{Enter}');
  expect(onLogin).toHaveBeenCalledTimes(1);
  view.unmount();
  const second = render(() => (
    <LoginScreen
      {...sample}
      mode="register"
      onLogin={onLogin}
      onCreate={onCreate}
      values={{ ...sample.values, email: 'joana@example.com' }}
    />
  ));
  await user.click(second.getByLabelText('Username'));
  await user.keyboard('{Enter}');
  expect(onCreate).toHaveBeenCalledTimes(1);
  expect(onLogin).toHaveBeenCalledTimes(1);
});

test('reports edits, the switch to register and the guest button', async () => {
  const onChange = mock(() => undefined);
  const onRegister = mock(() => undefined);
  const onGuest = mock(() => undefined);
  const onRemember = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <LoginScreen
      {...sample}
      onChange={onChange}
      onGuest={onGuest}
      onRegister={onRegister}
      onRemember={onRemember}
    />
  ));
  await user.type(view.getByLabelText('Username'), 'a');
  expect(onChange).toHaveBeenCalledWith('username', 'joanaa');
  await user.click(view.getByRole('button', { name: 'New account' }));
  await user.click(view.getByRole('button', { name: 'Guest' }));
  await user.click(view.getByRole('checkbox'));
  expect(onRegister).toHaveBeenCalledTimes(1);
  expect(onGuest).toHaveBeenCalledTimes(1);
  expect(onRemember).toHaveBeenCalledWith(true);
});

test('shows the status and holds every control while busy', () => {
  const view = render(() => (
    <LoginScreen {...sample} busy status="Conectando..." valid={false} />
  ));
  expect(view.getByRole('status')).toHaveTextContent('Conectando...');
  expect(view.getByLabelText('Password')).toBeDisabled();
  for (const name of ['New account', 'Login', 'Guest'])
    expect(view.getByRole('button', { name })).toBeDisabled();
});

test('an invalid form keeps LOGIN inactive', () => {
  const view = render(() => <LoginScreen {...sample} valid={false} />);
  expect(view.getByRole('button', { name: 'Login' })).toBeDisabled();
  expect(view.getByRole('button', { name: 'Guest' })).toBeEnabled();
});

test('follows the container when it changes a value', () => {
  const [values, setValues] = createSignal(sample.values);
  const view = render(() => <LoginScreen {...sample} values={values()} />);
  setValues({ confirm: '', email: '', password: '', username: 'maria' });
  flush();
  expect(view.getByLabelText<HTMLInputElement>('Username').value).toBe('maria');
});

test('forgot mode keeps only the username and sends; reset mode locks the username and saves', async () => {
  const onSend = mock(() => undefined);
  const user = setupUser();
  const forgot = render(() => (
    <LoginScreen {...sample} mode="forgot" onSend={onSend} />
  ));
  expect(forgot.queryByLabelText('Password')).toBeNull();
  expect(forgot.queryByRole('checkbox')).toBeNull();
  for (const name of ['Back', 'Send', 'Guest'])
    expect(forgot.getByRole('button', { name })).toBeInTheDocument();
  await user.click(forgot.getByLabelText('Username'));
  await user.keyboard('{Enter}');
  expect(onSend).toHaveBeenCalledTimes(1);
  forgot.unmount();
  const reset = render(() => <LoginScreen {...sample} mode="reset" />);
  expect(reset.getByLabelText<HTMLInputElement>('Username').readOnly).toBe(
    true
  );
  expect(reset.getByLabelText<HTMLInputElement>('Password').autocomplete).toBe(
    'new-password'
  );
  expect(reset.getByLabelText('Confirm')).toBeInTheDocument();
  expect(reset.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  await checkAccessibility(reset.container);
});

// spec: docs/specs/networking/accounts.md#e-mail-verification
test('register mode adds the required e-mail row, and does not submit while invalid; login mode offers the forgot link', async () => {
  const onForgot = mock(() => undefined);
  const user = setupUser();
  const register = render(() => <LoginScreen {...sample} mode="register" />);
  const email = register.getByLabelText<HTMLInputElement>('E-mail');
  expect(email.type).toBe('email');
  expect(email.autocomplete).toBe('email');
  expect(email.required).toBe(true);
  register.unmount();
  const onCreate = mock(() => undefined);
  const blank = render(() => (
    <LoginScreen
      {...sample}
      mode="register"
      onCreate={onCreate}
      valid={false}
    />
  ));
  await user.type(blank.getByLabelText('Username'), '{Enter}');
  expect(onCreate).not.toHaveBeenCalled();
  blank.unmount();
  const login = render(() => <LoginScreen {...sample} onForgot={onForgot} />);
  await user.click(login.getByRole('button', { name: 'Forgot password?' }));
  expect(onForgot).toHaveBeenCalledTimes(1);
});
