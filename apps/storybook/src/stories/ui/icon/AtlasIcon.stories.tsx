// spec: docs/specs/ui/storybook.md#placeholder-atlases
import { atlasMemberNames } from '@botzin/design-system/atlases';
import { AtlasIcon } from '@botzin/ui/icon';
import { For } from 'solid-js';

import preview from '#storybook/preview';

import { placeholderAtlas } from '../../../fixtures/placeholder-atlas.ts';
import { storyAtlas } from '../../../preview/ui-bundle.ts';
import { Gallery, Row } from '../../support.tsx';

/**
 * The args' defaults: generated placeholders with every icon the spec names, at its crop size. Each story draws from
 * `storyAtlas` instead (T-427): the `ui/atlases` bundle's atlases from the app's `public/assets/`, else these.
 */
const general = placeholderAtlas('general');

const meta = preview.meta({
  args: { manifest: general.manifest, name: 'stopwatch', url: general.url },
  argTypes: {
    manifest: { control: false },
    name: { control: 'select', options: [...atlasMemberNames('general')] },
    url: { control: false }
  },
  component: AtlasIcon,
  /** Draws one icon from the story's general atlas. */
  render: (args) => (
    <AtlasIcon
      {...args}
      manifest={storyAtlas('general').manifest}
      url={storyAtlas('general').url}
    />
  ),
  title: 'Blocks/AtlasIcon'
});

/** One icon of the general atlas, decorative (hidden from screen readers). */
export const Default = meta.story({});

/** An icon that carries meaning on its own takes a localized name and the `img` role. */
export const Labelled = meta.story({ args: { label: 'Round time' } });

/** A name the manifest lacks renders an empty box marked `data-missing`, taking no space. */
export const Missing = meta.story({
  args: { name: 'no-such-icon' },
  /** Draws the missing icon in a labelled row, so the row shows it takes no space. */
  render: (args) => (
    <Row label={`${args.name} (missing)`}>
      <AtlasIcon
        {...args}
        manifest={storyAtlas('general').manifest}
        url={storyAtlas('general').url}
      />
    </Row>
  )
});

/** Every icon of the general atlas. */
export const GeneralAtlas = meta.story({
  /** Draws one row per icon of the general atlas. */
  render: () => (
    <Gallery>
      <For each={atlasMemberNames('general')}>
        {(name) => (
          <Row label={name}>
            <AtlasIcon
              manifest={storyAtlas('general').manifest}
              name={name}
              url={storyAtlas('general').url}
            />
          </Row>
        )}
      </For>
    </Gallery>
  )
});

/** Every weapon picture, idle, mounted and crosshair, as the inventory and the reticle use them. */
export const WeaponsAtlas = meta.story({
  /** Draws every weapon picture in a wrapping row. */
  render: () => (
    <div class="flex max-w-400 flex-wrap gap-2">
      <For each={atlasMemberNames('weapons')}>
        {(name) => (
          <AtlasIcon
            manifest={storyAtlas('weapons').manifest}
            name={name}
            url={storyAtlas('weapons').url}
          />
        )}
      </For>
    </div>
  )
});
