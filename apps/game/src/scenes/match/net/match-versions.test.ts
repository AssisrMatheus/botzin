import { describe, expect, test } from 'bun:test';

import type { Versions } from '../../../engine/versions/versions.ts';

import { judgePeer } from './match-versions.ts';

const LOCAL: Versions = { assets: 'a1', client: 'c1', sim: 's1' };

describe('judgePeer', () => {
  test('equal versions are ok, for the host and for the joiner', () => {
    expect(
      judgePeer({ joining: false, local: LOCAL, peer: { ...LOCAL } })
    ).toEqual({
      kind: 'ok'
    });
    expect(
      judgePeer({ joining: true, local: LOCAL, peer: { ...LOCAL } })
    ).toEqual({
      kind: 'ok'
    });
  });

  test('a peer that declared nothing is refused', () => {
    expect(judgePeer({ joining: true, local: LOCAL, peer: undefined })).toEqual(
      {
        kind: 'refused',
        reason: 'the peer declared no versions in its hello'
      }
    );
  });

  test('a joiner on another client reloads into the peer client, whatever else differs', () => {
    const peer = { assets: 'a2', client: 'c2', sim: 's2' };

    expect(judgePeer({ joining: true, local: LOCAL, peer })).toEqual({
      kind: 'reload',
      required: peer
    });
  });

  test('the host never reloads: another client is a refusal that names it', () => {
    const verdict = judgePeer({
      joining: false,
      local: LOCAL,
      peer: { ...LOCAL, client: 'c2' }
    });

    expect(verdict.kind).toBe('refused');
    expect(verdict.kind === 'refused' && verdict.reason).toContain(
      'differs in client'
    );
  });

  test('the same client with another sim or assets is refused, and every differing version is named', () => {
    const sim = judgePeer({
      joining: true,
      local: LOCAL,
      peer: { ...LOCAL, sim: 's2' }
    });
    const assets = judgePeer({
      joining: true,
      local: LOCAL,
      peer: { ...LOCAL, assets: 'a2' }
    });
    const both = judgePeer({
      joining: true,
      local: LOCAL,
      peer: { ...LOCAL, assets: 'a2', sim: null }
    });

    expect(sim.kind === 'refused' && sim.reason).toContain('differs in sim');
    expect(assets.kind === 'refused' && assets.reason).toContain(
      'differs in assets'
    );
    expect(both.kind === 'refused' && both.reason).toContain(
      'differs in sim, assets'
    );
    expect(both.kind === 'refused' && both.reason).toContain('sim none');
  });
});
