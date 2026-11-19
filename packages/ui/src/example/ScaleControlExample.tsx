// spec: docs/specs/ui/components.md#the-example
// The thin example that proves the stack end to end: ui-sdk parts (Button, Separator, Meter) and cva surfaces styled
// only by the `game` tokens, text resolved from `@botzin/i18n` messages through `MessagesContext`, uncontrolled state,
// and a gauge that tweens between two known values with anime.js. Place it inside a `GameRoot`.
import { createSignal, untrack, useContext } from 'solid-js';

import type { PresetThemeProps } from '../lib/variants.ts';
import type { TweenEase } from '../motion/eases.ts';

import { Button } from '../button/Button.tsx';
import { Display } from '../display/Display.tsx';
import { Divider } from '../divider/Divider.tsx';
import { Gauge, GaugeFill, GaugeTrack } from '../gauge/Gauge.tsx';
import { MessagesContext, resolveText } from '../lib/messages.ts';
import { Panel } from '../panel/Panel.tsx';
import { Text } from '../text/Text.tsx';
import { stepValue } from './scale-control.logic.ts';

/** Props of `ScaleControlExample`. */
export type ScaleControlExampleProps = PresetThemeProps & {
  /** The starting value (read once: the example is uncontrolled). Default 1. */
  readonly defaultValue?: number;
  /** Milliseconds the gauge tweens over (default 0, the Classic swap). */
  readonly duration?: number;
  /** The gauge's easing (default `linear`). */
  readonly ease?: TweenEase;
  /** Overrides the "Larger HUD" message. */
  readonly largerLabel?: string;
  /** The highest value (default 2). */
  readonly max?: number;
  /** The lowest value (default 0.5). */
  readonly min?: number;
  /** Called with each new value. */
  readonly onValueChange?: (value: number) => void;
  /** Overrides the "Smaller HUD" message. */
  readonly smallerLabel?: string;
  /** The step of each press (default 0.25). */
  readonly step?: number;
  /** Overrides the "HUD scale" message. */
  readonly title?: string;
};

/**
 * A small scale control: a title, a gauge of the value and two buttons that step it.
 * @param props the example's props
 * @returns the example's panel
 */
export function ScaleControlExample(props: ScaleControlExampleProps) {
  const messages = useContext(MessagesContext);
  const [value, setValue] = createSignal(
    untrack(() => props.defaultValue ?? 1)
  );
  /** The lowest value. */
  const min = () => props.min ?? 0.5;
  /** The highest value. */
  const max = () => props.max ?? 2;
  /** The title: the caller's text, else the localized message. */
  const title = () =>
    resolveText(messages, 'port_debug_hud_scale', {}, props.title);
  /**
   * Steps the value and reports it.
   * @param direction -1 for smaller, 1 for larger
   */
  const change = (direction: -1 | 1) => {
    const next = stepValue(
      value(),
      direction * (props.step ?? 0.25),
      min(),
      max()
    );
    setValue(next);
    props.onValueChange?.(next);
  };
  return (
    <Panel
      class="flex w-160 flex-col gap-4 p-4"
      preset={props.preset}
      theme={props.theme}
    >
      <Text as="p" role="heading" tone="default">
        {title()}
      </Text>
      <Display class="h-17 p-1">
        <Gauge
          aria-label={title()}
          class="h-full"
          max={max()}
          min={min()}
          value={value()}
        >
          <GaugeTrack>
            <GaugeFill duration={props.duration} ease={props.ease} />
          </GaugeTrack>
        </Gauge>
      </Display>
      <Divider />
      <div class="flex justify-between gap-4">
        <Button
          disabled={value() <= min()}
          onClick={() => {
            change(-1);
          }}
          size="sm"
        >
          {resolveText(
            messages,
            'port_debug_hud_smaller',
            {},
            props.smallerLabel
          )}
        </Button>
        <Button
          disabled={value() >= max()}
          onClick={() => {
            change(1);
          }}
          size="sm"
        >
          {resolveText(
            messages,
            'port_debug_hud_larger',
            {},
            props.largerLabel
          )}
        </Button>
      </div>
    </Panel>
  );
}
