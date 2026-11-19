import { expect, test } from 'bun:test';

const audioModule = new URL('../audio.ts', import.meta.url).href;

// spec: docs/specs/game/engine/audio.md#today
// T-387
test('an unreadable mission emits a warning with the error', async () => {
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      '-e',
      `
      import { createMatchAudio } from '${audioModule}';
      createMatchAudio({
        audio: { context: () => undefined, onContext: () => () => {}, dispose: () => {} },
        content: { environments: { broken: { objects: [{ class: 'AudioEmitter', fields: {} }], datablocks: [] } } },
        map: 'broken'
      });
    `
    ],
    env: { ...process.env, BOTZIN_LOG: 'warn' },
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const stderr = await new Response(child.stderr).text();
  expect(await child.exited).toBe(0);
  expect(stderr).toContain('mission sounds unreadable');
  expect(stderr).toContain('unreadable field');
});
