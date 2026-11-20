// spec: docs/specs/ui/hud.md#score
import { omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { GlyphFont } from '../../text/glyph-font.ts';

import { Bar } from '../../bar/Bar.tsx';
import { Display } from '../../display/Display.tsx';
import { AtlasIcon } from '../../icon/AtlasIcon.tsx';
import { AtlasesContext } from '../../lib/atlases.ts';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { GlyphText } from '../../text/GlyphText.tsx';
import { Text } from '../../text/Text.tsx';
import { componentGeometry, useGeometry } from '../geometry.ts';
import { scoreParts, scoreRecipe } from './score.recipe.ts';

/** Props of `Score`. */
export type ScoreProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /**
     * The original's bitmap font the scores are drawn with (`SCORE_DIGIT_FONT`, loaded by the container in
     * development, T-422); without it they draw in the vector role. The labels stay text.
     */
    readonly digitFont?: GlyphFont | undefined;
    /** Team 1's total (`txtTeam1Players`, `script:base/client/ui/playGui.gui:267-273`). */
    readonly team1: number;
    /** Overrides team 1's label (the "red team" message); the label keeps the original's wording after a recolour. */
    readonly team1Label?: string;
    /** Team 2's total (`txtTeam2Players`, `playGui.gui:281-287`). */
    readonly team2: number;
    /** Overrides team 2's label (the "white team" message). */
    readonly team2Label?: string;
  };

const GEOMETRY = componentGeometry('Score');
/** The two score controls (`txtTeam1Players`, `txtTeam2Players`). */
const TEAM_1 = GEOMETRY.valueSpec('team-1');
const TEAM_2 = GEOMETRY.valueSpec('team-2');

/**
 * The team scores: each team's total on its display, under the team's label, the separator between them. The totals
 * change by swapping the text, as the original's text controls do.
 * @param props the score's props
 * @returns the score element
 */
export function Score(props: ScoreProps) {
  const messages = useContext(MessagesContext);
  // ADR 0044: the parts, labels and icons sit where this locale's bars put them.
  const geometry = useGeometry('Score');
  const atlases = useContext(AtlasesContext);
  const rest = omit(
    props,
    'class',
    'digitFont',
    'preset',
    'team1',
    'team1Label',
    'team2',
    'team2Label',
    'theme'
  );
  return (
    <div
      {...rest}
      aria-label={resolveText(messages, 'port_aria_score', {})}
      class={scoreRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      role="group"
      style={GEOMETRY.box}
    >
      <Bar
        aria-hidden="true"
        class={scoreParts.bar}
        style={geometry().part('bar')}
      />
      <Display
        aria-hidden="true"
        class={scoreParts.display}
        style={geometry().part('display-team-1')}
      />
      <Display
        aria-hidden="true"
        class={scoreParts.display}
        style={geometry().part('display-team-2')}
      />
      <span
        aria-hidden="true"
        class={scoreParts.divider}
        style={geometry().part('divider')}
      />
      <Show when={atlases.general}>
        {(general) => (
          <span
            class={scoreParts.icon}
            style={geometry().icon('score-separator')}
          >
            <AtlasIcon
              manifest={general().manifest}
              name="score-separator"
              url={general().url}
            />
          </span>
        )}
      </Show>
      <Text
        class={scoreParts.label1}
        role="hud-label"
        style={geometry().label('team-1')}
        trim
      >
        {resolveText(messages, 'hud_red_team', {}, props.team1Label)}
      </Text>
      <Text
        class={scoreParts.label2}
        role="hud-label"
        style={geometry().label('team-2')}
        trim
      >
        {resolveText(messages, 'hud_white_team', {}, props.team2Label)}
      </Text>
      <GlyphText
        class={scoreParts.value1}
        data-team="1"
        font={props.digitFont}
        justify={TEAM_1.justify}
        rect={TEAM_1.rect}
        role="hud-score"
        style={GEOMETRY.value('team-1')}
        text={String(props.team1)}
      />
      <GlyphText
        class={scoreParts.value2}
        data-team="2"
        font={props.digitFont}
        justify={TEAM_2.justify}
        rect={TEAM_2.rect}
        role="hud-score"
        style={GEOMETRY.value('team-2')}
        text={String(props.team2)}
      />
    </div>
  );
}
