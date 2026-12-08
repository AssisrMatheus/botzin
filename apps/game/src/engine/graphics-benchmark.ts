// spec: docs/specs/ui/classic-menu.md#graphics-benchmark
import { resolveSettings } from '@botzin/graphics-presets/resolve-settings';
import {
  isBuilt,
  LEVELS,
  type SettingDef,
  type SettingValue,
  valueAtLevel
} from '@botzin/graphics-presets/settings';

import { playerVideoSettings } from './player-graphics.ts';

const TARGET_FPS = 70;
const FRAME_JITTER = 0.01;
const MAPS = ['world_1', 'swamp'] as const;
type Measure = (
  map: string,
  settings: Readonly<Settings>,
  verification?: boolean
) => Promise<null | number[]>;
type Settings = Record<string, SettingValue>;

// Resolve prerequisites before their consumers (temporal AO, realtime lighting, weather).
const order = [
  'targetResolution',
  'antiAliasing',
  'shadowQuality',
  'liquidQuality',
  'reflectionQuality',
  'cloudsQuality',
  'volumetricsQuality'
];
const controls = [...playerVideoSettings].sort(
  (a, b) => priority(a.id) - priority(b.id)
);

/**
 * Selects supported Video values on both maps and records fresh samples of the exact final profile. With `free`
 * (a Classic-only device, ADR 0066) only those settings are tried; every other one stays at its Classic level.
 */
export async function calibrateGraphics(
  measure: Measure,
  initial: Readonly<Settings>,
  free?: ReadonlySet<string>
) {
  const trials = controls.map((setting) => ({
    setting,
    values:
      free === undefined || free.has(setting.id)
        ? choices(setting, initial)
        : [valueAtLevel(setting, 'classic')]
  }));
  const floor: Settings = {};
  for (const { setting, values } of trials)
    floor[setting.id] = values.at(-1) ?? valueAtLevel(setting, 'classic');

  let settings = floor;
  for (const map of MAPS) {
    const ceiling = settings;
    settings = { ...floor };
    let fps = sample(map, await measure(map, settings)).fps;
    let bestFps = fps;
    for (const {
      setting: { id },
      values
    } of trials) {
      // The second map can only select values which fit the first map's quality budget.
      const start =
        map === MAPS[0]
          ? 0
          : values.findIndex((value) => value === ceiling[id]);
      for (const value of values.slice(start)) {
        if (value === settings[id]) break;
        const candidate = { ...settings, [id]: value };
        // Auto scale requires TAAU in place of native-resolution TRAA.
        if (
          id === 'dynamicResolution' &&
          value === true &&
          candidate.antiAliasing === 'ultra'
        )
          candidate.antiAliasing = 'high';
        const resolved = resolveSettings(candidate);
        if (resolved instanceof Error || resolved.report.length) continue;
        const frames = await measure(map, candidate);
        if (frames === null) continue;
        const next = sample(map, frames).fps;
        // Pacing controls and cosmetic toggles keep the player's preference on a tie.
        const preferOff =
          (typeof value === 'boolean' && initial[id] !== true) ||
          (initial[id] === 0 && settings[id] === 0);
        const target = Math.min(TARGET_FPS, bestFps) * (1 - FRAME_JITTER);
        if (next >= target && (!preferOff || next > fps / (1 - FRAME_JITTER))) {
          settings = candidate;
          fps = next;
          bestFps = Math.max(bestFps, fps);
          break;
        }
      }
    }
  }
  // Verify the resident second map first; only the first map needs another load.
  const second = sample(MAPS[1], await measure(MAPS[1], settings, true));
  const first = sample(MAPS[0], await measure(MAPS[0], settings, true));
  return { maps: [first, second], settings };
}

/** Preference order for each control, with the cheapest trial value last. */
function choices(
  setting: SettingDef,
  initial: Readonly<Settings>
): SettingValue[] {
  const { control, id, range } = setting;
  if (id === 'targetFps') return [TARGET_FPS];
  if (control === 'toggle')
    return [true, false].filter((value) => isBuilt(setting, value));
  const levels = LEVELS.toReversed().map((level) =>
    valueAtLevel(setting, level)
  );
  if (control === 'dropdown' || !range)
    return levels.filter((value) => isBuilt(setting, value));
  const preferred = initial[id];
  const numbers = levels.filter(
    (value): value is number => typeof value === 'number'
  );
  if (
    typeof preferred === 'number' &&
    preferred >= range.min &&
    preferred <= range.max
  )
    numbers.push(preferred);
  const descending = numbers
    .filter((value) => value > range.min)
    .sort((a, b) => b - a);
  // Geometry and resolution increase detail. An effects slider instead starts at the
  // player's nonzero intensity, or probes the authored amount (full strength if none).
  const values =
    id === 'geometryDetail' || id === 'targetResolution'
      ? descending
      : [
          typeof preferred === 'number' && descending.includes(preferred)
            ? preferred
            : (descending[0] ?? range.max),
          ...descending
        ];
  return [...new Set([...values, range.min])].filter((value) =>
    isBuilt(setting, value)
  );
}

/** Unrelated controls retain their catalog order after the prerequisites. */
function priority(id: string) {
  // Measure feature costs with a fixed scale and an uncapped loop before testing either pacing control.
  if (id === 'dynamicResolution') return order.length + 1;
  if (id === 'limitFps') return order.length + 2;
  const index = order.indexOf(id);
  return index === -1 ? order.length : index;
}

/** Summarises actual rendered frame intervals and retains their acquisition order. */
function sample(map: string, frames: null | number[]) {
  if (!frames?.length || frames.some((ms) => !Number.isFinite(ms) || ms <= 0))
    throw new RangeError('A graphics benchmark needs positive frame durations');
  const sorted = frames.toSorted((a, b) => a - b);
  /** The low frame rate is the reciprocal of a nearest-rank slow-frame percentile. */
  const low = (rank: number) =>
    1000 / (sorted[Math.ceil(rank * sorted.length) - 1] ?? Infinity);
  return {
    fps: (1000 * frames.length) / frames.reduce((sum, ms) => sum + ms, 0),
    frames: [...frames],
    low01: low(0.999),
    low1: low(0.99),
    map
  };
}
