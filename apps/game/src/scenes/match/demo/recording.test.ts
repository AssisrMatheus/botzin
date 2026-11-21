import { describe, expect, mock, test } from 'bun:test';

import type { Demo, DemoSettings } from './recording.ts';

import { createDemoRecorder, demoName, nextDemoName } from './recording.ts';

const settings = {
  localClient: null,
  map: 'world_1',
  setup: {
    botsPerPlayer: 1,
    difficulty: 'novice',
    items: ['SingleCannon'],
    scenario: null,
    seed: [2, 3]
  },
  versions: { assets: 'dev', client: 'dev', sim: 'dev' }
} as const satisfies DemoSettings;

// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
describe('browser recordings', () => {
  test('allocates the first unused name in demo000 through demo999', () => {
    expect(nextDemoName(['demo000', 'demo002'])).toBe('demo001');
    expect(
      nextDemoName(Array.from({ length: 1000 }, (_, slot) => demoName(slot)))
    ).toBeUndefined();
  });

  test('F3 replaces the active capture and F4 saves each frame exactly once', () => {
    const saved = mock((demo: Demo) => demo);
    const recorder = createDemoRecorder(saved);
    const memory = new Uint8Array(64);

    recorder.start(settings);
    recorder.capture(memory.buffer, 32, 32, 64); // no HUD tail
    memory[38] = 1;
    recorder.capture(memory.buffer, 32, 32, 96);
    memory[40] = 4;
    recorder.capture(memory.buffer, 32, 32, 128);
    memory[40] = 9;
    recorder.start(settings);
    recorder.capture(memory.buffer, 32, 32, 160);
    recorder.stop();
    recorder.stop();

    expect(saved).toHaveBeenCalledTimes(2);
    const first = saved.mock.calls[0]?.[0];
    const second = saved.mock.calls[1]?.[0];
    expect(first?.frames.map(({ ms }) => ms)).toEqual([0, 32]);
    expect(second?.frames.map(({ ms }) => ms)).toEqual([0]);
    const firstFrame = first?.frames[1];
    expect(
      firstFrame === undefined ? null : new Uint8Array(firstFrame.bytes)[8]
    ).toBe(4);
  });
});
