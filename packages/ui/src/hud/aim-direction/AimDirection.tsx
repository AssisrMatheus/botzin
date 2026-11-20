// spec: docs/specs/ui/hud.md#aimdirection
import { omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { Bar } from '../../bar/Bar.tsx';
import { Display } from '../../display/Display.tsx';
import { AtlasIcon } from '../../icon/AtlasIcon.tsx';
import { AtlasesContext } from '../../lib/atlases.ts';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry, useGeometry } from '../geometry.ts';
import {
  aimDirectionParts,
  aimDirectionRecipe,
  degreesText
} from './aim-direction.recipe.ts';

/** Props of `AimDirection`. */
export type AimDirectionProps = Omit<
  ElementProps<'div'>,
  'children' | 'style'
> &
  PresetThemeProps & {
    /** The bot's angle (pitch) in degrees (`GuiAngleHud` axis 0). */
    readonly angle: number;
    /** Overrides the "angle" label. */
    readonly angleLabel?: string;
    /** The bot's direction in degrees, [0, 360) (`GuiAngleHud` axis 2). */
    readonly direction: number;
    /** Overrides the "direction" label. */
    readonly directionLabel?: string;
    /**
     * Whether the values show (default true): the original prints them only while the client controls its bot, and the
     * boxes stay blank from the shot to the next turn (`docs/research/play-gui.md`, "HUD in flight").
     */
    readonly shown?: boolean;
  };

const GEOMETRY = componentGeometry('AimDirection');

/**
 * The aim readout: the bot's angle and direction in degrees with one decimal. A new value swaps the text at once, as
 * the original redraws it.
 * @param props the readout's props
 * @returns the readout element
 */
export function AimDirection(props: AimDirectionProps) {
  const messages = useContext(MessagesContext);
  // ADR 0044: the parts, labels and icons sit where this locale's bars put them.
  const geometry = useGeometry('AimDirection');
  const atlases = useContext(AtlasesContext);
  const rest = omit(
    props,
    'angle',
    'angleLabel',
    'class',
    'direction',
    'directionLabel',
    'preset',
    'shown',
    'theme'
  );
  /** Whether the values show. */
  const shown = () => props.shown ?? true;
  return (
    <div
      {...rest}
      aria-label={resolveText(messages, 'port_aria_aim', {})}
      class={aimDirectionRecipe({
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
        class={aimDirectionParts.bar}
        style={geometry().part('bar')}
      />
      <Display
        aria-hidden="true"
        class={aimDirectionParts.display}
        style={geometry().part('display-angle')}
      />
      <Display
        aria-hidden="true"
        class={aimDirectionParts.display}
        style={geometry().part('display-direction')}
      />
      <span
        aria-hidden="true"
        class={aimDirectionParts.degree}
        style={geometry().part('degree-angle')}
      />
      <span
        aria-hidden="true"
        class={aimDirectionParts.degree}
        style={geometry().part('degree-direction')}
      />
      <span
        aria-hidden="true"
        class={aimDirectionParts.divider}
        style={geometry().part('divider')}
      />
      <Show when={atlases.general}>
        {(general) => (
          <>
            <span
              class={aimDirectionParts.icon}
              style={geometry().icon('angle')}
            >
              <AtlasIcon
                manifest={general().manifest}
                name="angle"
                url={general().url}
              />
            </span>
            <span
              class={aimDirectionParts.icon}
              style={geometry().icon('direction')}
            >
              <AtlasIcon
                manifest={general().manifest}
                name="direction"
                url={general().url}
              />
            </span>
          </>
        )}
      </Show>
      <Text
        class={aimDirectionParts.label}
        effect="emboss"
        role="hud-label"
        style={geometry().label('angle')}
        trim
      >
        {resolveText(messages, 'hud_angle', {}, props.angleLabel)}
      </Text>
      <Text
        class={aimDirectionParts.label}
        effect="emboss"
        role="hud-label"
        style={geometry().label('direction')}
        trim
      >
        {resolveText(messages, 'hud_direction', {}, props.directionLabel)}
      </Text>
      <Text
        class={aimDirectionParts.value}
        data-axis="angle"
        role="hud-value"
        style={GEOMETRY.value('angle')}
      >
        {shown() ? degreesText(props.angle) : ''}
      </Text>
      <Text
        class={aimDirectionParts.value}
        data-axis="direction"
        role="hud-value"
        style={GEOMETRY.value('direction')}
      >
        {shown() ? degreesText(props.direction) : ''}
      </Text>
    </div>
  );
}
