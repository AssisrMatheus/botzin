import { LoginScreen, type LoginScreenProps } from '@botzin/ui/menu';
import { createSignal } from 'solid-js';
import { fn } from 'storybook/test';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

/** The Portuguese strings the art was drawn for. */
const portuguese = {
  back: 'Voltar',
  confirm: 'Confirmar',
  create: 'Criar',
  email: 'E-mail',
  forgot: 'Esqueci a senha',
  guest: 'Visitante',
  login: 'Entrar',
  password: 'Senha',
  register: 'Nova conta',
  remember: 'Lembrar senha',
  save: 'Salvar',
  send: 'Enviar',
  username: 'Username'
} as const;

const meta = preview.meta({
  args: {
    artUrl: '/menu-art/br/login/bg_login.png',
    labels: {
      back: 'Back',
      confirm: 'Confirm',
      create: 'Create',
      email: 'E-mail',
      forgot: 'Forgot password?',
      guest: 'Guest',
      login: 'Login',
      password: 'Password',
      register: 'New account',
      remember: 'Remember password',
      save: 'Save',
      send: 'Send',
      username: 'Login'
    },
    mode: 'login' as const,
    onBack: fn(),
    onChange: fn(),
    onCreate: fn(),
    onForgot: fn(),
    onGuest: fn(),
    onLogin: fn(),
    onRegister: fn(),
    onRemember: fn(),
    onSave: fn(),
    onSend: fn(),
    remember: false,
    valid: true,
    values: { confirm: '', email: '', password: '', username: '' }
  },
  component: LoginScreen,
  /** Type into the fields in the same 800 x 600 frame as the game. */
  render: (args: LoginScreenProps) => {
    const [values, setValues] = createSignal(args.values);
    const [remember, setRemember] = createSignal(args.remember);
    return (
      <LoginScreen
        {...args}
        remember={remember()}
        values={values()}
        onChange={(field, value) => {
          setValues({ ...values(), [field]: value });
          args.onChange(field, value);
        }}
        onRemember={(next) => {
          setRemember(next);
          args.onRemember(next);
        }}
      />
    );
  },
  title: 'Blocks/LoginScreen'
});

/** The login form in English over the Portuguese art. */
export const Default = meta.story({});

/** The same form in Portuguese. */
export const Portuguese = meta.story({ args: { labels: portuguese } });

/** The new-account form: confirm field and BACK, CREATE, GUEST. */
export const Register = meta.story({
  args: {
    mode: 'register' as const,
    values: { confirm: '', email: '', password: '', username: '' }
  }
});

/** The new-account form in Portuguese. */
export const RegisterPortuguese = meta.story({
  args: { labels: portuguese, mode: 'register' as const }
});

/** A request is running: every control holds. */
export const Busy = meta.story({
  args: {
    busy: true,
    status: '...',
    values: { confirm: '', email: '', password: 'secret', username: 'joana' }
  }
});

/** A request is on its way: the status line sits above the news. */
export const Status = meta.story({ args: { status: 'Conectando...' } });

/** The reset request: the username only, BACK, SEND, GUEST. */
export const Forgot = meta.story({ args: { mode: 'forgot' as const } });

/** The new password from a reset link: the username is read-only. */
export const Reset = meta.story({
  args: {
    mode: 'reset' as const,
    values: { confirm: '', email: '', password: '', username: 'joana' }
  }
});
