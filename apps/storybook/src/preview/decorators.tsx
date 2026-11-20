// spec: docs/specs/ui/storybook.md#the-story-frame
// The one global decorator: every story renders inside the frame the game gives its components. It supplies layout,
// the token root and the selected locale, nothing else (no data, no store, no engine): a story builds its subject from
// literal args, which is what proves the component pure.
import { scaleAttrs, uiScale } from '@botzin/ui-behaviours/scale';
import { LocaleContext } from '@botzin/ui/locale';
import { MessagesContext } from '@botzin/ui/messages';
import { GameRoot } from '@botzin/ui/root';
import { createEffect } from 'solid-js';
import { createJSXDecorator } from 'storybook-solidjs-vite';

import { m } from '../../__generated__/paraglide/messages.js';
import { presetOf, teamColourOf, themeOf, userScaleOf } from './globals.ts';
import { selectStoryLocale, storyLocale } from './locale.ts';

/**
 * The story frame, outermost first: a scale layer (`@botzin/ui-behaviours/scale`, base 1 times the toolbar's
 * multiplier) that also carries the team-colour overrides and the page language; the compiled messages
 * (`MessagesContext`, ADR 0037); `GameRoot` with the toolbar's theme and preset; and the story frame, the element the
 * snapshot runner screenshots (`data-story-frame`), shrink-wrapped to the story. The frame sits inside the scale layer,
 * never on it: the layer is an inline-size container (`scale.css`), whose width does not follow its content. Runs once
 * per story mount: `context.globals` is a reactive store, so the attributes follow the toolbar without re-running the
 * decorator.
 */
export const withStoryFrame = createJSXDecorator((Story, context) => {
  createEffect(
    (): unknown => context.globals.locale,
    (locale) => {
      selectStoryLocale(locale);
    }
  );
  /** The toolbar's user scale multiplier, clamped. */
  const user = () => userScaleOf(context.globals.scale);
  /** The scale layer's attributes for that multiplier on a base of 1. */
  const layer = () => scaleAttrs(uiScale({ base: 1, user: user() }), user());

  return (
    <div
      data-ui-scale-layer=""
      data-ui-scaled={layer()['data-ui-scaled']}
      lang={storyLocale()}
      style={{
        '--game-override-color-team-1': teamColourOf(context.globals.team1),
        '--game-override-color-team-2': teamColourOf(context.globals.team2),
        '--ui-scale': layer().style['--ui-scale'],
        '--ui-user-scale': layer().style['--ui-user-scale']
      }}
    >
      <MessagesContext value={m}>
        {/* ADR 0044: the HUD elements place their parts as this locale's bars do. */}
        <LocaleContext value={storyLocale}>
          <GameRoot
            preset={presetOf(context.globals.preset)}
            theme={themeOf(context.globals.theme)}
          >
            <div class="inline-block align-top" data-story-frame="">
              <Story />
            </div>
          </GameRoot>
        </LocaleContext>
      </MessagesContext>
    </div>
  );
});
