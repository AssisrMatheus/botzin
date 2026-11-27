// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/gamepad.md#focus-ring-and-press-feedback
import { Button } from '@botzin/ui/button';
import { PadFocusRing } from '@botzin/ui/pad';

import preview from '#storybook/preview';

/** A menu button the ring sits on, as the pad navigation places it (CSS pixels in the story frame). */
const TARGET = { height: 22, left: 24, top: 24, width: 104 } as const;

/**
 * Moves the ring onto the target, as the pad navigation does on a focus change.
 * @param element the ring
 */
const place = (element: HTMLElement) => {
  element.style.translate = `${String(TARGET.left)}px ${String(TARGET.top)}px`;
  element.style.width = `${String(TARGET.width)}px`;
  element.style.height = `${String(TARGET.height)}px`;
};

const meta = preview.meta({
  args: { pressed: false, shown: true, zoom: 1 },
  argTypes: {
    pressed: { control: 'boolean' },
    shown: { control: 'boolean' },
    zoom: { control: { max: 2, min: 0.5, step: 0.25, type: 'range' } }
  },
  component: PadFocusRing,
  /** A silver menu button with the ring inside its box; the transformed frame makes the fixed ring local to it. */
  render: (args) => (
    <div
      style={{
        height: '72px',
        position: 'relative',
        transform: 'translateZ(0)',
        width: '160px'
      }}
    >
      <Button
        size="md"
        style={{
          height: `${String(TARGET.height)}px`,
          left: `${String(TARGET.left)}px`,
          position: 'absolute',
          top: `${String(TARGET.top)}px`,
          width: `${String(TARGET.width)}px`
        }}
      >
        AVATAR
      </Button>
      <PadFocusRing {...args} ref={place} />
    </div>
  ),
  title: 'Pad/PadFocusRing'
});

/** The ring on a focused menu button: the Classic hover blue band with a light inner edge, inside the button's box. */
export const Focused = meta.story({});

/** A pad button held on the control: the ring shrinks with it (the press feedback). */
export const Pressed = meta.story({ args: { pressed: true } });
