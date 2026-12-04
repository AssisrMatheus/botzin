// spec: docs/specs/ui/classic-menu.md#menu-audio
import { expect, spyOn, test } from 'bun:test';

import {
  devicePreferences,
  writePreferences
} from '../../engine/device-preferences.ts';
import { mountMenuAudio } from './menu-audio.ts';

test('the original theme resumes after a match and nested button content emits one hover and one activation', () => {
  const voices: HTMLMediaElement[] = [];
  const media = HTMLMediaElement.prototype;
  const play = spyOn(media, 'play').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    voices.push(this);
    return Promise.resolve();
  });
  const pause = spyOn(media, 'pause').mockImplementation(() => undefined);
  const load = spyOn(media, 'load').mockImplementation(() => undefined);
  const stage = document.createElement('div');
  const button = document.createElement('button');
  const caption = document.createElement('span');
  stage.append(button);
  button.append(caption);
  const previous = devicePreferences();
  writePreferences({ master: 50, music: 60, muted: false, sim: 80 });
  const audio = mountMenuAudio(stage, false);
  try {
    expect(voices).toHaveLength(0);
    audio.setMenu(true);
    expect(voices[0]?.src).toEndWith('/sound/bgm/theme.ogg');
    expect(voices[0]?.volume).toBe(0.3);
    expect(voices[0]?.loop).toBe(true);
    expect(voices[0]?.crossOrigin).toBe('anonymous');
    button.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    caption.dispatchEvent(
      new MouseEvent('pointerover', { bubbles: true, relatedTarget: button })
    );
    caption.click();
    button.disabled = true;
    caption.click();
    expect(
      voices
        .slice(1)
        .map((voice) => new URL(voice.src).pathname.split('/').pop())
    ).toEqual(['buttonOver.wav', 'buttonOver.wav']);
    expect(voices[1]?.volume).toBe(0.4);
    expect(voices[1]?.crossOrigin).toBe('anonymous');
    audio.setMenu(false);
    expect(pause).toHaveBeenCalled();
    writePreferences({ music: 20 });
    expect(voices.at(-1)?.src).toEndWith('/sound/testing.ogg');
    expect(voices.at(-1)?.volume).toBe(0.1);
    expect(voices.at(-1)?.crossOrigin).toBe('anonymous');
    writePreferences({ muted: true });
    expect(voices[0]?.volume).toBe(0);
  } finally {
    audio.dispose();
    writePreferences(previous);
    play.mockRestore();
    pause.mockRestore();
    load.mockRestore();
  }
});

// spec: docs/specs/ui/gamepad.md#focus-ring-and-press-feedback
test('a pad focus move plays the hover cue; a keyboard or mouse focus stays silent', () => {
  const voices: string[] = [];
  const media = HTMLMediaElement.prototype;
  const play = spyOn(media, 'play').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    voices.push(new URL(this.src).pathname.split('/').pop() ?? '');
    return Promise.resolve();
  });
  const pause = spyOn(media, 'pause').mockImplementation(() => undefined);
  const load = spyOn(media, 'load').mockImplementation(() => undefined);
  const stage = document.createElement('div');
  const button = document.createElement('button');
  stage.append(button);
  document.body.append(stage);
  const previous = devicePreferences();
  writePreferences({ master: 50, music: 0, muted: false, sim: 80 });
  const audio = mountMenuAudio(stage, false);
  try {
    document.documentElement.setAttribute('data-input-mode', 'pointer');
    button.focus();
    button.blur();
    expect(voices).toEqual([]);
    document.documentElement.setAttribute('data-input-mode', 'gamepad');
    button.focus();
    expect(voices).toEqual(['buttonOver.wav']);
  } finally {
    audio.dispose();
    stage.remove();
    document.documentElement.removeAttribute('data-input-mode');
    writePreferences(previous);
    play.mockRestore();
    pause.mockRestore();
    load.mockRestore();
  }
});
