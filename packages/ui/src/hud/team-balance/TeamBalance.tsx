// spec: docs/specs/ui/hud.md#teambalance
import { omit, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { TweenEase } from '../../motion/eases.ts';

import { Bar } from '../../bar/Bar.tsx';
import { Display } from '../../display/Display.tsx';
import { Gauge, GaugeFill, GaugeTrack } from '../../gauge/Gauge.tsx';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry, useGeometry } from '../geometry.ts';
import { teamBalanceParts, teamBalanceRecipe } from './team-balance.recipe.ts';

/** Props of `TeamBalance`. */
export type TeamBalanceProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /**
     * Team 1's share, 0 to 1 (the `Equilibrio` progress control, `playGui.gui:278-279`): the container computes it from
     * the totals as the original's server does.
     */
    readonly balance: number;
    /** Milliseconds a new balance tweens over; 0 (default) swaps it at once, as the original's progress control does. */
    readonly duration?: number;
    /** The tween's easing (default `linear`). */
    readonly ease?: TweenEase;
    /** Overrides the "team balance" label. */
    readonly title?: string;
  };

const GEOMETRY = componentGeometry('TeamBalance');

/**
 * The team balance: a gauge of team 1's share of the points, team 1's colour over team 2's.
 * @param props the balance's props
 * @returns the balance element
 */
export function TeamBalance(props: TeamBalanceProps) {
  const messages = useContext(MessagesContext);
  // ADR 0044: the parts, labels and icons sit where this locale's bars put them.
  const geometry = useGeometry('TeamBalance');
  const rest = omit(
    props,
    'balance',
    'class',
    'duration',
    'ease',
    'preset',
    'theme',
    'title'
  );
  /** The label: the caller's text, else the localized message. */
  const title = () =>
    resolveText(messages, 'hud_team_balance', {}, props.title);
  return (
    <div
      {...rest}
      class={teamBalanceRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      style={GEOMETRY.box}
    >
      <Bar
        aria-hidden="true"
        class={teamBalanceParts.bar}
        style={geometry().part('bar')}
      />
      <Display
        aria-hidden="true"
        class={teamBalanceParts.display}
        style={geometry().part('display')}
      />
      <span
        aria-hidden="true"
        class={teamBalanceParts.divider}
        style={geometry().part('divider')}
      />
      <Text
        aria-hidden="true"
        class={teamBalanceParts.label}
        effect="emboss"
        role="hud-label"
        style={geometry().label('title')}
        trim
      >
        {title()}
      </Text>
      <Gauge
        aria-label={title()}
        class={teamBalanceParts.gauge}
        max={1}
        min={0}
        style={geometry().part('track')}
        value={props.balance}
      >
        <GaugeTrack class={teamBalanceParts.track}>
          <GaugeFill
            class={teamBalanceParts.fill}
            duration={props.duration}
            ease={props.ease}
          />
        </GaugeTrack>
      </Gauge>
    </div>
  );
}
