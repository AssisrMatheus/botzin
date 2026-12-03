import { describe, expect, test } from 'bun:test';

import type { ClientRelease, SimRelease } from './release-files.ts';

import {
  DEV,
  newestClientFor,
  simFits,
  VersionFitError
} from './compatibility.ts';
import { VersionError } from './dated-version.ts';

const OLD = '2026-11-17-22.5.0';
const FIXED = '2026-11-17-22.6.0';
const LATER = '2026-11-18-9.0.0';

/** A sim release listing `clients`, exporting frame layout `frame` and input block `input`. */
const sim = (
  clients: readonly string[],
  frame = 2,
  input = 1,
  id = '2026-11-17-22.4.9'
): SimRelease => ({
  abi: { frame, input },
  clients,
  contentVersion: 'mvp-1',
  files: {},
  sim: id
});

/** A client build `version` reading frame layouts `frame` and writing input blocks `input`. */
const client = (version: string, frame = [2], input = [1]): ClientRelease => ({
  abi: { frame, input },
  assets: version === DEV ? DEV : '2026-11-10-8.0.0',
  client: version
});

// spec: docs/specs/release/versions.md#the-abi-check
describe('a sim and a client', () => {
  test('fit when the sim lists the client and the client reads both layouts', () => {
    expect(simFits(sim([OLD, FIXED]), client(FIXED))).toBeUndefined();
    expect(simFits(sim([OLD, FIXED]), client(OLD))).toBeUndefined();
  });

  test('requires the same immutable asset release for the client and simulation', () => {
    const build = client(FIXED);
    const release = { ...sim([FIXED]), assets: build.assets };
    expect(simFits(release, build)).toBeUndefined();
    expect(simFits({ ...release, assets: OLD }, build)?.message).toContain(
      'requires assets'
    );
  });

  test('do not fit when the sim does not list the client, even a later one', () => {
    const refused = simFits(sim([OLD]), client(LATER));

    expect(refused).toBeInstanceOf(VersionFitError);
    expect(refused?.message).toContain(OLD);
    expect(simFits(sim([FIXED]), client(OLD))).toBeInstanceOf(VersionFitError);
  });

  test('do not fit when the client does not read the frame layout, even when listed', () => {
    const refused = simFits(sim([FIXED], 3), client(FIXED));

    expect(refused).toBeInstanceOf(VersionFitError);
    expect(refused?.message).toContain('frame layout 3');
  });

  test('do not fit when the client does not write the input block, even when listed', () => {
    const refused = simFits(sim([FIXED], 2, 2), client(FIXED));

    expect(refused).toBeInstanceOf(VersionFitError);
    expect(refused?.message).toContain('input block 2');
  });

  test('a released client never runs a dev sim; a dev client runs a released one without its client list', () => {
    expect(simFits(sim([DEV], 2, 1, DEV), client(DEV))).toBeUndefined();
    expect(simFits(sim([FIXED], 2, 1, DEV), client(FIXED))).toBeInstanceOf(
      VersionFitError
    );
    // Q2 of T-370: the client range is skipped in a development build only; a list that omits `dev` still fits.
    expect(simFits(sim([OLD]), client(DEV))).toBeUndefined();
    expect(simFits(sim([OLD]), client(LATER))).toBeInstanceOf(VersionFitError);
  });

  test("a dev client checks a released sim's layouts, the list skipped", () => {
    expect(simFits(sim([OLD], 3), client(DEV))).toBeInstanceOf(VersionFitError);
    expect(simFits(sim([OLD], 2, 2), client(DEV))).toBeInstanceOf(
      VersionFitError
    );
  });

  test('a dev pair still checks the layouts', () => {
    expect(simFits(sim([DEV], 9, 1, DEV), client(DEV))).toBeInstanceOf(
      VersionFitError
    );
  });

  test('a list entry or client that is not a dated version is an error, not a miss', () => {
    expect(simFits(sim(['0.4.2']), client(FIXED))).toBeInstanceOf(VersionError);
    expect(
      simFits(sim([FIXED, '2026-11-17-22.06.0']), client(FIXED))
    ).toBeInstanceOf(VersionError);
    expect(simFits(sim([FIXED]), client('0.4.2'))).toBeInstanceOf(VersionError);
  });
});

// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe('the newest client a sim lists', () => {
  test('is the newest listed version that is published, compared by number, whatever the list order', () => {
    expect(
      newestClientFor(
        [OLD, '2026-11-17-22.9.0', '2026-11-17-22.10.0', '2026-11-17-22.2.0'],
        [
          '2026-11-17-22.10.0',
          '2026-11-17-22.9.0',
          OLD,
          '2026-11-17-22.11.0',
          'junk'
        ]
      )
    ).toBe('2026-11-17-22.10.0');
  });

  test('ignores a listed client that is not published, and a published one that is not listed', () => {
    expect(newestClientFor([OLD, LATER], [OLD, FIXED])).toBe(OLD);
  });

  test('is undefined when no listed client is published, and a malformed list is an error', () => {
    expect(newestClientFor([LATER], [OLD, FIXED])).toBeUndefined();
    expect(newestClientFor([], [OLD])).toBeUndefined();
    expect(newestClientFor(['1.x'], [OLD])).toBeInstanceOf(VersionError);
  });
});
