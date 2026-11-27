// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/touch.md#the-rotate-hint
import { RotateHint } from '@botzin/ui/touch';

import preview from '#storybook/preview';

/** A phone-sized stage the hint covers. */
const STAGE = {
  height: '520px',
  position: 'relative',
  width: '240px'
} as const;

const meta = preview.meta({
  args: {},
  component: RotateHint,
  /** Draws the hint over a portrait stage. */
  render: (args) => (
    <div style={STAGE}>
      <RotateHint {...args} />
    </div>
  ),
  title: 'Touch/RotateHint'
});

/** A touch-only phone held upright: the hint covers the stage; the match keeps running under it. */
export const Portrait = meta.story({});
