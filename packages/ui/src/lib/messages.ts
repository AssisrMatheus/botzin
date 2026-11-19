// spec: docs/specs/ui/components.md#text-and-localization
// How a pure component shows localized text (owner, T-403: every UI string is a message of `@botzin/i18n`). This
// package cannot import the app's compiled messages (packages never import an app, and the app compiles Paraglide),
// so the app hands its compiled message functions down once, through `MessagesContext`, and each component resolves
// the keys it shows; a text prop overrides one string. TypeScript checks the hand-over: the app's `m` must have every
// key of `UiMessageInputs` with matching inputs, and `messages.test.ts` checks every key exists in each locale of
// `@botzin/i18n` with the same placeholders.
import { createContext } from 'solid-js';

/** Every message key this package shows, with the inputs each takes (`{}` for none). */
export type UiMessageInputs = {
  readonly port_debug_hud_larger: Record<string, never>;
  readonly port_debug_hud_scale: Record<string, never>;
  readonly port_debug_hud_smaller: Record<string, never>;
};

/** A message key this package shows. */
export type UiMessageKey = keyof UiMessageInputs;

/** The keys of `UiMessageInputs` with their placeholder names, for the locale check. */
export const UI_MESSAGE_PLACEHOLDERS: {
  readonly [K in UiMessageKey]: readonly (keyof UiMessageInputs[K])[];
} = {
  port_debug_hud_larger: [],
  port_debug_hud_scale: [],
  port_debug_hud_smaller: []
};

/** One compiled message: Paraglide's `m.<key>`, or a stand-in in a story or test. */
export type UiMessage<Inputs> = (inputs: Inputs) => string;

/** The messages a screen of components needs: the app's compiled `m` satisfies it structurally. */
export type UiMessages = {
  readonly [K in UiMessageKey]: UiMessage<UiMessageInputs[K]>;
};

/**
 * The compiled messages, provided once above the components (`<MessagesContext value={m}>`). Optional: a component whose
 * every string comes in through props renders without it.
 */
export const MessagesContext = createContext<null | UiMessages>(null);

/**
 * The text a component shows for one message: the override when the caller passed one, else the message in the
 * current locale, else the key itself (a visible gap, never an English default baked into the component).
 * @param messages the provided messages, or null without a provider
 * @param key the message key
 * @param inputs the message's inputs
 * @param override the caller's text, which wins when set
 * @returns the text to render
 */
export const resolveText = <K extends UiMessageKey>(
  messages: null | UiMessages,
  key: K,
  inputs: UiMessageInputs[K],
  override?: string
): string => {
  if (override !== undefined) return override;
  if (messages === null) return key;
  const message: UiMessage<UiMessageInputs[K]> = messages[key];
  return message(inputs);
};
