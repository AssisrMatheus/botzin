import { decode } from '@botzin/codec/msgpack';

import type { ValidatorEnv } from './match-validator.ts';

export { MatchValidator } from './match-validator.ts';

/**
 * The match validator worker (T-528): reached only over the classic directory's `VALIDATOR` service binding
 * (`workers_dev: false`, no route). Each request carries the service secret and a MessagePack body with the match id;
 * it goes to that match's `MatchValidator` Durable Object.
 */
// spec: docs/specs/networking/match-validator.md#routes

/** The Durable Object namespace surface used here. */
type Namespace = {
  get(id: unknown): { fetch(request: Request): Promise<Response> };
  idFromName(name: string): unknown;
};

/** Whether `given` equals `expected`, compared in constant time over their SHA-256 digests. */
const sameSecret = async (given: string, expected: string) => {
  /** SHA-256 of a text. */
  const digest = async (text: string) =>
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    );
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let difference = 0;
  for (const [index, byte] of a.entries()) difference |= byte ^ (b[index] ?? 0);
  return difference === 0;
};

/** The match id of a MessagePack body. */
const matchIdOf = async (request: Request) => {
  const decoded = decode(new Uint8Array(await request.clone().arrayBuffer()));
  if (decoded instanceof Error) return null;
  const matchId = (decoded.value as null | { matchId?: unknown })?.matchId;
  return typeof matchId === 'string' && /^[A-Za-z0-9._-]{1,64}$/u.test(matchId)
    ? matchId
    : null;
};

export default {
  /** Checks the secret and forwards `/start`, `/report` and `/void` to the match's validator. */
  async fetch(
    request: Request,
    env: ValidatorEnv & { MATCH_VALIDATOR: Namespace }
  ) {
    const secret = env.ACCOUNTS_SERVICE_SECRET;
    if (!secret) return new Response('internal_disabled', { status: 503 });
    if (
      !(await sameSecret(
        request.headers.get('X-Botzin-Service-Secret') ?? '',
        secret
      ))
    )
      return new Response('unauthorized', { status: 401 });
    const path = new URL(request.url).pathname;
    if (
      request.method !== 'POST' ||
      !['/report', '/start', '/void'].includes(path)
    )
      return new Response('not_found', { status: 404 });
    const matchId = await matchIdOf(request);
    if (!matchId) return new Response('invalid_request', { status: 400 });
    return env.MATCH_VALIDATOR.get(
      env.MATCH_VALIDATOR.idFromName(matchId)
    ).fetch(request);
  }
};
