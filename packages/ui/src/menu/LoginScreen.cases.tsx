// spec: docs/specs/ui/testing.md#server-rendering
import { LoginScreen, type LoginScreenProps } from './LoginScreen.tsx';

/** The English captions. */
export const english = {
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
  username: 'Username'
} as const;

/** The Portuguese captions the art was drawn for. */
export const portuguese = {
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

/** A returning player at the login form. */
export const sample = {
  artUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
  labels: english,
  mode: 'login',
  /** Leaves the sample visible. */
  onBack: () => undefined,
  /** Keeps the sample text fixed. */
  onChange: () => undefined,
  /** Leaves the sample visible. */
  onCreate: () => undefined,
  /** Leaves the sample visible. */
  onForgot: () => undefined,
  /** Leaves the sample visible. */
  onGuest: () => undefined,
  /** Leaves the sample visible. */
  onLogin: () => undefined,
  /** Leaves the sample visible. */
  onRegister: () => undefined,
  /** Keeps the sample box fixed. */
  onRemember: () => undefined,
  /** Leaves the sample visible. */
  onSave: () => undefined,
  /** Leaves the sample visible. */
  onSend: () => undefined,
  remember: false,
  valid: true,
  values: { confirm: '', email: '', password: 'secret', username: 'joana' }
} satisfies LoginScreenProps;

export default {
  /** The login form before the player types. */
  initial: () => <LoginScreen {...sample} />
};
