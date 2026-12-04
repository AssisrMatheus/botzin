// T-554: the Positional audio setting, its lever override and the followers they notify.
// spec: docs/specs/game/engine/audio.md#positional-audio-setting
import { afterEach, describe, expect, test } from 'bun:test';

import {
  audioLevers,
  onPositionalAudioChange,
  positionalAudioOn,
  positionalModeCell,
  resetPositionalAudio,
  setPositionalAudioSetting
} from './audio-params.ts';

afterEach(resetPositionalAudio);

describe('positional audio setting', () => {
  test('the lever defaults to following the setting, which starts off', () => {
    expect(audioLevers.defaults.positional).toBe('setting');
    expect(positionalAudioOn()).toBe(false);
  });

  test('follows the setting and tells a follower only about changes, until it stops', () => {
    const seen: boolean[] = [];
    const stop = onPositionalAudioChange((on) => seen.push(on));

    setPositionalAudioSetting(true);
    setPositionalAudioSetting(true);
    setPositionalAudioSetting(false);
    stop();
    setPositionalAudioSetting(true);
    expect(seen).toEqual([true, false]);
  });

  test('a written lever mode wins over the setting until reset', () => {
    const seen: boolean[] = [];
    const stop = onPositionalAudioChange((on) => seen.push(on));

    setPositionalAudioSetting(false);
    positionalModeCell.write('on');
    expect(positionalAudioOn()).toBe(true);
    setPositionalAudioSetting(false);
    expect(positionalAudioOn()).toBe(true);
    positionalModeCell.write('off');
    expect(positionalAudioOn()).toBe(false);
    setPositionalAudioSetting(true);
    expect(positionalAudioOn()).toBe(false);
    positionalModeCell.write('setting');
    expect(positionalAudioOn()).toBe(true);
    expect(positionalModeCell.read()).toBe('setting');
    stop();
    expect(seen).toEqual([true, false, true]);
  });
});
