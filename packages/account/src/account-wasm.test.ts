// Bun integration tests for the `@botzin/account` TypeScript WASM bridge.
// spec: docs/specs/networking/accounts.md#credentials

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadAccountWasm } from './index.ts';

const wasmPath = fileURLToPath(
  new URL('../dist/botzin_account.wasm', import.meta.url)
);

describe('@botzin/account WASM bridge', () => {
  test('validates usernames, passwords, and profile field sync rules', async () => {
    const loaded = await loadAccountWasm(readFileSync(wasmPath));

    expect('ok' in loaded && loaded.ok).toBe(true);

    if (!('ok' in loaded)) {
      return;
    }

    expect(loaded.validateUsername('Bot_01-X')).toEqual({
      canonical: 'bot_01-x',
      ok: true
    });
    expect(loaded.validateUsername('ab')).toEqual({
      ok: false,
      reason: 'too-short'
    });
    expect(loaded.validateUsername('thirteen_char')).toEqual({
      ok: false,
      reason: 'too-long'
    });
    expect(loaded.validateUsername('bad name')).toEqual({
      ok: false,
      reason: 'invalid-character'
    });

    expect(loaded.validatePassword('1234567')).toEqual({
      ok: false,
      reason: 'too-short'
    });
    expect(loaded.validatePassword('12345678')).toEqual({ ok: true });
    expect(loaded.validatePassword('áéíóúãõç')).toEqual({ ok: true });
    expect(loaded.validatePassword('x'.repeat(129))).toEqual({
      ok: false,
      reason: 'too-long'
    });

    expect(loaded.validateFieldName('avatar')).toBe(true);
    expect(loaded.validateFieldName('.bad')).toBe(false);
    expect(loaded.isDeviceOnlyField('room')).toBe(true);
    expect(loaded.isDeviceOnlyField('avatar.recovery')).toBe(true);
    expect(loaded.isSyncedField('room')).toBe(false);
    expect(loaded.isSyncedField('avatar.recovery')).toBe(false);
    expect(loaded.isSyncedField('avatar')).toBe(true);

    expect(loaded.validateEmail('Player.One@Example.COM')).toEqual({
      canonical: 'player.one@example.com',
      ok: true
    });
    expect(loaded.validateEmail('bad@localhost')).toEqual({
      ok: false,
      reason: 'invalid-format'
    });
    expect(loaded.validateEmail('bad user@example.com')).toEqual({
      ok: false,
      reason: 'invalid-format'
    });
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    for (const bad of [
      'a@b.co\r\nBcc: x@y.z',
      'a@b.co\n',
      'a\u0000@b.co',
      'a,b@c.de',
      '<a@c.de>',
      '"a"@c.de',
      'a@b@c.de'
    ])
      expect(loaded.validateEmail(bad).ok).toBe(false);
    expect(loaded.validateEmail(`${'a'.repeat(250)}@b.co`)).toEqual({
      ok: false,
      reason: 'too-long'
    });
  });

  test('derives the pinned Argon2id client key consistently across case', async () => {
    const loaded = await loadAccountWasm(readFileSync(wasmPath));

    if (!('ok' in loaded)) {
      throw loaded;
    }

    const lower = loaded.deriveClientKey(
      'player_1',
      'correct horse battery staple'
    );
    const mixed = loaded.deriveClientKey(
      'Player_1',
      'correct horse battery staple'
    );

    expect(lower.ok).toBe(true);
    expect(mixed).toEqual(lower);

    if (lower.ok) {
      expect(lower.key).toHaveLength(43);
      expect(lower.key).toBe('He2hXTgaZtA9MyhF6H8CYN8KouTaNWBhKM0erIIXaM0');
    }
  });
});
