// The lever schema (ADR 0019 Decision 2): one group per module, declared as plain data beside the module that owns the
// values. Pure data and pure checks: no DOM, no three.js, no registry, so a production bundle may import this file
// (ADR 0018's Custom screen reads the ranges). The registry and panel live elsewhere and stay debug-only.

/** When a changed value takes effect (ADR 0019 Decision 2.1). */
export type Apply = 'live' | 'rebuild' | 'restart';

/** A group's declaration: lever name to spec. */
export type GroupSpec = Readonly<Record<string, LeverSpec>>;

/** A lever after normalisation: one shape per kind, with its path. */
export type Lever =
  | (Base & { readonly default: boolean; readonly kind: 'boolean' })
  | (Base & { readonly default: LeverValue; readonly kind: 'readout' })
  | (Base & {
      readonly default: number;
      readonly kind: 'number';
      readonly max: number;
      readonly min: number;
      readonly step: number;
    })
  | (Base & { readonly default: string; readonly kind: 'colour' })
  | (Base & {
      readonly default: string;
      readonly kind: 'select';
      readonly options: readonly string[];
    });

/** A declared group. */
export type LeverGroup<S extends GroupSpec = GroupSpec> = {
  /** The source values, one per lever: the module reads its defaults from here. */
  readonly defaults: { readonly [K in keyof S]: SpecValue<S[K]> };
  /** Levers in declaration order, which is the order `setMany` applies them in. */
  readonly levers: readonly Lever[];
  readonly name: string;
  readonly scope: Scope;
  /** The declaring file, so an agent knows where to write a value back. */
  readonly source: string;
  /** The declaration, for typing bindings. */
  readonly spec: S;
};

/** One lever as a module declares it. A bare tuple or boolean is the short form. */
export type LeverSpec =
  | boolean
  | (Extras & { readonly colour: string })
  | (Extras & { readonly flag: boolean })
  | (Extras & { readonly number: NumberRange })
  | (Extras & { readonly options: readonly string[]; readonly value: string })
  | (Extras & { readonly readout: LeverValue })
  | NumberRange;

/** The value a lever holds. */
export type LeverValue = boolean | number | string;

/** `[default, min, max, step]`. */
export type NumberRange = readonly [
  value: number,
  min: number,
  max: number,
  step: number
];

/** Whether the simulation could ever read the value (ADR 0019 Decision 5). */
export type Scope = 'content' | 'presentation';

/** The value type one spec holds. */
export type SpecValue<S> = S extends { readonly colour: string }
  ? string
  : S extends { readonly flag: boolean }
    ? boolean
    : S extends { readonly number: NumberRange }
      ? number
      : S extends { readonly options: readonly string[] }
        ? string
        : S extends { readonly readout: infer R }
          ? R extends LeverValue
            ? R
            : never
          : S extends boolean
            ? boolean
            : S extends NumberRange
              ? number
              : never;

type Base = {
  readonly apply: Apply;
  readonly cite: string | undefined;
  readonly name: string;
  readonly path: string;
};

type Extras = { readonly apply?: Apply; readonly cite?: string };

/** A malformed declaration: a bug in source, found when the module loads. */
export class LeverDeclarationError extends Error {
  readonly code = 'bad-declaration' as const;
  readonly name = 'LeverDeclarationError';

  /** Creates the failure for one lever or group. */
  constructor(where: string, problem: string) {
    super(`${where}: ${problem}`);
  }
}

/** A value a lever refuses. */
export class LeverValueError extends Error {
  readonly code = 'bad-value' as const;
  readonly name = 'LeverValueError';

  /** Creates the failure for one path. */
  constructor(path: string, problem: string) {
    super(`${path}: ${problem}`);
  }
}

const COLOUR = /^#[0-9a-f]{6}$/iu;
const NAME = /^[A-Za-z][A-Za-z0-9]*$/u;

/** True for a spec that is an object (not the tuple or boolean short form). */
const isWrapped = (
  spec: LeverSpec
): spec is Exclude<LeverSpec, boolean | NumberRange> =>
  typeof spec === 'object' && !Array.isArray(spec);

/** Normalises one number range, refusing a default outside its range or a step that cannot move. */
const numberLever = (base: Base, range: NumberRange): Lever => {
  const [value, min, max, step] = range;

  if (
    ![value, min, max, step].every(Number.isFinite) ||
    min > max ||
    step <= 0 ||
    value < min ||
    value > max
  ) {
    throw new LeverDeclarationError(
      base.path,
      `[default ${String(value)}, min ${String(min)}, max ${String(max)}, step ${String(step)}] is not a range holding its default`
    );
  }

  return { ...base, default: value, kind: 'number', max, min, step };
};

/** Normalises one declared lever. */
const normalise = (group: string, name: string, spec: LeverSpec): Lever => {
  const path = `${group}.${name}`;
  const wrapped = isWrapped(spec);
  const base = {
    apply: (wrapped ? spec.apply : undefined) ?? 'live',
    cite: wrapped ? spec.cite : undefined,
    name,
    path
  } satisfies Base;

  if (!NAME.test(name)) {
    throw new LeverDeclarationError(
      path,
      'a lever name is letters and digits only (the path splits on the dot)'
    );
  }

  if (typeof spec === 'boolean') {
    return { ...base, default: spec, kind: 'boolean' };
  }

  if (Array.isArray(spec)) {
    return numberLever(base, spec as NumberRange);
  }

  if (!wrapped) {
    throw new LeverDeclarationError(path, 'unrecognised declaration');
  }

  if ('number' in spec) {
    return numberLever(base, spec.number);
  }

  if ('flag' in spec) {
    return { ...base, default: spec.flag, kind: 'boolean' };
  }

  if ('colour' in spec) {
    if (!COLOUR.test(spec.colour)) {
      throw new LeverDeclarationError(
        path,
        `colour ${spec.colour} is not #rrggbb`
      );
    }

    return { ...base, default: spec.colour.toLowerCase(), kind: 'colour' };
  }

  if ('options' in spec) {
    if (spec.options.length === 0 || !spec.options.includes(spec.value)) {
      throw new LeverDeclarationError(
        path,
        `default ${spec.value} is not one of the options`
      );
    }

    return {
      ...base,
      default: spec.value,
      kind: 'select',
      options: [...spec.options]
    };
  }

  return { ...base, default: spec.readout, kind: 'readout' };
};

/** Declares one lever group beside its module; the returned `defaults` are the one copy of the source values. */
export const defineLevers = <const S extends GroupSpec>(
  name: string,
  spec: S,
  options: { readonly scope?: Scope; readonly source: string }
) => {
  if (!NAME.test(name)) {
    throw new LeverDeclarationError(
      name,
      'a group name is letters and digits only'
    );
  }

  const levers = Object.entries(spec).map(([leverName, leverSpec]) =>
    normalise(name, leverName, leverSpec)
  );
  const defaults = Object.fromEntries(
    levers.map((lever) => [lever.name, lever.default])
  );

  return {
    // `defaults` is built from the same entries as `spec`, so its keys and value types are the mapped type's.
    defaults: defaults as { readonly [K in keyof S]: SpecValue<S[K]> },
    levers,
    name,
    scope: options.scope ?? 'presentation',
    source: options.source,
    spec
  } satisfies LeverGroup<S>;
};

/** Checks a value against a lever: the normalised value, or why it is refused. Writes nothing. */
export const checkValue = (lever: Lever, value: unknown) => {
  /** The failure for this lever. */
  const refuse = (problem: string) => new LeverValueError(lever.path, problem);

  switch (lever.kind) {
    case 'boolean':
      return typeof value === 'boolean'
        ? { ok: true as const, value }
        : refuse(`${JSON.stringify(value)} is not a boolean`);
    case 'colour':
      return typeof value === 'string' && COLOUR.test(value)
        ? { ok: true as const, value: value.toLowerCase() }
        : refuse(`${JSON.stringify(value)} is not #rrggbb`);
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return refuse(`${JSON.stringify(value)} is not a finite number`);
      }

      return value < lever.min || value > lever.max
        ? refuse(
            `${String(value)} outside [${String(lever.min)}, ${String(lever.max)}]`
          )
        : { ok: true as const, value };
    case 'readout':
      return refuse('read-only');
    case 'select':
      return typeof value === 'string' && lever.options.includes(value)
        ? { ok: true as const, value }
        : refuse(
            `${JSON.stringify(value)} is not one of ${lever.options.join(', ')}`
          );
  }
};
