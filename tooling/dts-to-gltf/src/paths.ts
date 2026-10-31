import { relative, sep } from 'node:path';

/** Prints a path relative to `base` with forward slashes, so output is identical on Windows, Linux and macOS. */
export const shownPath = (base: string, path: string) =>
  relative(base, path).split(sep).join('/');
