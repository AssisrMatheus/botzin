// spec: docs/specs/ui/hud.md#powerbar
import { For, omit, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { Bar } from '../../bar/Bar.tsx';
import { Display } from '../../display/Display.tsx';
import { Gauge, GaugeFill, GaugeTrack } from '../../gauge/Gauge.tsx';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import {
  isMotion,
  type MotionValue,
  restingValue
} from '../../motion/motion-value.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry, useGeometry } from '../geometry.ts';
import { powerBarParts, powerBarRecipe } from './power-bar.recipe.ts';

/** Props of `PowerBar`. */
export type PowerBarProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /**
     * The charge, 0 to 1: at rest (a number), or charging (a `Motion` from the charge's start to 1 over the time the
     * sim's rate takes, `statePowerRate x 0.032` per 32 ms tick, clamped at 1: `packages/sim/src/image.rs`, `bin:0x4d51f0`).
     * The meter moves linearly on its own clock while charging and rests on the next value.
     */
    readonly power: MotionValue;
  };

const GEOMETRY = componentGeometry('PowerBar');

/**
 * The power meter: the charge ramp over the striped display, under the 0 to 100 scale. The sim reports when the charge
 * starts and where it rests; the meter tweens between those states (INV-UI-001), linearly, as the sim charges.
 * @param props the meter's props
 * @returns the meter element
 */
export function PowerBar(props: PowerBarProps) {
  const messages = useContext(MessagesContext);
  // ADR 0044: the parts, labels and icons sit where this locale's bars put them.
  const geometry = useGeometry('PowerBar');
  const rest = omit(props, 'class', 'power', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={powerBarRecipe({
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
        class={powerBarParts.bar}
        style={geometry().part('bar')}
      />
      <span
        aria-hidden="true"
        class={powerBarParts.divider}
        style={geometry().part('divider')}
      />
      <Display class={powerBarParts.display} style={geometry().part('display')}>
        <Gauge
          aria-label={resolveText(messages, 'port_aria_power', {})}
          class={powerBarParts.gauge}
          max={1}
          min={0}
          pattern="meter"
          value={restingValue(props.power)}
        >
          <GaugeTrack>
            <GaugeFill
              class={powerBarParts.fill}
              motion={isMotion(props.power) ? props.power : undefined}
            />
          </GaugeTrack>
        </Gauge>
      </Display>
      {/* After the display: the original's scale (`bottom.png` 116,24 to 436,29) sits on the display's top edge (T-415). */}
      <For each={GEOMETRY.spec.labels}>
        {(label) => (
          <Text
            aria-hidden="true"
            class={powerBarParts.scale}
            role="hud-label"
            style={geometry().label(label.name)}
            trim
          >
            {resolveText(messages, 'hud_power_scale', { value: label.text })}
          </Text>
        )}
      </For>
    </div>
  );
}
