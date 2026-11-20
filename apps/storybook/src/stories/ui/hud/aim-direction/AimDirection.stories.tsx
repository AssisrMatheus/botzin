// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#aimdirection
import { AimDirection } from '@botzin/ui/hud/aim-direction';

import preview from '#storybook/preview';

import { WithPlaceholderAtlases } from '../../../support.tsx';

const meta = preview.meta({
  args: { angle: 0, direction: 180, shown: true },
  argTypes: {
    angle: { control: { max: 90, min: -90, step: 0.1, type: 'range' } },
    direction: { control: { max: 359.9, min: 0, step: 0.1, type: 'range' } }
  },
  component: AimDirection,
  /** Draws the readout with the placeholder icons. */
  render: (args) => (
    <WithPlaceholderAtlases>
      <AimDirection {...args} />
    </WithPlaceholderAtlases>
  ),
  title: 'HUD/AimDirection'
});

/** Angle 0.0, direction 180.0: the original's frame at match start (parity `aim-frame`). */
export const MatchStart = meta.story({ args: { angle: 0, direction: 180 } });

/** A turn's aim. */
export const Aiming = meta.story({ args: { angle: 12.5, direction: 53.9 } });

/** The bot is not controlled (from the shot to the next turn): both boxes blank (parity `aim-bitmap`). */
export const Blank = meta.story({ args: { shown: false } });
