import { expect, test } from 'bun:test';

import { createStageList, STAGE_SLOTS } from './pipeline-stages.ts';

/** A stage that appends its id to the string it receives. */
const mark = (
  id: string,
  slot: (typeof STAGE_SLOTS)[number],
  enabled = true
) => ({
  /** Appends the stage id to what the earlier stages built. */
  build: (previous: string) => `${previous}>${id}`,
  enabled,
  id,
  slot
});

// spec: docs/modern-rendering/frame.md#how-features-plug-in
test('the slots run scene, volumetrics, godrays, resolve, bloom, output, display', () => {
  expect([...STAGE_SLOTS]).toEqual([
    'scene',
    'volumetrics',
    'godrays',
    'resolve',
    'bloom',
    'output',
    'display'
  ]);
});

test('stages run by slot and then by insertion, whatever the order they were added in', () => {
  const stages = createStageList<string, null>();

  for (const stage of [
    mark('fxaa', 'display'),
    mark('output', 'output'),
    mark('bloom-b', 'bloom'),
    mark('scene', 'scene'),
    mark('bloom-a', 'bloom'),
    mark('taau', 'resolve')
  ]) {
    expect(stages.add(stage)).toBeUndefined();
  }

  expect(stages.compose('', null)).toBe(
    '>scene>taau>bloom-b>bloom-a>output>fxaa'
  );
  expect(stages.list().map(({ id }) => id)).toEqual([
    'scene',
    'taau',
    'bloom-b',
    'bloom-a',
    'output',
    'fxaa'
  ]);
});

test('a disabled stage is left out of the composition, and toggling puts it back', () => {
  const stages = createStageList<string, null>();

  stages.add(mark('scene', 'scene'));
  stages.add(mark('godrays', 'godrays', false));
  stages.add(mark('output', 'output'));

  expect(stages.compose('', null)).toBe('>scene>output');
  expect(stages.setEnabled('godrays', true)).toBeUndefined();
  expect(stages.compose('', null)).toBe('>scene>godrays>output');
  expect(stages.setEnabled('godrays', false)).toBeUndefined();
  expect(stages.compose('', null)).toBe('>scene>output');
});

test('required stages stay on, unknown and duplicate ids are errors', () => {
  const stages = createStageList<string, null>();

  stages.add({ ...mark('output', 'output'), required: true });

  expect(stages.setEnabled('output', false)).toBeInstanceOf(Error);
  expect(stages.setEnabled('missing', true)).toBeInstanceOf(Error);
  expect(stages.add(mark('output', 'output'))).toBeInstanceOf(Error);
  expect(stages.list()).toEqual([
    { enabled: true, id: 'output', required: true, slot: 'output' }
  ]);
});

// spec: docs/modern-rendering/lens-effects.md#reasoning
test('inside a slot, stages run by order and then by insertion (T-457)', () => {
  const stages = createStageList<string, null>();

  for (const stage of [
    mark('scene', 'scene'),
    { ...mark('motion-blur', 'resolve'), order: 2 },
    { ...mark('dof', 'resolve'), order: 1 },
    mark('taau', 'resolve'),
    { ...mark('lens', 'display'), order: 10 },
    mark('fxaa', 'display'),
    mark('grade', 'display'),
    mark('output', 'output')
  ]) {
    expect(stages.add(stage)).toBeUndefined();
  }

  expect(stages.compose('', null)).toBe(
    '>scene>taau>dof>motion-blur>output>fxaa>grade>lens'
  );
});
