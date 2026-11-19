// spec: docs/specs/ui/storybook.md#story-files
import { AtlasIcon } from '@botzin/ui/icon';
import { Slot } from '@botzin/ui/slot';

import preview from '#storybook/preview';

import { placeholderAtlas } from '../../../fixtures/placeholder-atlas.ts';

/** The weapon pictures come from the placeholder atlas, never the original's art. */
const weapons = placeholderAtlas('weapons');

const meta = preview.meta({
  args: { class: 'h-27 w-33', mounted: false },
  argTypes: { mounted: { control: 'boolean' } },
  component: Slot,
  /** Draws the slot holding a placeholder weapon picture in its state. */
  render: (args) => (
    <Slot {...args}>
      <AtlasIcon
        manifest={weapons.manifest}
        name={args.mounted ? 'singlecannon-mounted' : 'singlecannon-idle'}
        url={weapons.url}
      />
    </Slot>
  ),
  title: 'Blocks/Slot'
});

/** A tray field holding a weapon that is not mounted: black. */
export const Idle = meta.story({});

/** The mounted weapon's field: the lime display face with its rings, set by `data-mounted`. */
export const Mounted = meta.story({ args: { mounted: true } });

/** An empty field. */
export const Empty = meta.story({
  /** Draws the slot with nothing in it. */
  render: (args) => <Slot {...args} />
});
