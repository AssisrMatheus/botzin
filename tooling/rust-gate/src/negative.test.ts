import { describe, expect, test } from 'bun:test';

import { FAULTS } from './faults.ts';
import { GATES } from './gates.ts';
import { rewriteMembers } from './negative.ts';

describe('rewriteMembers', () => {
  test('replaces a multi-line members list with the one crate', () => {
    const toml =
      '[workspace]\nmembers = [\n  "packages/a",\n  "packages/b",\n]\nresolver = "3"\n';

    expect(rewriteMembers(toml, 'packages/b')).toBe(
      '[workspace]\nmembers = ["packages/b"]\nresolver = "3"\n'
    );
  });

  test('restricts default members too', () => {
    const toml =
      '[workspace]\nmembers = ["packages/a", "packages/b"]\ndefault-members = ["packages/a"]\n';
    expect(rewriteMembers(toml, 'packages/b')).toBe(
      '[workspace]\nmembers = ["packages/b"]\ndefault-members = ["packages/b"]\n'
    );
  });
});

describe('FAULTS', () => {
  test('covers every rule the T-023 oracle names, each against an existing gate', () => {
    const names = FAULTS.map((fault) => fault.name);

    expect(names).toEqual([
      'undocumented public item',
      'undocumented private item',
      'misformatted file',
      'clippy warning',
      'allow attribute',
      'unsafe block without SAFETY comment',
      'crate with no declared licence',
      'unused dependency'
    ]);

    for (const fault of FAULTS) {
      for (const expectation of fault.expect) {
        expect(Object.hasOwn(GATES, expectation.gate)).toBe(true);
      }
    }
  });
});
