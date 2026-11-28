// spec: docs/specs/ui/hud.md#layout
import type {
  ComponentSpec,
  GameComponentName
} from '@botzin/design-system/components';

import { GAME_COMPONENTS } from '@botzin/design-system/components';
import { classicFrame } from '@botzin/ui-behaviours/scale';
import { hudLocale } from '@botzin/ui/locale';
import { For, Show } from 'solid-js';

import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { barDrop } from './hud-layout.ts';

/** The exposed surfaces of each bar, including the dividing row below the chat strip. */
const EDGES = [
  ['Score', 'bar', 'left'],
  ['RoundTimer', 'bar', 'right'],
  ['ChatInput', 'header', 'left'],
  ['ChatInput', 'trough', 'right'],
  ['ChatInput', 'rule', 'left'],
  ['ChatInput', 'rule', 'right'],
  ['AimDirection', 'bar', 'left'],
  ['Inventory', 'bar', 'right']
] as const satisfies readonly (readonly [
  GameComponentName,
  string,
  'left' | 'right'
])[];

/**
 * Continues each visible bar surface with its original CSS brush, bevel and locale-specific row geometry. With the
 * bottom bar not drawn (`barHidden`), the aim and inventory fills go and the chat strip's fills drop with the chat.
 */
export function SideFills(props: { readonly barHidden?: boolean }) {
  const locale = hudLocale(getLocale());
  return (
    <For each={EDGES}>
      {([name, surface, side]) => {
        const spec: ComponentSpec = GAME_COMPONENTS[name];
        const part = spec.parts.find((item) => item.name === surface);
        if (!part) throw new Error(`Missing HUD surface ${name}.${surface}`);
        const [, y, , height] =
          (locale === 'en'
            ? undefined
            : spec.locales?.[locale]?.parts?.[surface]) ?? part.rect;
        return (
          <Show
            when={
              !(
                props.barHidden === true &&
                (name === 'AimDirection' || name === 'Inventory')
              )
            }
          >
            <div
              aria-hidden="true"
              data-side-fill={`${name}-${surface}-${side}`}
              style={{
                ...part.recipe,
                ...(name === 'Score'
                  ? {
                      background:
                        'var(--game-pattern-brushed), linear-gradient(var(--game-color-metal-lit), var(--game-color-metal-lit))'
                    }
                  : {}),
                [side === 'left' ? 'right' : 'left']: '100%',
                ...(y === 0
                  ? { top: '0' }
                  : {
                      bottom: `${String(
                        classicFrame.height -
                          y -
                          height -
                          barDrop(name, props.barHidden !== true)
                      )}px`
                    }),
                height: `${String(height)}px`,
                'pointer-events': 'none',
                position: 'absolute',
                width: 'var(--classic-side-extension, 0px)'
              }}
            />
          </Show>
        );
      }}
    </For>
  );
}
