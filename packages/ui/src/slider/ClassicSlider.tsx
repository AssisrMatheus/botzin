// spec: docs/specs/ui/classic-menu.md#options-access
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue
} from '@ui-sdk/solid/slider';
import { Show } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { FitLabel } from '../text/FitLabel.tsx';
import { sliderRecipe } from './slider.recipe.ts';

/** A bounded value or a two-ended interval. The caller supplies localized thumb labels. */
export type ClassicSliderProps<
  Value extends number | number[] = number | number[]
> = PresetThemeProps & {
  readonly class?: ClassValue;
  readonly defaultValue?: Value;
  readonly disabled?: boolean;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly onValueChange?: (value: Value) => void;
  readonly onValueCommit?: (value: Value) => void;
  readonly rangeLabels?: readonly [string, string];
  readonly step: number;
  readonly value?: Value;
};

/** Renders a recessed classic rail, beveled handles and the current numeric reading. */
export function ClassicSlider<Value extends number | number[]>(
  props: ClassicSliderProps<Value>
) {
  const thumb =
    'h-14 w-9 border-2 [border-style:outset] bg-game-metal-lit shadow-sm hover:brightness-110 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-current';
  return (
    <Slider<Value>
      aria-label={props.label}
      class={sliderRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      defaultValue={props.defaultValue}
      disabled={props.disabled}
      min={props.min}
      max={props.max}
      step={props.step}
      value={props.value}
      onValueChange={props.onValueChange}
      onValueCommit={props.onValueCommit}
    >
      <SliderControl class="flex h-22 min-w-32 touch-none items-center px-5">
        <SliderTrack class="relative h-4 w-full border border-game-display-rim bg-game-display-face-deep">
          <SliderIndicator class="absolute h-full bg-game-metal-lit" />
          <SliderThumb
            index={0}
            aria-label={props.rangeLabels?.[0] ?? props.label}
            class={thumb}
          />
          <Show when={props.rangeLabels}>
            {(labels) => (
              <SliderThumb index={1} aria-label={labels()[1]} class={thumb} />
            )}
          </Show>
        </SliderTrack>
      </SliderControl>
      <SliderValue class="h-18 min-w-0 tabular-nums">
        {(state) => <FitLabel text={state.text} />}
      </SliderValue>
    </Slider>
  );
}
