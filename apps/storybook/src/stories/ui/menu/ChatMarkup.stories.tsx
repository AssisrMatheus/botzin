import { ChatMarkup, type ChatMarkupProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';
const meta = preview.meta({
  args: {
    text: '**Ready** *now*, ~~old~~ `aim *45*` [color=#ff8800]hot **orange**[/color] [map](https://botzin.net/maps?id=1) https://example.com. [bad](javascript:alert(1)) <b>raw</b> **open'
  },
  component: ChatMarkup,
  /** Shows one sent line inside the transcript's paragraph. */
  render: (args: ChatMarkupProps) => (
    <p class="font-game-body text-[12px] text-game-fg-default">
      <ChatMarkup {...args} />
    </p>
  ),
  title: 'Blocks/ChatMarkup'
});
/** Every supported piece, nested, beside literal and unsafe input. */
export const Default = meta.story({});
/** A line with no markup is shown exactly as typed. */
export const Plain = meta.story({ args: { text: 'Hello! 2 * 3 = 6' } });
