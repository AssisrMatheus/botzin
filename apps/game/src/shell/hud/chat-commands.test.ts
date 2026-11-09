import { expect, test } from 'bun:test';

import { parseChatCommand } from './chat-commands.ts';
import { createChatStore } from './chat-store.ts';

test('/1 to /10 are gesture commands, trimmed like MessageHud_Edit::eval', () => {
  for (let n = 1; n <= 10; n += 1) {
    expect(parseChatCommand(`/${String(n)}`)).toEqual({
      gesture: n,
      kind: 'gesture'
    });
  }

  expect(parseChatCommand('  /3  ')).toEqual({ gesture: 3, kind: 'gesture' });
});

test('other lines are chat text, an unknown /x included (messageHud.cs:104-110 sends all text)', () => {
  for (const line of [
    '/0',
    '/11',
    '/01',
    '/x',
    '/1 hi',
    'hi /1',
    '/',
    '/ 1',
    '1'
  ]) {
    expect(parseChatCommand(line)).toBeNull();
  }
});

test('a /N line plays the gesture and is neither sent nor logged', () => {
  const store = createChatStore();
  const gestures: number[] = [];
  const sent: string[] = [];

  store.onGesture((n) => gestures.push(n));
  store.onSend((message) => sent.push(message.text));
  store.open(false);
  store.send('/7', 'Ana');

  expect(gestures).toEqual([7]);
  expect(sent).toEqual([]);
  expect(store.getState().lines).toHaveLength(0);
  expect(store.getState().open).toBeNull();
});

test('an unknown /x line is sent as chat text', () => {
  const store = createChatStore();
  const gestures: number[] = [];
  const sent: string[] = [];

  store.onGesture((n) => gestures.push(n));
  store.onSend((message) => sent.push(message.text));
  store.send('/x', 'Ana');

  expect(gestures).toEqual([]);
  expect(sent).toEqual(['/x']);
  expect(store.getState().lines).toHaveLength(1);
});
