// Sim, client and assets versions are one form: a local date and time, `year-month-day-hour.min.sec`, with no zero
// padding (2026-11-17 22:04:09 is `2026-11-17-22.4.9`); a development build is `dev` (versions.md, "The three
// versions"). Versions are compared by parsing their numbers, never as text: `22.10.0` is later than `22.9.0`. The
// release tool reads the same form (`tooling/asset-pack/src/bundles.rs` `version_fields`). Pure: no I/O.

/** A parsed dated version: `[year, month, day, hour, minute, second]`. */
export type DatedVersion = readonly [
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
];

/** A version this client cannot read: not the dated form, zero padded or not a real date and time. */
export class VersionError extends Error {
  override name = 'VersionError';
}

/** The development build's version for all three (versions.md, "Local now, CDN later"). */
export const DEV = 'dev';

/** Six digit runs with the separators `-`, `-`, `-`, `.`, `.`; the numbers are checked next. */
const SHAPE = /^([0-9]+)-([0-9]+)-([0-9]+)-([0-9]+)\.([0-9]+)\.([0-9]+)$/u;
/** A number with no zero padding: `0`, or digits not starting with `0`. */
const UNPADDED = /^(?:0|[1-9][0-9]*)$/u;

/** The last day of a month of a year in the Gregorian calendar. */
const daysInMonth = (year: number, month: number) => {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }

  return [4, 6, 9, 11].includes(month) ? 30 : 31;
};

/** Parses a released dated version, or returns why it is not one (`dev` is not a released version). */
// spec: docs/specs/release/versions.md#the-three-versions
export const parseVersion = (text: string): DatedVersion | VersionError => {
  const match = SHAPE.exec(text);

  if (match === null) {
    return new VersionError(
      `not a dated version (year-month-day-hour.min.sec): ${text}`
    );
  }

  const parts = match.slice(1);

  if (!parts.every((part) => UNPADDED.test(part))) {
    return new VersionError(`a version number has zero padding: ${text}`);
  }

  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] =
    parts.map(Number);

  if (
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return new VersionError(`not a real date and time: ${text}`);
  }

  return [year, month, day, hour, minute, second];
};

/** Formats a parsed version back to text, without zero padding. */
// spec: docs/specs/release/versions.md#the-three-versions
export const formatVersion = ([
  year,
  month,
  day,
  hour,
  minute,
  second
]: DatedVersion) =>
  `${String(year)}-${String(month)}-${String(day)}-${String(hour)}.${String(minute)}.${String(second)}`;

/** Orders two versions by their numbers, field by field: negative, zero or positive. */
// spec: docs/specs/release/versions.md#the-three-versions
export const compareVersions = (a: DatedVersion, b: DatedVersion): number => {
  for (let index = 0; index < a.length; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);

    if (difference !== 0) return Math.sign(difference);
  }

  return 0;
};

/** Whether `text` is `dev` or a released dated version: what a version field of a release file may hold. */
// spec: docs/specs/release/versions.md#the-three-versions
export const isVersion = (text: string) =>
  text === DEV || !(parseVersion(text) instanceof VersionError);

/**
 * Whether `client` is one of the versions a sim lists, comparing parsed numbers. A list entry or client that is not a
 * dated version is an error, not a miss, so a malformed list fails loudly instead of refusing every client quietly.
 */
// spec: docs/specs/release/versions.md#who-requires-whom
export const listsClient = (
  clients: readonly string[],
  client: string
): boolean | VersionError => {
  const wanted = parseVersion(client);

  if (wanted instanceof VersionError) return wanted;

  let found = false;

  for (const listed of clients) {
    const version = parseVersion(listed);

    if (version instanceof VersionError) return version;
    if (compareVersions(version, wanted) === 0) found = true;
  }

  return found;
};
