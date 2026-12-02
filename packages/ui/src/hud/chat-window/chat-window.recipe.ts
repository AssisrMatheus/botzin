// spec: docs/specs/ui/hud.md#chatwindow
// ChatWindow: the chat log (`MainChatHud`, `script:base/client/ui/chatHud.gui:58-136`) at 19,445 435x80: a scrim and
// the message vector, scrolled to its bottom (`ChatScrollHud.scrollToBottom`, `chatHud.cs:131`), one 16-unit line per
// row (`ChatHudMessageProfile` Arial 16, `lineSpacing 0`). Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const chatWindowRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const chatWindowParts = {
  fill: 'absolute bg-(--game-chat-bg)',
  line: 'm-0 break-words',
  lines: 'mb-auto shrink-0',
  /**
   * The log's window: the first row at the top, and once the rows are taller than the window the newest stays at the
   * bottom and the oldest leave at the top (`chatHud.cs:131` `scrollToBottom`). A reversed column holding one block of
   * rows. Its auto bottom margin takes spare height while short and collapses once the rows overflow.
   */
  list: 'pointer-events-auto absolute flex flex-col-reverse overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none]'
} as const;

/**
 * The colour of a line by its colour code (`ChatHudMessageProfile`, `script:base/client/ui/customProfiles.cs:41-52`):
 * entry 0 is `fontColor`, 1 to 6 are `fontColors[1..6]`.
 */
export const CHAT_LINE_TONES = [
  'text-game-chat-fg',
  'text-game-fg-message-1',
  'text-game-fg-message-2',
  'text-game-fg-message-3',
  'text-game-fg-message-4',
  'text-game-fg-message-5',
  'text-game-fg-message-6'
] as const;
