// spec: docs/specs/game/engine/scene-levers.md#generated-material-maps
import { createRegistry } from '@botzin/levers/registry';
import { formatLeversParam } from '@botzin/levers/url';
import { expect, test } from 'bun:test';

import {
  materialMapBindings,
  materialMapLevers
} from './material-map-params.ts';
import {
  DEFAULT_MATERIAL_MAP_SETTINGS,
  type MaterialMapSettings,
  materialMapTuning,
  readMaterialMapSettings,
  setMaterialMapSetting,
  subscribeMaterialMapSettings
} from './material-map-settings.ts';

test('URL and console edits update independent maps, notify on change and release subscriptions', async () => {
  const registry = createRegistry();
  registry.bind(materialMapLevers, materialMapBindings);
  const seen: MaterialMapSettings[] = [];
  const stop = subscribeMaterialMapSettings((next) => {
    seen.push(next);
  });
  try {
    const defaults = readMaterialMapSettings();
    expect(defaults).toEqual({
      height: false,
      normal: false,
      normalMethod: 'learned',
      roughness: false
    });
    await registry.commands.setMany({ 'materialMaps.bumpScale': 2 });
    expect(materialMapTuning.bumpScale).toBe(2);
    expect(seen).toHaveLength(0);
    await registry.applyUrl(
      '?' +
        formatLeversParam({
          'materialMaps.normalMethod': 'sobel',
          'materialMaps.roughness': true
        })
    );
    expect(readMaterialMapSettings()).toEqual({
      ...defaults,
      normalMethod: 'sobel',
      roughness: true
    });
    expect(seen).toHaveLength(2);
    await registry.commands.setMany({
      'materialMaps.height': true,
      'materialMaps.normal': true
    });
    const enabled = readMaterialMapSettings();
    expect(enabled).toEqual({
      height: true,
      normal: true,
      normalMethod: 'sobel',
      roughness: true
    });
    expect(Object.isFrozen(enabled)).toBe(true);
    setMaterialMapSetting('normal', true);
    expect(readMaterialMapSettings()).toBe(enabled);
    expect(seen).toHaveLength(4);
    stop();
    setMaterialMapSetting('height', false);
    expect(seen).toHaveLength(4);
    expect(seen.at(-1)).toBe(enabled);
    await registry.commands.reset();
    const track = subscribeMaterialMapSettings((next) => {
      seen.push(next);
    });
    try {
      await registry.commands.setMany({
        'materialMaps.normal': true,
        'materialMaps.normalMethod': 'sobel'
      });
      expect(
        seen
          .slice(4)
          .filter((next) => next.normal)
          .map((next) => next.normalMethod)
      ).toEqual(['sobel']);
    } finally {
      track();
    }
  } finally {
    stop();
    await registry.commands.reset();
    registry.dispose();
  }
  expect(readMaterialMapSettings()).toEqual(DEFAULT_MATERIAL_MAP_SETTINGS);
});
