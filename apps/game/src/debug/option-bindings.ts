// spec: docs/specs/ui/classic-menu.md#options-access
import type { LeverCommands, LeverInfo } from '@botzin/levers/registry';

import { isLevel } from '@botzin/graphics-presets/settings';
import { checkValue, type Lever, type LeverValue } from '@botzin/levers/schema';

import { setDebugTextureQuality } from '../engine/player-graphics.ts';

let commands: LeverCommands | undefined;
let catalog: readonly Lever[] = [];
const selected = new Map<string, LeverValue>();

/** Applies only queued values for which this scene has registered writable bindings. */
export async function attachDebugOptions(next: LeverCommands) {
  commands = next;
  const edits = next
    .list()
    .filter((row) => row.kind !== 'readout' && selected.has(row.path));
  if (edits.length)
    await next.setMany(
      Object.fromEntries(edits.map((row) => [row.path, selected.get(row.path)]))
    );
}

/** Scene bindings take precedence; validation scenes can register groups of their own. */
export function debugOptionRows(): readonly Pick<
  LeverInfo,
  'kind' | 'max' | 'min' | 'options' | 'path' | 'step' | 'value'
>[] {
  if (commands) return commands.list();
  return catalog.map((lever) => ({
    kind: lever.kind,
    max: lever.kind === 'number' ? lever.max : undefined,
    min: lever.kind === 'number' ? lever.min : undefined,
    options: lever.kind === 'select' ? lever.options : undefined,
    path: lever.path,
    step: lever.kind === 'number' ? lever.step : undefined,
    value: selected.get(lever.path) ?? lever.default
  }));
}

/** A scene being replaced cannot discard its successor's bindings. */
export function detachDebugOptions(previous: LeverCommands) {
  if (commands === previous) commands = undefined;
}

/** Loads the match's schema only for an explicit debug Options session. */
export async function loadOptionCatalog() {
  const { optionCatalog } = await import('./option-catalog.ts');
  catalog = optionCatalog
    .filter((group) => group.scope === 'presentation')
    .flatMap((group) => group.levers);
}

/** In a match, all writes go through the active registry and its scope checks. */
export async function setDebugOption(id: string, value: LeverValue) {
  if (commands) {
    if ('error' in (await commands.set(id, value))) return false;
  } else {
    const lever = catalog.find((entry) => entry.path === id);
    if (!lever || !('ok' in checkValue(lever, value))) return false;
  }
  selected.set(id, value);
  if (id === 'graphics.textureQuality' && isLevel(value))
    setDebugTextureQuality(value);
  return true;
}
