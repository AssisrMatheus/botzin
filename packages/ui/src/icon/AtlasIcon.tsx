// spec: docs/specs/ui/design-system.md#icon-atlases
import type { JSX } from '@solidjs/web';

import {
  atlasIconStyle,
  type AtlasManifest
} from '@botzin/design-system/atlases';
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { iconRecipe } from './icon.recipe.ts';

/** Props of `AtlasIcon`. */
export type AtlasIconProps = Omit<ElementProps<'span'>, 'children' | 'style'> &
  PresetThemeProps & {
    /** A localized name when the icon carries meaning on its own; without one it is hidden from screen readers. */
    readonly label?: string;
    /** The atlas's manifest (`<atlas>.json` beside the image). */
    readonly manifest: AtlasManifest;
    /** The icon's name in the manifest, such as `stopwatch` or `singlecannon-idle`. */
    readonly name: string;
    /** The atlas image's URL. */
    readonly url: string;
  };

/** A missing icon still takes no space: an empty box, marked for tests and snapshots. */
const MISSING: JSX.CSSProperties = { height: '0', width: '0' };

/**
 * One icon of a context atlas, sized in layer units.
 * @param props the icon's props
 * @returns the icon element
 */
export function AtlasIcon(props: AtlasIconProps) {
  /** The icon's box and atlas cell, or undefined when the manifest lacks it. */
  const style = () => atlasIconStyle(props.manifest, props.url, props.name);
  const rest = omit(
    props,
    'class',
    'label',
    'manifest',
    'name',
    'preset',
    'theme',
    'url'
  );
  return (
    <span
      {...rest}
      aria-hidden={props.label === undefined ? 'true' : undefined}
      aria-label={props.label}
      class={iconRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-missing={style() === undefined ? '' : undefined}
      role={props.label === undefined ? undefined : 'img'}
      style={style() ?? MISSING}
    />
  );
}
