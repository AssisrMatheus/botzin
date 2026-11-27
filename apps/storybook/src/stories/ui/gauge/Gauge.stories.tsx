// spec: docs/specs/ui/storybook.md#story-files
import { Gauge, GaugeFill, GaugeTrack } from '@botzin/ui/gauge';

import preview from '#storybook/preview';

// NOTE: Meter's props make the meta's args read as empty to the CSF Next types, so each story repeats `value`.
const meta = preview.meta({
  args: {
    'aria-label': 'Team balance',
    class: 'h-17 w-137',
    max: 100,
    min: 0,
    pattern: 'stripes',
    value: 50
  },
  argTypes: {
    pattern: {
      control: 'inline-radio',
      options: ['stripes', 'meter', 'cargo', 'avatar']
    },
    value: { control: { max: 100, min: 0, step: 1, type: 'range' } }
  },
  component: Gauge,
  /** Draws the gauge with its track and fill. */
  render: (args) => (
    <Gauge {...args}>
      <GaugeTrack>
        <GaugeFill />
      </GaugeTrack>
    </Gauge>
  ),
  subcomponents: { GaugeFill, GaugeTrack },
  title: 'Blocks/Gauge'
});

/** The team balance gauge: team-1 stripes over team-2 ones. Drag `value`: the fill slides, its stripes stay put. */
export const Stripes = meta.story({ args: { value: 50 } });

/** The power meter: the striped face with its tick rows and the charge ramp. */
export const Meter = meta.story({
  args: {
    'aria-label': 'Power',
    class: 'h-40 w-326',
    pattern: 'meter',
    value: 70
  }
});

/** One item in a ten-unit hold lights the first two green cells. */
export const Cargo = meta.story({
  args: {
    'aria-label': 'Cargo',
    class: 'h-14 w-158',
    pattern: 'cargo',
    value: 10
  }
});

/** The four avatar attributes share this narrow blue gauge. */
export const Avatar = meta.story({
  args: {
    'aria-label': 'Avatar stat',
    class: 'h-11 w-99',
    pattern: 'avatar',
    value: 50
  }
});

/** Nothing covered. */
export const Empty = meta.story({ args: { value: 0 } });

/** All covered. */
export const Full = meta.story({ args: { value: 100 } });
