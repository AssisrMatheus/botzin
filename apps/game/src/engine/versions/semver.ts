// Client versions and the client ranges a sim release accepts, evaluated as npm's `semver` does for the range form
// versions.md allows: comparators separated by spaces (`">=0.4.0 <0.5.0"`), never commas. The release tool checks the
// syntax when it publishes (`tooling/release`, `range`); the client evaluates the range when it decides which client may
// start a match. A form outside this subset is refused with an error, so a range the two read differently fails
// loudly instead of choosing another client. Pure: no I/O.

/** A parsed semantic version (`MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]`; the build is ignored for precedence). */
export type SemVer = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** The dot-separated prerelease identifiers, empty for a release. */
  readonly prerelease: readonly string[];
};

/** One comparator: an operator and the version it compares with. */
type Comparator = {
  readonly operator: '<' | '<=' | '=' | '>' | '>=';
  readonly version: SemVer;
};

/** A version or range this client cannot read. */
export class SemVerError extends Error {
  override name = 'SemVerError';
}

/** npm's longest version string (`MAX_LENGTH` in `semver/internal/constants.js`). */
const MAX_LENGTH = 256;
const NUMERIC = /^(?:0|[1-9][0-9]*)$/u;
const IDENTIFIER = /^[0-9A-Za-z-]+$/u;
const VERSION =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/u;
const COMPARATOR = /^(<=|>=|<|>|=|\^|~)?(.+)$/u;

/** Parses a semantic version, or returns why it is not one. */
// spec: docs/specs/release/versions.md#the-three-versions
export const parseVersion = (text: string): SemVer | SemVerError => {
  // npm's limits: a version is at most 256 characters, and each number at most `Number.MAX_SAFE_INTEGER`.
  if (text.length > MAX_LENGTH) {
    return new SemVerError(
      `a version is at most ${String(MAX_LENGTH)} characters`
    );
  }

  const match = VERSION.exec(text);

  if (match === null) {
    return new SemVerError(`not a semantic version: ${text}`);
  }

  if (
    [match[1], match[2], match[3]].some(
      (part) => Number(part) > Number.MAX_SAFE_INTEGER
    )
  ) {
    return new SemVerError(
      `a version number is above ${String(Number.MAX_SAFE_INTEGER)}: ${text}`
    );
  }

  const prerelease = match[4] === undefined ? [] : match[4].split('.');

  for (const identifier of prerelease) {
    if (
      !IDENTIFIER.test(identifier) ||
      (/^[0-9]+$/u.test(identifier) && !NUMERIC.test(identifier))
    ) {
      return new SemVerError(`not a semantic version: ${text}`);
    }
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease
  };
};

/** Orders two prerelease identifier lists by semver precedence (a release sorts after any prerelease of it). */
const comparePrerelease = (a: readonly string[], b: readonly string[]) => {
  if (a.length === 0 || b.length === 0) {
    return Math.sign(b.length - a.length);
  }

  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index];
    const right = b[index];

    if (left === undefined) return -1;
    if (right === undefined) return 1;

    const leftNumeric = NUMERIC.test(left);
    const rightNumeric = NUMERIC.test(right);

    if (leftNumeric && rightNumeric) {
      const difference = Number(left) - Number(right);

      if (difference !== 0) return Math.sign(difference);
    } else if (leftNumeric !== rightNumeric) {
      // Numeric identifiers have lower precedence than alphanumeric ones.
      return leftNumeric ? -1 : 1;
    } else if (left !== right) {
      return left < right ? -1 : 1;
    }
  }

  return 0;
};

/** Orders two versions by semver precedence: negative, zero or positive. */
// spec: docs/specs/release/versions.md#the-three-versions
export const compareVersions = (a: SemVer, b: SemVer): number =>
  Math.sign(a.major - b.major) ||
  Math.sign(a.minor - b.minor) ||
  Math.sign(a.patch - b.patch) ||
  comparePrerelease(a.prerelease, b.prerelease);

/** Whether two versions share major, minor and patch (npm's rule for which ranges may admit a prerelease). */
const sameTuple = (a: SemVer, b: SemVer) =>
  a.major === b.major && a.minor === b.minor && a.patch === b.patch;

/** The version a caret or tilde range starts from, with its prerelease, and the first version it excludes. */
const upperOf = (operator: '^' | '~', version: SemVer): SemVer => {
  const base = { prerelease: ['0'] };

  if (operator === '~') {
    return {
      ...base,
      major: version.major,
      minor: version.minor + 1,
      patch: 0
    };
  }

  if (version.major > 0) {
    return { ...base, major: version.major + 1, minor: 0, patch: 0 };
  }

  if (version.minor > 0) {
    return { ...base, major: 0, minor: version.minor + 1, patch: 0 };
  }

  return { ...base, major: 0, minor: 0, patch: version.patch + 1 };
};

/** Parses one space-separated term into its comparators (a caret or tilde term becomes two). */
const parseTerm = (term: string): Comparator[] | SemVerError => {
  const match = COMPARATOR.exec(term);
  const operator = match?.[1] ?? '';
  const version = parseVersion(match?.[2] ?? '');

  if (version instanceof SemVerError) {
    return new SemVerError(`unsupported range term: ${term}`);
  }

  if (operator === '^' || operator === '~') {
    return [
      { operator: '>=', version },
      { operator: '<', version: upperOf(operator, version) }
    ];
  }

  return [
    { operator: operator === '' ? '=' : operator, version } as Comparator
  ];
};

/** A parsed client range: every comparator must hold. */
export type SemVerRange = {
  readonly comparators: readonly Comparator[];
  readonly text: string;
};

/** Parses a range in the spec's form, or returns why this client cannot read it. */
// spec: docs/specs/release/versions.md#who-requires-whom
export const parseRange = (text: string): SemVerError | SemVerRange => {
  if (text.includes(',')) {
    return new SemVerError(
      `unsupported range: separate comparators with spaces, not commas: ${text}`
    );
  }

  if (text.includes('||')) {
    return new SemVerError(`unsupported range: alternatives (||): ${text}`);
  }

  const terms = text
    .trim()
    .split(/\s+/u)
    .filter((term) => term.length > 0);

  if (terms.length === 0) {
    return new SemVerError('empty range');
  }

  const comparators: Comparator[] = [];

  for (const term of terms) {
    const parsed = parseTerm(term);

    if (parsed instanceof SemVerError) {
      return parsed;
    }

    comparators.push(...parsed);
  }

  return { comparators, text };
};

/** Whether `version` satisfies one comparator. */
const holds = (version: SemVer, { operator, version: against }: Comparator) => {
  const order = compareVersions(version, against);

  switch (operator) {
    case '<':
      return order < 0;
    case '<=':
      return order <= 0;
    case '=':
      return order === 0;
    case '>':
      return order > 0;
    case '>=':
      return order >= 0;
  }
};

/**
 * Whether `version` is in `range`, as npm's `semver.satisfies` decides without `includePrerelease`: every comparator
 * holds, and a prerelease version is in only when some comparator names a prerelease of the same major, minor and patch.
 */
// spec: docs/specs/release/versions.md#who-requires-whom
export const satisfies = (version: SemVer, range: SemVerRange): boolean => {
  if (!range.comparators.every((comparator) => holds(version, comparator))) {
    return false;
  }

  if (version.prerelease.length === 0) {
    return true;
  }

  return range.comparators.some(
    ({ version: against }) =>
      against.prerelease.length > 0 && sameTuple(against, version)
  );
};
