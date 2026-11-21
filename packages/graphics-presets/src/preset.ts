import { Ajv } from 'ajv';

import classicData from '../presets/classic.json';
import modernData from '../presets/modern.json';
import schema from '../schema/preset.schema.json';

/** The renderer and HUD settings, with citations kept as stateless content. */
export type GraphicsPreset = {
  readonly base?: 'classic' | 'modern';
  readonly cite: Readonly<Record<string, string>>;
  readonly features: {
    readonly aa?: {
      readonly kind: 'fxaa' | 'msaa' | 'smaa' | 'taau' | 'traa';
    };
    readonly bloom?: {
      readonly radius: number;
      readonly strength: number;
      readonly threshold: number;
    };
  };
  readonly fog: { readonly model: 'height' | 'layers' | 'original' };
  readonly hud: { readonly frame: 'classic-4x3' | 'modern' };
  readonly id: 'classic' | 'custom' | 'modern';
  readonly lighting: {
    readonly model: 'baked' | 'realtime';
    readonly shadows:
      'off' | { readonly cascades: number; readonly mapSize: number };
  };
  readonly output: { readonly toneMapping: 'none' };
  readonly render: {
    readonly maxRenderDpr: number;
    readonly msaaSamples: number;
  };
};

const check = new Ajv({ allErrors: true }).compile<GraphicsPreset>(schema);

/** Indicates malformed preset data or an unavailable base. */
export class PresetError extends Error {
  readonly name = 'PresetError';
}

/** Checks untrusted preset data against the shared JSON Schema. */
export const validate = (value: unknown) => {
  if (!check(value)) return new PresetError(new Ajv().errorsText(check.errors));
  return { ok: true as const, preset: value };
};

const parsedClassic = validate(classicData);
if (!('ok' in parsedClassic)) throw parsedClassic;
/** The only preset wired in the MVP. */
export const classic = parsedClassic.preset;

const parsedModern = validate(modernData);
if (!('ok' in parsedModern)) throw parsedModern;
/** Classic plus selective bloom, the first Modern feature (T-132). */
export const modern = parsedModern.preset;

/** A partial override is merged per feature, then checked as a complete preset. */
export type PresetOverrides = {
  readonly features?: Partial<GraphicsPreset['features']>;
  readonly fog?: Partial<GraphicsPreset['fog']>;
  readonly hud?: Partial<GraphicsPreset['hud']>;
  readonly lighting?: Partial<GraphicsPreset['lighting']>;
  readonly output?: Partial<GraphicsPreset['output']>;
  readonly render?: Partial<GraphicsPreset['render']>;
};

/** Resolves a base and partial overrides without mutating either input. */
export const resolve = (
  source: { readonly base: 'classic' | 'modern' },
  overrides: PresetOverrides
) => {
  const base = source.base === 'modern' ? modern : classic;
  const changed = Object.keys(overrides).length > 0;
  const result = validate({
    ...base,
    ...overrides,
    ...(changed ? { base: source.base, id: 'custom' } : {}),
    features: { ...base.features, ...overrides.features },
    fog: { ...base.fog, ...overrides.fog },
    hud: { ...base.hud, ...overrides.hud },
    lighting: { ...base.lighting, ...overrides.lighting },
    output: { ...base.output, ...overrides.output },
    render: { ...base.render, ...overrides.render }
  });
  return 'ok' in result ? result.preset : result;
};
