// spec: docs/specs/ui/testing.md#server-rendering
import { ChatMarkup, type ChatMarkupProps } from './ChatMarkup.tsx';

/** A sent line with every supported piece, nested, beside literal and unsafe input. */
export const sample = {
  text: '**Ready** *now*, ~~old~~ `aim *45*` [color=#ff8800]hot **orange**[/color] [map](https://botzin.net/maps?id=1) https://example.com. [bad](javascript:alert(1)) <b>raw</b> **open'
} as const satisfies ChatMarkupProps;

export default {
  /** A formatted line on both client and server. */
  initial: () => <ChatMarkup {...sample} />,
  /** Plain text with no markup is unchanged. */
  plain: () => <ChatMarkup text="Hello! 2 * 3 = 6" />
};
