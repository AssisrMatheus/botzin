// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#chatwindow
import { ChatWindow } from '@botzin/ui/hud/chat-window';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { lines: [] },
  argTypes: { lines: { control: 'object' } },
  component: ChatWindow,
  /** Draws the log. */
  render: (args) => <ChatWindow {...args} />,
  title: 'HUD/ChatWindow'
});

/** The match's first lines, as the original's frame shows them (parity `chat-window-frame`). */
export const MatchStart = meta.story({
  args: {
    lines: [
      { colour: 2, text: 'Welcome Player.' },
      { colour: 2, text: 'Player Started The Game!' }
    ]
  }
});

/** One line per colour code, 1 to 5 as `work/t-417/frames/hud-dressed.png` (parity `chat-window-dressed`). */
export const ColourCodes = meta.story({
  args: {
    lines: [1, 2, 3, 4, 5].map((colour) => ({
      colour,
      text: `Chat colour code ${String(colour)}`
    }))
  }
});

/** Codes 2 to 6, as `work/t-417/frames/chat-input-open.png` (parity `chat-window-open`). */
export const ColourCodesHigh = meta.story({
  args: {
    lines: [2, 3, 4, 5, 6].map((colour) => ({
      colour,
      text: `Chat colour code ${String(colour)}`
    }))
  }
});

/** No message yet. */
export const Empty = meta.story({ args: { lines: [] } });
