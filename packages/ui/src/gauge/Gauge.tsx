// spec: docs/specs/ui/design-system.md#shared-surfaces
// spec: docs/specs/ui/components.md#animation
// Built on ui-sdk's Meter (role, range, value text, `--meter-value`). The fill is MeterIndicator rendered as the
// sliding window of `gauge.recipe.ts`; it drops the indicator's inline width so the paint never stretches.
import type { ComponentProps } from '@solidjs/web';

import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/solid/meter';
import {
  createContext,
  createEffect,
  createMemo,
  omit,
  useContext
} from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';
import type { TweenEase } from '../motion/eases.ts';

import { forwardRef } from '../lib/ref.ts';
import { createTweens } from '../motion/tween.ts';
import {
  gaugeFillPaintRecipe,
  gaugeFillRecipe,
  gaugeFraction,
  type GaugePattern,
  gaugeRecipe,
  gaugeTrackRecipe
} from './gauge.recipe.ts';

/** What a gauge shares with its track and fill. */
type GaugeState = {
  readonly fraction: () => number;
  readonly pattern: () => GaugePattern;
};

const GaugeContext = createContext<GaugeState>();

/** Props of `GaugeFill`. */
export type GaugeFillProps = PresetThemeProps & {
  /** Extra classes for the window. Override the paint with `--gui-gauge-fill`. */
  readonly class?: ClassValue;
  /** Milliseconds a change of value tweens over; 0 (default, the original's swap) moves at once. */
  readonly duration?: number;
  /** The tween's easing (default `linear`, the original's timing). */
  readonly ease?: TweenEase;
};

/** Props of `Gauge`: ui-sdk Meter's, with the recipe's variants. */
export type GaugeProps = Omit<ComponentProps<typeof Meter>, 'class'> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** `stripes` (team balance, default) or `meter` (power meter). */
    readonly pattern?: GaugePattern;
  };

/** Props of `GaugeTrack`. */
export type GaugeTrackProps = Omit<ComponentProps<typeof MeterTrack>, 'class'> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. Override the paint with `--gui-gauge-track`. */
    readonly class?: ClassValue;
  };

/**
 * A gauge: a reading within a range, drawn as a track and a fill. Name it with `aria-label`.
 * @param props the gauge's props
 * @returns ui-sdk's Meter, holding the track
 */
export function Gauge(props: GaugeProps) {
  const fraction = createMemo(() =>
    gaugeFraction(props.value, props.min ?? 0, props.max ?? 100)
  );
  const rest = omit(props, 'class', 'pattern', 'preset', 'theme');
  const state: GaugeState = {
    fraction,
    /** The look, `stripes` unless the caller picked `meter`. */
    pattern: () => props.pattern ?? 'stripes'
  };
  return (
    <GaugeContext value={state}>
      <Meter
        {...rest}
        class={gaugeRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
      />
    </GaugeContext>
  );
}

/**
 * The part of the track the reading covers. A change of value tweens from the old reading to the new one (INV-UI-001:
 * between the two known states, never past them) when `duration` is above 0.
 * @param props the fill's props
 * @returns ui-sdk's MeterIndicator, rendered as the sliding window and its paint
 */
export function GaugeFill(props: GaugeFillProps) {
  const gauge = useContext(GaugeContext);
  const start = createTweens();
  let fillWindow: HTMLElement | undefined;
  createEffect(
    () => gauge.fraction(),
    (next, previous) => {
      if (previous === undefined || fillWindow === undefined) return;
      start(fillWindow, {
        duration: props.duration ?? 0,
        ease: props.ease ?? 'linear',
        from: previous,
        property: '--gui-gauge-fraction',
        to: next
      });
    }
  );
  return (
    <MeterIndicator
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      render={(part) => {
        const attrs = omit(part, 'ref', 'style');
        return (
          <div
            {...attrs}
            class={gaugeFillRecipe({
              class: props.class,
              preset: props.preset,
              theme: props.theme
            })}
            ref={forwardRef<HTMLDivElement>(part.ref, (element) => {
              fillWindow = element;
            })}
            style={{ '--gui-gauge-fraction': String(gauge.fraction()) }}
          >
            <span
              aria-hidden="true"
              class={gaugeFillPaintRecipe({
                pattern: gauge.pattern(),
                preset: props.preset,
                theme: props.theme
              })}
            />
          </div>
        );
      }}
    />
  );
}

/**
 * The gauge's track. Put `GaugeFill` inside it.
 * @param props the track's props
 * @returns ui-sdk's MeterTrack
 */
export function GaugeTrack(props: GaugeTrackProps) {
  const gauge = useContext(GaugeContext);
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <MeterTrack
      {...rest}
      class={gaugeTrackRecipe({
        class: props.class,
        pattern: gauge.pattern(),
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
