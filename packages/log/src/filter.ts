/** The scope filter grammar of `docs/architecture/logging.md`, shared with `botzin-log-rs`. */

import { type Level, SEVERITY } from './format.ts';

/** A parsed filter spec. */
export type Filter = {
  /** Lowest severity that passes for every scope. */
  readonly floor: number;
  /** Scope prefixes that lower the floor for themselves and their dot-children. */
  readonly scopes: readonly {
    readonly name: string;
    readonly severity: number;
  }[];
};

/** Looks a lower-case token up as a level, or returns undefined. */
const levelOf = (token: string): Level | undefined =>
  Object.hasOwn(SEVERITY, token) ? (token as Level) : undefined;

/** Parses a spec such as `warn,net.rtc:debug`; unknown tokens are ignored. */
export const parseFilter = (spec: string): Filter => {
  let floor: number | undefined;
  const scopes: { name: string; severity: number }[] = [];

  for (const token of spec
    .split(',')
    .map((entry) => entry.trim().toLowerCase())) {
    if (token === '') continue;
    const level = token === '*' ? 'debug' : levelOf(token);

    if (level === undefined) {
      const [name = '', levelText] = token.split(':');
      const scopeLevel = levelText === undefined ? 'debug' : levelOf(levelText);

      if (
        name !== '' &&
        scopeLevel !== undefined &&
        token.split(':').length <= 2
      )
        scopes.push({ name, severity: SEVERITY[scopeLevel] });
    } else floor = Math.min(floor ?? SEVERITY[level], SEVERITY[level]);
  }

  return { floor: floor ?? SEVERITY.error, scopes };
};

/** Reports whether a record of `level` in `scope` (if any) passes the filter. */
export const isEnabled = (filter: Filter, level: Level, scope?: string) => {
  const severity = SEVERITY[level];
  const lowered = scope?.toLowerCase();

  return (
    severity >= filter.floor ||
    (lowered !== undefined &&
      filter.scopes.some(
        (entry) =>
          severity >= entry.severity &&
          (lowered === entry.name || lowered.startsWith(`${entry.name}.`))
      ))
  );
};
