import { describe, expect, test } from 'bun:test';

import type { ClientRelease, SimRelease } from './release-files.ts';

import {
  DEV,
  newestClientFor,
  simFits,
  VersionFitError
} from './compatibility.ts';
import { SemVerError } from './semver.ts';

/** A sim release accepting `range`, exporting frame layout `frame` and input block `input`. */
const sim = (
  range: string,
  frame = 2,
  input = 1,
  id = '2026.11.17.1'
): SimRelease => ({
  abi: { frame, input },
  client: range,
  contentVersion: 'mvp-1',
  files: {},
  sim: id
});

/** A client build `version` reading frame layouts `frame` and writing input blocks `input`. */
const client = (version: string, frame = [2], input = [1]): ClientRelease => ({
  abi: { frame, input },
  assets: version === DEV ? DEV : '2026.11.10.1',
  client: version
});

// spec: docs/specs/release/versions.md#the-abi-check
describe('a sim and a client', () => {
  test('fit when the range accepts the client and the client reads both layouts', () => {
    expect(simFits(sim('>=0.4.0 <0.5.0'), client('0.4.2'))).toBeUndefined();
  });

  test('do not fit when the range excludes the client', () => {
    expect(simFits(sim('>=0.4.0 <0.5.0'), client('0.5.0'))).toBeInstanceOf(
      VersionFitError
    );
  });

  test('do not fit when the client does not read the frame layout, even inside the range', () => {
    const refused = simFits(sim('>=0.4.0 <0.5.0', 3), client('0.4.2'));

    expect(refused).toBeInstanceOf(VersionFitError);
    expect(refused?.message).toContain('frame layout 3');
  });

  test('do not fit when the client does not write the input block, even inside the range', () => {
    const refused = simFits(sim('>=0.4.0 <0.5.0', 2, 2), client('0.4.2'));

    expect(refused).toBeInstanceOf(VersionFitError);
    expect(refused?.message).toContain('input block 2');
  });

  test('dev fits only dev, both ways', () => {
    expect(simFits(sim('>=0.0.0', 2, 1, DEV), client(DEV))).toBeUndefined();
    expect(simFits(sim('>=0.0.0', 2, 1, DEV), client('0.4.2'))).toBeInstanceOf(
      VersionFitError
    );
    expect(simFits(sim('>=0.0.0'), client(DEV))).toBeInstanceOf(
      VersionFitError
    );
  });

  test('a dev pair still checks the layouts', () => {
    expect(simFits(sim('>=0.0.0', 9, 1, DEV), client(DEV))).toBeInstanceOf(
      VersionFitError
    );
  });

  test('a range this client cannot read is an error, not a fit', () => {
    expect(simFits(sim('>=0.4.0, <0.5.0'), client('0.4.2'))).toBeInstanceOf(
      SemVerError
    );
  });
});

// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe('the newest client a range accepts', () => {
  test('is the highest accepted version, whatever the list order', () => {
    expect(
      newestClientFor('>=0.4.0 <0.5.0', [
        '0.4.1',
        '0.5.0',
        '0.4.10',
        '0.4.2',
        'junk'
      ])
    ).toBe('0.4.10');
  });

  test('is undefined when none is accepted, and an unreadable range is an error', () => {
    expect(newestClientFor('>=0.6.0', ['0.4.1', '0.5.0'])).toBeUndefined();
    expect(newestClientFor('1.x', ['0.4.1'])).toBeInstanceOf(SemVerError);
  });
});
