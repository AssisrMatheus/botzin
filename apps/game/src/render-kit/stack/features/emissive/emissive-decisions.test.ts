// The emissive pass's oracle 1 and 2 (emissives.md "Oracle"): the scan of the original's data has no undecided row (a
// planted row must fail it), and every light the decisions record is the datablock's own (recomputed from the scripts
// here, independently of the decisions file). Skipped where `work/` (git-ignored) is absent.
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EMISSIVE_DECISIONS, emitsAt, itemLightOf } from './emissive-decisions.ts';
import { scanDataPresent, scanEmissives, scanRootsOf, type ScanRow, undecided } from './emissive-scan.ts';

const ROOT = join(import.meta.dir, '../../../../../../..');
const roots = scanRootsOf(ROOT);
const present = scanDataPresent(roots);
const rows = present ? scanEmissives(roots) : [];

/** A field of a datablock read again from its script line on, independently of the scan's parser. */
const reread = (row: ScanRow, field: string) => {
  const [, path, line] = /^script:(.+):(\d+)$/u.exec(row.evidence) ?? [];

  if (path === undefined || line === undefined) return undefined;

  const lines = readFileSync(join(roots.scripts, path), 'utf8').split('\n').slice(Number(line) - 1);
  const end = lines.findIndex((text) => /^\s*\};/u.test(text));
  const body = lines.slice(0, end === -1 ? undefined : end + 1);
  const pattern = new RegExp(`^\\s*${field}\\s*=\\s*"([^"]*)"`, 'iu');

  for (const text of body) {
    const match = pattern.exec(text);

    if (match?.[1] !== undefined) return match[1].trim();
  }

  return undefined;
};

/** Three numbers of a colour field. */
const colourOf = (text: string | undefined) => (text ?? '').split(/\s+/u).slice(0, 3).map(Number);

describe.if(present)('the emissive scan (emissives.md oracle 1)', () => {
  test('finds every class the pass lists, in numbers that match the inventory', () => {
    /** The number of scanned rows of one class. */
    const count = (kind: ScanRow['class']) => rows.filter((row) => row.class === kind).length;

    // The inventory's counts (emissives.md "Inventory of candidate sources"): 19 flagged materials, 3 items, one lava
    // liquid among the water blocks, one lightning on the storm maps, one static light on world_2, 7 interiors.
    expect(count('shape-material')).toBe(19);
    expect(count('item-light')).toBe(3);
    expect(rows.some((row) => row.id === 'liquid:Lava:~/data/textures/lavapool')).toBe(true);
    expect(count('lightning')).toBe(1);
    expect(count('static-light')).toBe(1);
    expect(count('interior')).toBe(7);
    expect(count('projectile-light')).toBeGreaterThanOrEqual(20);
    expect(count('explosion-light')).toBeGreaterThanOrEqual(40);
    expect(count('particle')).toBeGreaterThanOrEqual(80);
  });

  test('every scanned row has a recorded decision', () => {
    expect(undecided(rows, EMISSIVE_DECISIONS)).toEqual([]);
  });

  test('the check bites: a planted row is reported undecided', () => {
    const planted: ScanRow = {
      class: 'particle',
      evidence: 'script:server/fxdata.cs:1',
      fields: {},
      id: 'particle:PlantedGlow',
      maps: []
    };

    expect(undecided([...rows, planted], EMISSIVE_DECISIONS)).toEqual(['particle:PlantedGlow']);
  });

  test('no decision is left without a row (a renamed source leaves no stale entry)', () => {
    const scanned = new Set(rows.map((row) => row.id));

    expect(Object.keys(EMISSIVE_DECISIONS).filter((id) => !scanned.has(id))).toEqual([]);
  });
});

describe.if(present)('derived, not painted (emissives.md oracle 2)', () => {
  test('every projectile, explosion and item light is the datablock line it cites', () => {
    for (const row of rows) {
      const light = EMISSIVE_DECISIONS[row.id]?.light;

      if (row.class === 'projectile-light') {
        expect(light?.colour).toEqual(colourOf(reread(row, 'lightColor')));
        expect(light?.radius).toBe(Number(reread(row, 'lightRadius')));
      } else if (row.class === 'explosion-light') {
        expect(light?.startRadius).toBe(Number(reread(row, 'lightStartRadius') ?? 0));
        expect(light?.endRadius).toBe(Number(reread(row, 'lightEndRadius') ?? 0));
      } else if (row.class === 'item-light') {
        expect(light?.colour).toEqual(colourOf(reread(row, 'lightColor')));
        expect(light?.radius).toBe(Number(reread(row, 'lightRadius')));
        expect(light?.lightTime).toBe(Number(reread(row, 'LightTime')));
      }
    }
  });
});

describe('the decisions (emissives.md "Owner answers")', () => {
  test('every emitting decision names its consumers and the source of its colour or its light', () => {
    for (const [id, decision] of Object.entries(EMISSIVE_DECISIONS)) {
      if (!decision.emits) continue;

      expect({ consumers: decision.consumers.length > 0, id }).toEqual({ consumers: true, id });
      expect({ id, source: decision.colour !== undefined || decision.light !== undefined }).toEqual({
        id,
        source: true
      });
    }
  });

  test('smoke does not bloom, fire and sparks do (owner answer 4)', () => {
    expect(EMISSIVE_DECISIONS['particle:WeaponExplosionSmoke1']?.emits).toBe(false);
    expect(EMISSIVE_DECISIONS['particle:WeaponExplosionFire2']?.emits).toBe(true);
    expect(EMISSIVE_DECISIONS['particle:BulletMetalSparks']?.emits).toBe(true);
  });

  test('the advertise panel and the acid glow at high and ultra only (owner answer 3)', () => {
    const advertise = 'shape-material:scene/outdoor.glb#advertise';
    const acid = 'liquid:OceanWater:~/data/textures/water_green';

    expect([emitsAt(advertise, 'medium'), emitsAt(advertise, 'high')]).toEqual([false, true]);
    expect([emitsAt(acid, 'low'), emitsAt(acid, 'ultra')]).toEqual([false, true]);
    expect(emitsAt('liquid:Lava:~/data/textures/lavapool', 'classic')).toBe(false);
  });

  test('the field items carry the pulsing light of item.cs', () => {
    expect(itemLightOf('HealthPack')).toEqual({ colour: [1, 0, 0], lightTimeMs: 500, radius: 3 });
    expect(itemLightOf('Nothing')).toBeUndefined();
  });
});
