// spec: docs/specs/ui/storybook.md#placeholder-atlases
import { atlasMemberNames } from '@botzin/design-system/atlases';
import { AtlasIcon } from '@botzin/ui/icon';
import { For } from 'solid-js';

import preview from '#storybook/preview';

import { placeholderAtlas } from '../../../fixtures/placeholder-atlas.ts';
import { Gallery, Row } from '../../support.tsx';

/**
 * Generated placeholders with every icon the spec names, at its crop size. The original's art never enters a story
 * or a committed snapshot; the real atlases come from the asset pipeline (T-416).
 */
const general = placeholderAtlas('general');
const weapons = placeholderAtlas('weapons');

const meta = preview.meta({
  args: { manifest: general.manifest, name: 'stopwatch', url: general.url },
  argTypes: {
    manifest: { control: false },
    name: { control: 'select', options: [...atlasMemberNames('general')] },
    url: { control: false }
  },
  component: AtlasIcon,
  /** Draws one icon. */
  render: (args) => <AtlasIcon {...args} />,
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
      <AtlasIcon {...args} />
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
              manifest={general.manifest}
              name={name}
              url={general.url}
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
            manifest={weapons.manifest}
            name={name}
            url={weapons.url}
          />
        )}
      </For>
    </div>
  )
});
