// spec: docs/specs/ui/hud.md#motdarea
import { For, omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { Bar } from '../../bar/Bar.tsx';
import { Display } from '../../display/Display.tsx';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { ChatMarkup } from '../../menu/ChatMarkup.tsx';
import { Text } from '../../text/Text.tsx';
import { componentGeometry, placeIn } from '../geometry.ts';
import {
  MOTD_LIST_RECT,
  motdAreaParts,
  motdAreaRecipe
} from './motd-area.recipe.ts';

/** Props of `MOTDArea`. */
export type MOTDAreaProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /** The broadcast lines, oldest first (`infoInGameBroadCastList.addText`, `mase.cs:825-828`); the last ones show. */
    readonly lines: readonly string[];
    /** Opens the full bulletin while a match is active. */
    readonly onOpen?: ((trigger: HTMLButtonElement) => void) | undefined;
    /** The localized welcome line whose inline brand colour should render. */
    readonly welcome?: string;
  };

const GEOMETRY = componentGeometry('MOTDArea');
const LIST = placeIn(MOTD_LIST_RECT, [
  GEOMETRY.spec.box[0],
  GEOMETRY.spec.box[1]
]);

/**
 * The message-of-the-day area: the server's broadcast lines on the top bar's long display, the newest at the bottom.
 * @param props the area's props
 * @returns the area element
 */
export function MOTDArea(props: MOTDAreaProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'lines',
    'onOpen',
    'preset',
    'theme',
    'welcome'
  );
  return (
    <div
      {...rest}
      class={motdAreaRecipe({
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
        class={motdAreaParts.bar}
        style={GEOMETRY.part('bar')}
      />
      <Display
        aria-hidden="true"
        class={motdAreaParts.display}
        style={GEOMETRY.part('display')}
      />
      <span
        aria-hidden="true"
        class={motdAreaParts.divider}
        style={GEOMETRY.part('divider')}
      />
      <div
        aria-label={resolveText(messages, 'port_aria_broadcast', {})}
        aria-live="polite"
        class={motdAreaParts.list}
        role="log"
        style={LIST}
      >
        <div class={motdAreaParts.lines}>
          <For each={props.lines} keyed={false}>
            {(line) => (
              <Text as="p" class={motdAreaParts.line} role="motd">
                {line() === props.welcome ? (
                  <ChatMarkup text={line()} />
                ) : (
                  line()
                )}
              </Text>
            )}
          </For>
        </div>
      </div>
      <Show when={props.onOpen}>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={resolveText(messages, 'port_aria_broadcast', {})}
          class="pointer-events-auto absolute inset-0 cursor-pointer bg-transparent focus-visible:outline-offset-[-2px]"
          onClick={(event) => props.onOpen?.(event.currentTarget)}
        />
      </Show>
    </div>
  );
}
