// spec: docs/specs/ui/hud.md#roundtimer
import {
  createEffect,
  createSignal,
  For,
  omit,
  Show,
  untrack,
  useContext
} from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { GlyphFont } from '../../text/glyph-font.ts';

import { Bar } from '../../bar/Bar.tsx';
import { AtlasIcon } from '../../icon/AtlasIcon.tsx';
import { AtlasesContext } from '../../lib/atlases.ts';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { tweenValue } from '../../motion/tween.ts';
import { GlyphText } from '../../text/GlyphText.tsx';
import { Text } from '../../text/Text.tsx';
import { componentGeometry } from '../geometry.ts';
import {
  clockText,
  ROUND_TIMER_NOTCH_PATH,
  ROUND_TIMER_RINGS,
  roundTimerParts,
  roundTimerRecipe
} from './round-timer.recipe.ts';

/** What the clock was set to: the original's `clientCmdSetTurnClock` (`script:base/client/game.cs:6-12`). */
export type RoundClock = {
  /** The time on the clock when it was set, in milliseconds. */
  readonly remainingMs: number;
  /** Whether it counts down from there (a turn runs) or holds (no turn: it shows its value, `00` for 0). */
  readonly running: boolean;
};

/** Props of `RoundTimer`. */
export type RoundTimerProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /**
     * The clock as last set. A new object restarts it: while `running` it counts down to 0 on its own, linearly, in
     * real time, and holds at 0 (`GuiClockHud`, `botzin.patch.exe` `FUN_004e3840`, `FUN_004e3980`).
     */
    readonly clock: RoundClock;
    /**
     * The original's bitmap font the clock's digits are drawn with (`ROUND_TIMER_DIGIT_FONT`, loaded by the container
     * in development, T-422); without it they draw in the vector role. The unit stays text.
     */
    readonly digitFont?: GlyphFont | undefined;
    /** Overrides the "s" unit label. */
    readonly unitLabel?: string;
  };

const GEOMETRY = componentGeometry('RoundTimer');
/** The clock's text control (`TurnClock`). */
const SECONDS = GEOMETRY.valueSpec('seconds');

/**
 * The turn clock: whole seconds left on a notched display. The sim sets it; the element counts down between the time
 * it was set to and 0 on its own clock (INV-UI-001: a tween between two known states, never past them).
 * @param props the timer's props
 * @returns the timer element
 */
export function RoundTimer(props: RoundTimerProps) {
  const messages = useContext(MessagesContext);
  const atlases = useContext(AtlasesContext);
  const [text, setText] = createSignal(
    untrack(() => clockText(props.clock.remainingMs))
  );
  // Each setting of the clock starts its own countdown; the next setting, or the owner's disposal, stops it.
  createEffect(
    () => props.clock,
    (clock) => {
      const running = tweenValue(
        {
          duration: clock.running ? clock.remainingMs : 0,
          from: clock.remainingMs,
          to: clock.running ? 0 : clock.remainingMs
        },
        (milliseconds) => {
          setText(clockText(milliseconds));
        }
      );
      return running.cancel;
    }
  );
  const rest = omit(
    props,
    'class',
    'clock',
    'digitFont',
    'preset',
    'theme',
    'unitLabel'
  );
  return (
    <div
      {...rest}
      aria-label={resolveText(messages, 'port_aria_round_timer', {})}
      class={roundTimerRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      role="timer"
      style={GEOMETRY.box}
    >
      <Bar
        aria-hidden="true"
        class={roundTimerParts.bar}
        style={GEOMETRY.part('bar')}
      />
      <svg
        aria-hidden="true"
        class={roundTimerParts.display}
        style={GEOMETRY.part('display')}
        viewBox="0 0 102 33"
      >
        <path
          d={ROUND_TIMER_NOTCH_PATH}
          style={{
            fill: 'var(--game-color-display-glow)',
            filter: 'blur(calc(2 * var(--game-space-unit)))',
            stroke: 'var(--game-color-display-glow)',
            'stroke-width': '2'
          }}
        />
        <path
          d={ROUND_TIMER_NOTCH_PATH}
          style={{ fill: 'var(--game-round-timer-display-bg)' }}
        />
        <For each={ROUND_TIMER_RINGS}>
          {(ring) => (
            <path
              d={ring.path}
              style={{ fill: 'none', stroke: ring.color, 'stroke-width': '1' }}
            />
          )}
        </For>
      </svg>
      <Show when={atlases.general}>
        {(general) => (
          <span class={roundTimerParts.icon} style={GEOMETRY.icon('stopwatch')}>
            <AtlasIcon
              manifest={general().manifest}
              name="stopwatch"
              url={general().url}
            />
          </span>
        )}
      </Show>
      <GlyphText
        class={roundTimerParts.value}
        data-clock=""
        font={props.digitFont}
        justify={SECONDS.justify}
        rect={SECONDS.rect}
        role="hud-clock"
        style={GEOMETRY.value('seconds')}
        text={text()}
      />
      <Text
        aria-hidden="true"
        class={roundTimerParts.unit}
        role="hud-clock-unit"
        style={GEOMETRY.label('unit')}
        trim
      >
        {resolveText(messages, 'hud_clock_unit', {}, props.unitLabel)}
      </Text>
    </div>
  );
}
