// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#chatinput
import { ChatInput } from '@botzin/ui/hud/chat-input';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { open: null },
  argTypes: {
    open: { control: 'inline-radio', options: [null, 'all', 'team'] }
  },
  component: ChatInput,
  /** Draws the strip. */
  render: (args) => <ChatInput {...args} />,
  title: 'HUD/ChatInput'
});

/** Closed: the header and the trough (parity `chat-input-frame`). */
export const Closed = meta.story({ args: { open: null } });

/** Open to everyone: the prompt and a focused field (parity `chat-input-open`, with the typed text masked). */
export const OpenAll = meta.story({ args: { open: 'all' } });

/** Open to the team. */
export const OpenTeam = meta.story({ args: { open: 'team' } });

/** Closed, on the PT-BR bar (parity `chat-input-frame-pt-br`). */
export const ClosedPtBr = meta.story({
  args: { open: null },
  globals: { locale: 'pt-BR' }
});
