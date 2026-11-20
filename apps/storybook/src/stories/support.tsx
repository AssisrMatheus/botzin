// spec: docs/specs/ui/storybook.md#story-files
// Shared story helpers: a labelled row for galleries of variants, and the classes that force a pseudo-class state.
import type { JSX } from '@solidjs/web';

import { AtlasesContext } from '@botzin/ui/atlases';

import { storyAtlas } from '../preview/ui-bundle.ts';

/**
 * Forces the button's hover face without a pointer: the same utility `Button` applies behind `hover:`
 * (`button.recipe.ts`), so the story shows the state the component ships, never a copy of it.
 */
export const hoverPreview = 'text-game-fg-interactive-hover';

/**
 * A column of rows.
 * @param props the rows
 * @param props.children the rows
 * @returns the gallery
 */
export function Gallery(props: { readonly children: JSX.Element }) {
  return <div class="grid gap-6">{props.children}</div>;
}

/**
 * One labelled row of a gallery story. The label is story chrome in Storybook's own type, outside the game's
 * typography roles.
 * @param props the row's label and its items
 * @param props.children the items
 * @param props.label the row's name
 * @returns the row
 */
export function Row(props: {
  readonly children: JSX.Element;
  readonly label: string;
}) {
  return (
    <div class="grid gap-2">
      <span class="[font-family:system-ui,sans-serif] text-[11px] tracking-wide text-[#8a8a8a] uppercase">
        {props.label}
      </span>
      <div class="flex flex-wrap items-center gap-4">{props.children}</div>
    </div>
  );
}

/**
 * The atlases a HUD story reads (`AtlasesContext`), as the game provides them: the `ui/atlases` bundle's from the app's
 * `public/assets/` (T-427, `preview/ui-bundle.ts`), else the generated placeholders. Getters, read when the elements
 * render, after the preview's loader.
 */
const STORY_ATLASES = {
  /**
   * The general atlas.
   * @returns the atlas
   */
  get general() {
    return storyAtlas('general');
  },
  /**
   * The weapons atlas.
   * @returns the atlas
   */
  get weapons() {
    return storyAtlas('weapons');
  }
};

/**
 * Provides the story atlases to a HUD element's story, as the game provides its own (the bundle's, else placeholders).
 * @param props the story's content
 * @param props.children the content
 * @returns the content with the atlases in context
 */
export function WithPlaceholderAtlases(props: {
  readonly children: JSX.Element;
}) {
  return (
    <AtlasesContext value={STORY_ATLASES}>{props.children}</AtlasesContext>
  );
}
