// T-176: the chat's rules, from `script:base/client/chatHud.cs`, `messageHud.cs`, `ui/chatHud.gui` and `server/message.cs`.
import { expect, test } from 'bun:test';

import {
  CHAT_COLOURS,
  CHAT_MAX_LENGTH,
  chatMessage,
  editRect,
  joinMessage,
  LOG_SIZE,
  outgoing,
  pushLine,
  readLine,
  rowTops,
  startedMessage,
  welcomeMessage,
  wrapLine
} from './chat-rules.ts';
import { createChatStore } from './chat-store.ts';

test('server messages carry their colour: \\c2 is fontColors[2], the beige of the original frame', () => {
  // `work/t-175/a800-turn.png`: "Welcome Player." and "Player Started The Game!" are 219 200 128.
  expect(readLine(welcomeMessage('Player'))).toEqual({
    colour: 2,
    text: 'Welcome Player.'
  });
  expect(readLine(startedMessage('Player'))).toEqual({
    colour: 2,
    text: 'Player Started The Game!'
  });
  expect(CHAT_COLOURS[2]).toEqual([219, 200, 128]);
  expect(readLine(joinMessage('Bot'))).toEqual({
    colour: 1,
    text: 'Bot has joined the room'
  });
});

test('chat messages: all-chat is \\x05 (yellow, entry 4), team chat \\x04 (green, entry 3), "name: text"', () => {
  expect(readLine(chatMessage('Ana', 'hi', false))).toEqual({
    colour: 4,
    text: 'Ana: hi'
  });
  expect(readLine(chatMessage('Ana', 'hi', true))).toEqual({
    colour: 3,
    text: 'Ana: hi'
  });
  expect(CHAT_COLOURS[4]).toEqual([255, 245, 19]);
  expect(CHAT_COLOURS[3]).toEqual([77, 253, 95]);
  // A message with no colour code uses `fontColor`.
  expect(readLine('plain')).toEqual({ colour: 0, text: 'plain' });
});

test('the line sends the trimmed text, never an empty one, at most 120 characters', () => {
  expect(outgoing('  hello  ')).toBe('hello');
  expect(outgoing('   ')).toBeNull();
  expect(outgoing('x'.repeat(200))?.length).toBe(CHAT_MAX_LENGTH);
});

test('the log keeps 40 messages: the oldest goes when a new one arrives (ChatHud::addLine)', () => {
  let log = pushLine([], 'first');

  for (let index = 0; index < LOG_SIZE + 5; index += 1) {
    log = pushLine(log, `m${String(index)}`);
  }

  expect(log.length).toBe(LOG_SIZE);
  expect(log.at(-1)?.text).toBe(`m${String(LOG_SIZE + 4)}`);
  expect(log[0]?.text).toBe('m5');
});

test('the message line: the edit control starts after the label and keeps 6 px at the right (MessageHud::open)', () => {
  const edit = editRect(26);

  expect(edit.left).toBe(26 + 14 + 6);
  expect(edit.width).toBe(694 - (26 + 14) - 12);
  expect(edit.top).toBe(1);
});

test('wrapping breaks after the last space that fits and cuts a word wider than the line', () => {
  /** A font of 10 px per character. */
  const width = (text: string) => text.length * 10;

  expect(wrapLine('aa bb cc', 50, width)).toEqual(['aa ', 'bb cc']);
  expect(wrapLine('abcdefgh', 30, width)).toEqual(['abc', 'def', 'gh']);
  expect(wrapLine('', 50, width)).toEqual(['']);
});

test('rows start at the list origin and scroll to the bottom once taller than the 80 px window', () => {
  // The original frame: first row at y 1, second at 17 (cap tops 449 and 465 in the 445-based window, 16 apart).
  expect(rowTops(2, 16)).toEqual([1, 17]);
  // Six rows of 16 are 97 px with the 1 px origin: 17 px scroll, the first row is above the window.
  expect(rowTops(6, 16)).toEqual([-16, 0, 16, 32, 48, 64]);
});

test('the store: a match seeds welcome, joins and started once; sending closes the line and echoes to the log', () => {
  const store = createChatStore();
  const sent: unknown[] = [];

  store.onSend((message) => sent.push(message));
  store.seed('Ana', ['Bo']);
  store.seed('Ana', ['Bo']);
  expect(store.getState().lines.map(({ text }) => text)).toEqual([
    'Welcome Ana.',
    'Bo has joined the room',
    'Ana Started The Game!'
  ]);

  store.open(true);
  expect(store.getState().open).toEqual({ team: true });
  store.send('  go  ', 'Ana');
  expect(store.getState().open).toBeNull();
  expect(sent).toEqual([{ team: true, text: 'go' }]);
  expect(store.getState().lines.at(-1)).toEqual({
    colour: 3,
    text: 'Ana: go'
  });

  store.open(false);
  store.send('   ', 'Ana');
  expect(sent.length).toBe(1);
  expect(store.getState().open).toBeNull();

  store.clear();
  expect(store.getState().lines).toEqual([]);
});
