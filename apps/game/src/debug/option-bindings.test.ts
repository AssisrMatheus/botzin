// spec: docs/specs/ui/classic-menu.md#options-access
import { createRegistry } from '@botzin/levers/registry';
import { expect, test } from 'bun:test';

import { cell } from '../engine/lever-cell.ts';
import {
  attachDebugOptions,
  debugOptionRows,
  detachDebugOptions,
  loadOptionCatalog,
  setDebugOption
} from './option-bindings.ts';
import { createTestState, testLevers } from './test-levers.ts';

test('pre-match debug choices reach registered bindings and cannot create a binding in the match', async () => {
  await loadOptionCatalog();
  const paths = debugOptionRows().map((row) => row.path);
  expect(paths).toContain('frame.view');
  expect(new Set(paths).size).toBe(paths.length);
  expect(await setDebugOption('test.gain', 999)).toBe(false);
  expect(await setDebugOption('test.gain', 2)).toBe(true);
  const registry = createRegistry();
  const state = createTestState();
  registry.bind(testLevers, {
    gain: cell(state, 'gain'),
    mode: cell(state, 'mode'),
    muted: cell(state, 'muted'),
    tint: cell(state, 'tint')
  });
  try {
    await attachDebugOptions(registry.commands);
    expect(state.gain).toBe(2);
    expect(await setDebugOption('frame.view', 'depth')).toBe(false);
    expect(await setDebugOption('test.gain', 3)).toBe(true);
    expect(state.gain).toBe(3);
  } finally {
    detachDebugOptions(registry.commands);
    registry.dispose();
  }
});
