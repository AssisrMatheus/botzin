// spec: docs/specs/ui/testing.md#the-game-wrapper
// The frame the game gives its components, for tests: the UI scale layer, the messages of one locale and `GameRoot`,
// outermost first, the same order as the story frame (docs/specs/ui/storybook.md#the-story-frame). The parts come in
// from the caller (`createGameRender({ GameRoot, MessagesContext, scaleAttrs })`): this package is imported by
// `@botzin/ui` and `@botzin/ui-behaviours` for their own tests, so importing them back would make a dependency cycle,
// which Turborepo refuses.
import type { JSX } from '@solidjs/web';
import type { Context } from 'solid-js';

import { localeMessages, type TestLocale } from './messages.ts';
import { render } from './render.ts';

/** How one render frames its tree. */
export type GameOptions = {
  /** The locale whose messages are provided (default `en`); `null` messages provide none. */
  readonly locale?: TestLocale;
  /** No messages provider at all, to test a component that renders without one. */
  readonly noMessages?: boolean;
  /** `GameRoot`'s preset. */
  readonly preset?: 'classic' | 'modern';
  /** The user scale multiplier on a base of 1 (default 1). */
  readonly scale?: number;
  /** `GameRoot`'s theme. */
  readonly theme?: 'original';
};

/** The components and functions the wrapper composes, from the packages under test. */
export type GameParts<Messages> = {
  /** `@botzin/ui/root`'s `GameRoot`. */
  readonly GameRoot: (props: {
    readonly children?: JSX.Element;
    readonly preset?: 'classic' | 'modern';
    readonly theme?: 'original';
  }) => JSX.Element;
  /** `@botzin/ui/messages`'s `MessagesContext`. */
  readonly MessagesContext: Context<Messages | null>;
  /** The scale layer's attributes for a user multiplier (`scaleAttrs(uiScale({ base: 1, user }), user)`); none without. */
  readonly scaleAttrs?: (user: number) => ScaleLayerAttrs;
};

/** The scale layer's attributes for a user multiplier, as `@botzin/ui-behaviours/scale` builds them. */
export type ScaleLayerAttrs = {
  readonly 'data-ui-scale-layer': string;
  readonly 'data-ui-scaled': string | undefined;
  readonly style: Readonly<Record<string, string>>;
};

/**
 * A `render` that frames its tree like the game: scale layer, messages, `GameRoot`.
 * @param parts the components and functions of the packages under test
 * @returns `render(ui, options)`, with Testing Library's result
 */
export const createGameRender =
  <Messages,>(parts: GameParts<Messages>) =>
  (ui: () => JSX.Element, options: GameOptions = {}) => {
    const { GameRoot, MessagesContext } = parts;
    const layer = parts.scaleAttrs?.(options.scale ?? 1);
    const messages = (
      options.noMessages === true
        ? null
        : localeMessages(options.locale ?? 'en')
    ) as Messages | null;
    return render(ui, {
      /**
       * The frame around the tree.
       * @param props the wrapped tree
       * @param props.children the tree
       * @returns the framed tree
       */
      wrapper: (props: { readonly children?: JSX.Element }) => (
        <div
          data-ui-scale-layer={layer?.['data-ui-scale-layer']}
          data-ui-scaled={layer?.['data-ui-scaled']}
          lang={options.locale ?? 'en'}
          style={layer?.style}
        >
          <MessagesContext value={messages}>
            <GameRoot preset={options.preset} theme={options.theme}>
              {props.children}
            </GameRoot>
          </MessagesContext>
        </div>
      )
    });
  };
