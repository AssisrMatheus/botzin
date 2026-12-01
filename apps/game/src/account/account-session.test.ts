// spec: docs/specs/networking/accounts.md#e-mail-verification
import { expect, test } from 'bun:test';

import type { AccountCore } from './account-core.ts';
import type { SyncStorage } from './profile-sync.ts';

import { createAccountApi } from './account-api.ts';
import { createAccountSession } from './account-session.ts';
import { ACCOUNT_USER_KEY } from './profile-sync.ts';

const ID = '00000000-0000-4000-8000-000000000001';

/** An in-memory storage. */
const memory = (): SyncStorage & { readonly map: Map<string, string> } => {
  const map = new Map<string, string>();
  return {
    /** Reads one value. */
    getItem: (key) => map.get(key) ?? null,
    /** Returns the key at a position. */
    key: (index) => [...map.keys()][index] ?? null,
    /** Counts the values. */
    get length() {
      return map.size;
    },
    map,
    /** Removes one value. */
    removeItem: (key) => {
      map.delete(key);
    },
    /** Stores one value. */
    setItem: (key, value) => {
      map.set(key, value);
    }
  };
};

/** A core that accepts every username and password and any e-mail with an at sign. */
const core: AccountCore = {
  /** Derives a fixed key. */
  deriveKey: () => 'key',
  /** Syncs every field. */
  syncedField: () => true,
  /** Needs an at sign. */
  validEmail: (email) => email.includes('@'),
  /** Accepts all. */
  validPassword: () => true,
  /** Accepts all. */
  validUsername: () => true
};

/** Builds a session over a fetch that answers by route and records the calls. */
const setup = (answers: Record<string, { body: unknown; status: number }>) => {
  const sent: { body: unknown; path: string }[] = [];
  const api = createAccountApi('/api', (input, init) => {
    const path = input.slice('/api/'.length);
    sent.push({
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      path
    });
    const answer = answers[path] ?? { body: { error: 'none' }, status: 404 };
    return Promise.resolve(
      new Response(JSON.stringify(answer.body), {
        headers: { 'content-type': 'application/json' },
        status: answer.status
      })
    );
  });
  const storage = memory();
  let reloads = 0;
  const session = createAccountSession({
    api,
    core,
    initial: { kind: 'guest' },
    profileId: ID,
    /** Counts the page reloads. */
    reload: () => {
      reloads += 1;
    },
    storage
  });
  return {
    /** Reads how many reloads a login or verification asked for. */
    reloads: () => reloads,
    sent,
    session,
    storage
  };
};

test('register sends the e-mail and locale, expects 202, and starts no session', async () => {
  const { reloads, sent, session, storage } = setup({
    register: { body: { username: 'ze' }, status: 202 }
  });
  const outcome = await session.register('ze', 'secret pass', true, {
    email: 'ze@x.io',
    locale: 'br'
  });
  expect(outcome).toEqual({ kind: 'ok' });
  const body = sent.find((call) => call.path === 'register')?.body as Record<
    string,
    unknown
  >;
  expect(body.email).toBe('ze@x.io');
  expect(body.locale).toBe('br');
  expect(session.user()).toBeUndefined();
  expect(storage.getItem(ACCOUNT_USER_KEY)).toBeNull();
  expect(reloads()).toBe(0);
  expect(sent.map((call) => call.path)).toEqual(['register']);
});

test('register refuses an invalid e-mail without a request', async () => {
  const { sent, session } = setup({});
  const outcome = await session.register('ze', 'secret pass', true, {
    email: 'nope',
    locale: 'en'
  });
  expect(outcome).toEqual({ kind: 'failed', reason: 'invalid_email' });
  expect(sent.some((call) => call.path === 'register')).toBe(false);
});

test('login sends the locale and surfaces 403 email_unverified', async () => {
  const { reloads, sent, session } = setup({
    login: { body: { error: 'email_unverified' }, status: 403 }
  });
  const outcome = await session.login('ze', 'secret pass', true, 'br');
  expect(outcome).toEqual({ kind: 'failed', reason: 'unverified' });
  expect(
    (sent.find((call) => call.path === 'login')?.body as { locale: string })
      .locale
  ).toBe('br');
  expect(reloads()).toBe(0);
});

test('verify on 200 does what a login does; 410 is an expired link', async () => {
  const good = setup({
    verify: {
      body: { fields: { nick: 'ze' }, revision: 1, username: 'ze' },
      status: 200
    }
  });
  expect(await good.session.verify('tok')).toEqual({ kind: 'ok' });
  expect(good.storage.getItem(ACCOUNT_USER_KEY)).toBe('ze');
  expect(good.storage.getItem(`botzin.player.v1.${ID}.nick`)).toBe('ze');
  expect(good.reloads()).toBe(1);
  const stale = setup({
    verify: { body: { error: 'verify_expired' }, status: 410 }
  });
  expect(await stale.session.verify('tok')).toEqual({
    kind: 'failed',
    reason: 'expired'
  });
  expect(stale.reloads()).toBe(0);
});
