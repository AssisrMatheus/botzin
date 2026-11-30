import type {
  FinishServices,
  ValidatorStart
} from '@botzin/classic-directory/finish';

import { encode } from '@botzin/codec/msgpack';
import { award } from '@botzin/progression-wasm/award';

/** A service binding (`services` in `wrangler.jsonc`). */
export type Fetcher = { fetch(request: Request): Promise<Response> };

/** The bindings a match report reaches (T-528). */
export type FinishEnv = {
  /** The account worker (`apps/accounts`). */
  ACCOUNTS?: Fetcher;
  /** Shared with the account worker and the validator; authorises the internal routes. */
  ACCOUNTS_SERVICE_SECRET?: string;
  /** The match validator worker (`apps/match-validator`). */
  VALIDATOR?: Fetcher;
};

/** The header that carries the service secret on internal routes (`docs/specs/networking/accounts.md#progression`). */
export const SERVICE_SECRET_HEADER = 'X-Botzin-Service-Secret';

/** Throws unless a service answered 2xx. */
const ok = (response: Response) => {
  if (!response.ok)
    throw new Error(`service answered ${String(response.status)}`);
  return response;
};

/**
 * The report services over the worker's bindings, or `undefined` when one is missing, which makes every report award
 * nothing (ADR 0062 "Offline"). Accounts routes are JSON under `/internal/progression/`; validator routes are
 * MessagePack (`/start`, `/report`, `/void`); both carry the service secret.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const finishServices = (
  env: FinishEnv,
  progression: WebAssembly.Module
): FinishServices | undefined => {
  const {
    ACCOUNTS: accounts,
    ACCOUNTS_SERVICE_SECRET: secret,
    VALIDATOR: validator
  } = env;
  if (!accounts || !validator || !secret) return undefined;
  /** POSTs JSON to an accounts internal route and reads the answer. */
  const progressionRoute = async (route: string, body: unknown) =>
    (await ok(
      await accounts.fetch(
        new Request(`https://accounts.internal/internal/progression/${route}`, {
          body: JSON.stringify(body),
          headers: {
            'content-type': 'application/json',
            [SERVICE_SECRET_HEADER]: secret
          },
          method: 'POST'
        })
      )
    ).json()) as unknown;
  /** POSTs MessagePack to a validator route. */
  const validatorRoute = async (route: string, body: unknown) => {
    ok(
      await validator.fetch(
        new Request(`https://match-validator.internal/${route}`, {
          body: encode(body),
          headers: {
            'content-type': 'application/msgpack',
            [SERVICE_SECRET_HEADER]: secret
          },
          method: 'POST'
        })
      )
    );
  };
  return {
    /** The ADR 0062 table (`@botzin/progression-wasm`). */
    award: (facts, room, botsPerClient, seats) =>
      award(progression, facts, room, botsPerClient, seats),
    /** Accounts `award-pending`. */
    awardPending: async (matchId, endedAt, awards) => {
      await progressionRoute('award-pending', { awards, endedAt, matchId });
    },
    /** Accounts `decay-index`. */
    decayIndex: async (matchId, endedAt, accountIds) => {
      const answer = (await progressionRoute('decay-index', {
        accountIds,
        endedAt,
        matchId
      })) as { decayIndex?: Record<string, number> };
      if (typeof answer.decayIndex !== 'object')
        throw new Error('decay-index answer');
      return answer.decayIndex;
    },
    /** A later seat's replay to the validator. */
    reportValidator: (matchId, seat, replay) =>
      validatorRoute('report', { matchId, replay, seat }),
    /** A fresh validator for the match. */
    startValidator: (start: ValidatorStart) => validatorRoute('start', start),
    /** The awards were not written: the validator rolls back. */
    voidValidator: (matchId) => validatorRoute('void', { matchId })
  };
};
