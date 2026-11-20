// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#powerbar
import { PowerBar } from '@botzin/ui/hud/power-bar';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { power: 0 },
  argTypes: { power: { control: 'object' } },
  component: PowerBar,
  /** Draws the meter. */
  render: (args) => <PowerBar {...args} />,
  title: 'HUD/PowerBar'
});

/** At rest, empty (parity `power-bar-frame`). */
export const Empty = meta.story({ args: { power: 0 } });

/** At rest at 0.53, the fill `work/t-417/frames/power-charging-0.5.png` shows (parity `power-bar-charging`). */
export const Half = meta.story({ args: { power: 0.53 } });

/** Full, as `work/t-417/frames/power-full-1.0.png` (parity `power-bar-full`). */
export const Full = meta.story({ args: { power: 1 } });

/**
 * Charging: from the first tick's 0.0107 to 1 over the time SingleCannon's rate takes (`statePowerRate` 0.3333,
 * 0.0107 per 32 ms tick: 2968 ms), linear. Tagged out of snapshots: it moves.
 */
export const Charging = meta.story({
  args: { power: { duration: 2968, from: 0.0107, to: 1 } },
  tags: ['no-snapshot']
});

/** Power 0 on the PT-BR bar (parity `power-bar-frame-pt-br`). */
export const EmptyPtBr = meta.story({
  args: { power: 0 },
  globals: { locale: 'pt-BR' }
});
