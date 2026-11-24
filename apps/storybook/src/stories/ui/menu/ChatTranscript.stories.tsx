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
