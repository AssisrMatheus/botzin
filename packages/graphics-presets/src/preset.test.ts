import { describe, expect, test } from 'bun:test';

import classicData from '../presets/classic.json';
import { classic, resolve, validate } from './preset.ts';

describe('graphics preset schema', () => {
  test('accepts Classic with citations for every leaf', () => {
    expect(validate(classicData)).toHaveProperty('ok', true);
    for (const key of [
      'id',
      'render.maxRenderDpr',
      'render.msaaSamples',
      'output.toneMapping',
      'lighting.model',
      'lighting.shadows',
      'fog.model',
      'features',
      'hud.frame'
    ]) {
      expect(classic.cite[key]?.length).toBeGreaterThan(0);
    }
  });
  test('rejects unknown keys, wrong types and Custom without a base', () => {
    expect(validate({ ...classic, extra: 1 })).toBeInstanceOf(Error);
    expect(
      validate({ ...classic, render: { ...classic.render, maxRenderDpr: '1' } })
    ).toBeInstanceOf(Error);
    expect(validate({ ...classic, id: 'custom' })).toBeInstanceOf(Error);
  });
  test('Custom overrides keep a base and leave Classic unchanged', () => {
    const result = resolve(
      { base: 'classic' },
      { render: { maxRenderDpr: 2 } }
    );
    expect(result).toMatchObject({
      base: 'classic',
      id: 'custom',
      render: { maxRenderDpr: 2, msaaSamples: classic.render.msaaSamples }
    });
    expect(classic.render.maxRenderDpr).toBe(1.75);
  });
  test('resolves Classic unchanged without overrides', () => {
    const result = resolve({ base: 'classic' }, {});
    expect(result).toEqual(classic);
  });
});
