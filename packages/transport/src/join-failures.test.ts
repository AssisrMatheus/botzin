import { expect, test } from 'bun:test';

import { createJoinFailures } from './join-failures.ts';

test('reports attempted peer failures and ignores callbacks after close', () => {
  const failures = createJoinFailures();
  const peers: string[] = [];
  failures.subscribe((peer) => peers.push(peer));
  failures.report({ peerId: 'opponent' });
  failures.close();
  failures.report({ peerId: 'late' });
  expect(peers).toEqual(['opponent']);
});
