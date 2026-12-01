// spec: docs/specs/networking/accounts.md#password-reset

import { type Locale } from './locale';
import { PLACEHOLDERS } from './placeholders';

/** Localized strings shared verbatim by HTML and plain-text e-mail renderers. */
export type TemplateCopy = {
  readonly action: string;
  readonly expires: string;
  readonly fallback: string;
  readonly footer: string;
  readonly greeting: string;
  readonly heading: string;
  readonly ignore: string;
  readonly intro: string;
  readonly subject: string;
};

const PASSWORD_RESET_COPY = {
  en: {
    action: 'Reset password',
    expires: `This link expires in ${PLACEHOLDERS.minutes} minutes and can only be used once.`,
    fallback: 'Or copy and paste this link into your browser:',
    footer: 'Botzin!!! — Automated account message',
    greeting: `Hi ${PLACEHOLDERS.username},`,
    heading: 'Password reset',
    ignore: 'Ignore this e-mail if you did not ask to reset your password.',
    intro:
      'We received a request to reset the password for your Botzin!!! account.',
    subject: 'Reset your Botzin!!! password'
  },
  'pt-BR': {
    action: 'Redefinir senha',
    expires: `Este link expira em ${PLACEHOLDERS.minutes} minutos e só pode ser usado uma vez.`,
    fallback: 'Ou copie e cole este link no seu navegador:',
    footer: 'Botzin!!! — Mensagem automática de conta',
    greeting: `Olá, ${PLACEHOLDERS.username},`,
    heading: 'Redefinição de senha',
    ignore: 'Ignore este e-mail se você não pediu para redefinir sua senha.',
    intro: 'Recebemos um pedido para redefinir a senha da sua conta Botzin!!!',
    subject: 'Redefina sua senha do Botzin!!!'
  }
} as const satisfies Record<Locale, TemplateCopy>;

// spec: docs/specs/networking/accounts.md#e-mail-verification
const VERIFY_EMAIL_COPY = {
  en: {
    action: 'Verify e-mail',
    expires: `This link expires in ${PLACEHOLDERS.hours} hours and can only be used once.`,
    fallback: 'Or copy and paste this link into your browser:',
    footer: 'Botzin!!! — Automated account message',
    greeting: `Hi ${PLACEHOLDERS.username},`,
    heading: 'Verify your e-mail',
    ignore: 'Ignore this e-mail if you did not create a Botzin!!! account.',
    intro:
      'Welcome to Botzin!!! Confirm your e-mail address to finish creating your account. The link also signs you in.',
    subject: 'Verify your Botzin!!! e-mail'
  },
  'pt-BR': {
    action: 'Verificar e-mail',
    expires: `Este link expira em ${PLACEHOLDERS.hours} horas e só pode ser usado uma vez.`,
    fallback: 'Ou copie e cole este link no seu navegador:',
    footer: 'Botzin!!! — Mensagem automática de conta',
    greeting: `Olá, ${PLACEHOLDERS.username},`,
    heading: 'Verifique seu e-mail',
    ignore: 'Ignore este e-mail se você não criou uma conta Botzin!!!',
    intro:
      'Bem-vindo ao Botzin!!! Confirme seu endereço de e-mail para concluir a criação da conta. O link também faz o login.',
    subject: 'Verifique seu e-mail do Botzin!!!'
  }
} as const satisfies Record<Locale, TemplateCopy>;

/** Returns the localized copy object for the verify-email e-mail. */
export const resolveVerifyEmailCopy = (locale: Locale): TemplateCopy =>
  VERIFY_EMAIL_COPY[locale];

/** Returns the localized copy object for the password-reset e-mail. */
export const resolvePasswordResetCopy = (locale: Locale): TemplateCopy =>
  PASSWORD_RESET_COPY[locale];
