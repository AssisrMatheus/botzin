import { describe, expect, test } from 'bun:test';

import {
  compilerUnreachable,
  decide,
  findAbsoluteReferences,
  findRelativeBranches,
  readSections,
  type Section,
  summariseLog
} from './analysis.ts';

const section: Section = {
  name: 'T',
  rawPointer: 0,
  rawSize: 64,
  virtualAddress: 0x40_10_00,
  virtualSize: 64
};

/** Builds a buffer with one `opcode rel32` at `at` aimed at `target`. */
const withBranch = (opcode: number, at: number, target: number) => {
  const bytes = new Uint8Array(64);
  const rel = target - (section.virtualAddress + at + 5);

  bytes[at] = opcode;
  new DataView(bytes.buffer).setInt32(at + 1, rel, true);

  return bytes;
};

describe('branch scanning', () => {
  test('finds calls and jumps by target', () => {
    expect(
      findRelativeBranches(withBranch(0xe8, 8, 0x40_20_00), section, 0x40_20_00)
    ).toEqual([{ address: 0x40_10_08, kind: 'call' }]);
    expect(
      findRelativeBranches(withBranch(0xe9, 8, 0x40_20_00), section, 0x40_20_01)
    ).toEqual([]);
  });

  test('finds absolute references', () => {
    const bytes = new Uint8Array(64);

    new DataView(bytes.buffer).setUint32(12, 0x43_bb_40, true);
    expect(findAbsoluteReferences(bytes, [section], 0x43_bb_40)).toEqual([
      0x40_10_0c
    ]);
  });
});

describe('log summary', () => {
  test('separates executing, compiling and missing lines', () => {
    const summary = summariseLog(
      [
        '--------- Initializing BB: Server ---------',
        'Executing a/b.cs.',
        'Compiling c.cs...',
        'Missing file: d.cs!'
      ].join('\n')
    );

    expect(summary).toMatchObject({
      booted: true,
      compiling: ['c.cs'],
      executing: ['a/b.cs'],
      missing: ['d.cs']
    });
  });
});

describe('verdict', () => {
  const unreachable = {
    absoluteReferences: [],
    compilingStrings: 0,
    directCompileCalls: [],
    executingStrings: 1,
    loadingCompiledStrings: 1,
    thunkBranches: []
  };

  test('NO-DSO needs a run, no file and an unreachable compiler', () => {
    expect(compilerUnreachable(unreachable)).toBe(true);
    expect(
      decide({ dsos: [undefined, undefined], ran: true, unreachable: true })
    ).toBe('NO-DSO');
    expect(decide({ dsos: [undefined], ran: true, unreachable: false })).toBe(
      'FAIL'
    );
    expect(decide({ dsos: [], ran: false, unreachable: true })).toBe('FAIL');
  });

  test('PASS needs identical version-33 files', () => {
    const dso = Uint8Array.of(33, 0, 0, 0, 1);

    expect(
      decide({ dsos: [dso, dso.slice()], ran: true, unreachable: true })
    ).toBe('PASS');
    expect(
      decide({
        dsos: [dso, Uint8Array.of(33, 0, 0, 0, 2)],
        ran: true,
        unreachable: true
      })
    ).toBe('FAIL');
    expect(
      decide({
        dsos: [Uint8Array.of(36, 0, 0, 0)],
        ran: true,
        unreachable: true
      })
    ).toBe('FAIL');
  });
});

describe('PE reader', () => {
  test('rejects non-PE data', () => {
    expect(readSections(new Uint8Array(128))).toBeInstanceOf(Error);
  });
});
