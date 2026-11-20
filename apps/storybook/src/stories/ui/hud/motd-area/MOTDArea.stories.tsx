// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#motdarea
import { MOTDArea } from '@botzin/ui/hud/motd-area';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { lines: [] },
  argTypes: { lines: { control: 'object' } },
  component: MOTDArea,
  /** Draws the area. */
  render: (args) => <MOTDArea {...args} />,
  title: 'HUD/MOTDArea'
});

/** No broadcast (offline): the original's frame at match start (parity `motd-frame`). */
export const Empty = meta.story({ args: { lines: [] } });

/** One broadcast line, the text `work/t-417/frames/hud-dressed.png` shows (parity `motd-dressed`). */
export const Broadcast = meta.story({
  args: { lines: ['Welcome to Botzin - good luck'] }
});

/** More lines than fit: the newest two show. */
export const Overflow = meta.story({
  args: { lines: ['First line', 'Second line', 'Third line'] }
});

/** No broadcast, on the PT-BR bar (parity `motd-frame-pt-br`). */
export const EmptyPtBr = meta.story({
  args: { lines: [] },
  globals: { locale: 'pt-BR' }
});
