import { ChatTranscript, type ChatTranscriptProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';
const meta = preview.meta({
  args: {
    introduction: 'Welcome',
    lines: [{ id: 1, nickname: 'Guest', text: 'Hello!' }]
  },
  component: ChatTranscript,
  /** Shows the component with localized sample data. */
  render: (args: ChatTranscriptProps) => <ChatTranscript {...args} />,
  title: 'Blocks/ChatTranscript'
});
/** The default screen state. */
export const Default = meta.story({});
/** A room or global transcript with inline Markdown turned on. */
export const Formatted = meta.story({
  args: {
    introduction: undefined,
    lines: [
      {
        id: 1,
        nickname: '**Host**',
        text: '**gg** see [replays](https://botzin.net)'
      },
      { id: 2, nickname: 'Guest', text: '[color=#33cc66]ready[/color] `/kick`' }
    ],
    markup: true
  }
});
