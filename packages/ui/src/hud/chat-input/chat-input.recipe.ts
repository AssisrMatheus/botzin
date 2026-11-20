// spec: docs/specs/ui/hud.md#chatinput
// ChatInput: the bottom bar's top strip (`bottom.png` 0..799 x 0..17, T-409): the CHAT header on the left and the
// recessed trough, where the message line (`MessageHud`, `script:base/client/ui/chatHud.gui:1-50`) opens. Paint comes
// from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const chatInputRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const chatInputParts = {
  divider: 'absolute bg-game-chat-input-rule',
  /**
   * The edit field: the profile's text colour and caret, no field paint of its own (`ChatHudEditProfile`). Its text
   * starts 3 units in, as stock `GuiTextEditCtrl` draws it (`drawRect.point.x + 3`; the original's "hello" ink at 149,
   * `work/t-417/frames/chat-input-open.png`, T-415 fix).
   */
  field:
    'typo-body min-w-0 flex-1 appearance-none border-0 bg-transparent py-0 pr-0 pl-3 text-game-chat-input-fg caret-(--game-chat-input-caret) outline-none',
  header:
    'absolute bg-(image:--game-chat-input-label-bg) [box-shadow:var(--game-chat-input-header-bevel)]',
  label: 'absolute whitespace-nowrap text-game-chat-input-label-fg',
  /**
   * The open line: the prompt 14 units into `MessageHud_Frame` (103,529, `chatHud.gui:12-25`), the field 6 units after
   * it (`MessageHud::open`'s `%offset`, `messageHud.cs:11`, `:36-39`).
   */
  line: 'absolute flex items-center gap-6 text-game-chat-input-fg',
  rule: 'absolute bg-game-chat-input-rule',
  trough: 'absolute bg-(--game-chat-input-bg) shadow-(--game-chat-input-shadow)'
} as const;

/** `GuiTextEditCtrl(MessageHud_Edit)` `maxLength = "120"` (`script:base/client/ui/chatHud.gui:46-48`). */
export const CHAT_INPUT_MAX_LENGTH = 120;
