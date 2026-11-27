// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { isTextEntry, keyboardInset, watchKeyboard } from './keyboard.ts';

/** A visual viewport double: an event target with the two values the watcher reads. */
const fakeViewport = () => {
  const target = new EventTarget();
  return Object.assign(target, { height: 720, offsetTop: 0 });
};

const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');

/** Installs a fake visual viewport on the window for one test. */
const installViewport = () => {
  const viewport = fakeViewport();
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: viewport
  });
  return viewport;
};

/** Mounts a stage with one text field and one checkbox. */
const mountStage = () => {
  const stage = document.createElement('div');
  const field = document.createElement('input');
  const box = document.createElement('input');
  box.type = 'checkbox';
  stage.append(field, box);
  document.body.append(stage);
  return { box, field, stage };
};

afterEach(() => {
  document.body.replaceChildren();
  if (original) Object.defineProperty(window, 'visualViewport', original);
  else Reflect.deleteProperty(window, 'visualViewport');
});

describe('keyboard inset', () => {
  test('is the part of the layout viewport below the visual one, in whole pixels, never negative', () => {
    expect(keyboardInset(390, 390, 0)).toBe(0);
    expect(keyboardInset(390, 180.4, 0)).toBe(210);
    expect(keyboardInset(390, 180, 30)).toBe(180);
    expect(keyboardInset(390, 400, 0)).toBe(0);
  });

  test('text fields open the keyboard; toggles, ranges and read-only fields do not', () => {
    const text = document.createElement('input');
    const password = document.createElement('input');
    password.type = 'password';
    const range = document.createElement('input');
    range.type = 'range';
    const readOnly = document.createElement('textarea');
    readOnly.readOnly = true;
    expect(isTextEntry(text)).toBe(true);
    expect(isTextEntry(password)).toBe(true);
    expect(isTextEntry(document.createElement('textarea'))).toBe(true);
    expect(isTextEntry(range)).toBe(false);
    expect(isTextEntry(readOnly)).toBe(false);
    expect(isTextEntry(document.createElement('button'))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});

describe('watchKeyboard', () => {
  test('writes --touch-keyboard on a viewport change and centres the focused field once the keyboard is up', () => {
    const viewport = installViewport();
    const { field, stage } = mountStage();
    const scroll = spyOn(field, 'scrollIntoView');
    const stop = watchKeyboard(stage);
    expect(stage.style.getPropertyValue('--touch-keyboard')).toBe('');

    field.focus();
    expect(scroll).not.toHaveBeenCalled();

    viewport.height = 420;
    viewport.dispatchEvent(new Event('resize'));
    expect(stage.style.getPropertyValue('--touch-keyboard')).toBe('300px');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.calls[0]?.[0]).toEqual({
      behavior: 'auto',
      block: 'center'
    });

    viewport.dispatchEvent(new Event('scroll'));
    expect(scroll).toHaveBeenCalledTimes(1);

    stop();
    expect(stage.style.getPropertyValue('--touch-keyboard')).toBe('');
  });

  test('a field focused while the keyboard is up is centred at once; a checkbox never is', () => {
    const viewport = installViewport();
    const { box, field, stage } = mountStage();
    const scrollField = spyOn(field, 'scrollIntoView');
    const scrollBox = spyOn(box, 'scrollIntoView');
    viewport.height = 400;
    const stop = watchKeyboard(stage);
    box.focus();
    expect(scrollBox).not.toHaveBeenCalled();
    field.focus();
    expect(scrollField).toHaveBeenCalledTimes(1);
    stop();
  });

  test('stops listening when disposed', () => {
    const viewport = installViewport();
    const { field, stage } = mountStage();
    const scroll = spyOn(field, 'scrollIntoView');
    watchKeyboard(stage)();
    field.focus();
    viewport.height = 300;
    viewport.dispatchEvent(new Event('resize'));
    expect(scroll).not.toHaveBeenCalled();
    expect(stage.style.getPropertyValue('--touch-keyboard')).toBe('');
  });

  test('a window without a visual viewport adds nothing', () => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: undefined
    });
    const { stage } = mountStage();
    expect(() => {
      watchKeyboard(stage)();
    }).not.toThrow();
  });
});
