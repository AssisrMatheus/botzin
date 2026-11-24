// spec: docs/specs/ui/storybook.md#story-files
import { Button } from '@botzin/ui/button';
import { MenuLayer, type MenuLayerProps } from '@botzin/ui/menu';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    controls: [{ height: 22, id: 'create', left: 574, top: 446, width: 95 }],
    /** Demonstrates how a consumer opts an interactive control into pointer events. */
    renderControl: () => (
      <Button class="pointer-events-auto w-full">Create</Button>
    )
  },
  component: MenuLayer,
  /** Shows how a positioned control sits inside the shared layer. */
  render: (args: MenuLayerProps) => (
    <div class="relative h-600 w-800">
      <MenuLayer {...args} />
    </div>
  ),
  title: 'Blocks/MenuLayer'
});

/** The original server list's Create control in the 800 by 600 frame. */
export const ServerList = meta.story({});
