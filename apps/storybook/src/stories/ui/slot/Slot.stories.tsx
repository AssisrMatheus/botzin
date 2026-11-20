// spec: docs/specs/ui/storybook.md#story-files
import { AtlasIcon } from '@botzin/ui/icon';
import { Slot } from '@botzin/ui/slot';

import preview from '#storybook/preview';

import { storyAtlas } from '../../../preview/ui-bundle.ts';

const meta = preview.meta({
  args: { class: 'h-27 w-33', mounted: false },
  argTypes: { mounted: { control: 'boolean' } },
  component: Slot,
  /** Draws the slot holding a weapon picture in its state: the bundle's (T-427), else the placeholder. */
  render: (args) => (
    <Slot {...args}>
      <AtlasIcon
        manifest={storyAtlas('weapons').manifest}
        name={args.mounted ? 'singlecannon-mounted' : 'singlecannon-idle'}
        url={storyAtlas('weapons').url}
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
