// spec: docs/specs/ui/classic-menu.md#chat-markup
// The inline pieces of a sent chat line. A sender's colour arrives as `--chat-color` on the piece (a variable value,
// ui.md "Look"), validated to #RGB or #RRGGBB by the parser.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The look of each formatted piece; strong, emphasis and strike keep the browser's own elements. */
export const chatMarkupPart = cva({
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    part: {
      code: 'chat-code rounded-[2px] bg-game-bg-backdrop-deep px-2 wrap-anywhere',
      color: 'chat-color text-(--chat-color)',
      link: 'chat-link text-game-fg-accent underline underline-offset-2 wrap-anywhere hover:text-game-fg-interactive-hover focus-visible:outline-1 focus-visible:outline-current'
    }
  }
});
