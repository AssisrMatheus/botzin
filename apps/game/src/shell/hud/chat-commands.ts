// Chat commands (T-181). The original has none: `MessageHud_Edit::eval` sends every non-empty trimmed line as
// `messageSent` text (`script:base/client/messageHud.cs:104-110`) and `serverCmdMessageSent` only clamps its length and
// broadcasts it (`script:base/server/message.cs:60-65`); no script under `work/scripts/decompiled/base` tests a leading
// `/`. The one command here is a deliberate deviation (owner decision 2026-11-09): `/1` to `/10` plays gesture N, in place
// of the original's `ctrl 1..0` binds (`default.bind.cs:609-618`), which the browser reserves for tab switching. Any other
// line, `/x` included, is sent as text, as the original does.

/** The command a chat line holds. */
export type ChatCommand = {
  readonly gesture: number;
  readonly kind: 'gesture';
};

/** `/1` to `/10`, no leading zero and no other text. */
const GESTURE = /^\/(10|[1-9])$/u;

/** The command of a typed line (trimmed like `MessageHud_Edit::eval`), or null when the line is chat text. */
export const parseChatCommand = (typed: string): ChatCommand | null => {
  const match = GESTURE.exec(typed.trim());

  return match?.[1] === undefined
    ? null
    : { gesture: Number(match[1]), kind: 'gesture' };
};
