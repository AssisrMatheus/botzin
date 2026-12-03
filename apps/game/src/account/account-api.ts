// spec: docs/specs/networking/accounts.md#routes
/**
 * The account service's HTTP client: the shell's I/O half of the optional accounts (INV-STRUCTURE-005). Every call
 * answers a value, never throws: `offline` covers a missing service, a network failure, a timeout and a reply that is
 * not the service's JSON, so the game keeps working without it (INV-PLATFORM-004).
 */

/** A profile as the account stores it: field name to stored string. */
export type AccountFields = Readonly<Record<string, string>>;

/** One answer of the account service. */
export type AccountResult<T> =
  | { readonly code: string; readonly kind: 'error'; readonly status: number }
  | { readonly kind: 'offline' }
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'throttled'; readonly retryAfter: number }
  | { readonly kind: 'unauthorized' };

/** The fetch this client uses (the page's, or a stub in tests). */
type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Default wait for one request before the service counts as offline. */
const TIMEOUT_MS = 8000;

/** Reads a JSON object body, or undefined when the body is not one. */
const jsonObject = async (response: Response) => {
  try {
    const body: unknown = await response.json();
    return body && typeof body === 'object'
      ? (body as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** One row of the ranking page. */
export type RankingEntry = {
  readonly level: number;
  readonly losses?: number;
  readonly matches?: number;
  readonly patent: number;
  readonly points: number;
  readonly position: number;
  readonly username: string;
  readonly wins?: number;
};

/** One page of the ranking. */
export type RankingPage = {
  readonly entries: readonly RankingEntry[];
  readonly offset: number;
  readonly pageSize: number;
  readonly total: number;
  /** Present on a `?around=me` answer for a ranked account. */
  readonly viewer?: RankingViewer;
};

/** The signed-in account's own place in the ranking (`?around=me`). */
export type RankingViewer = {
  /** Zero-based row in the whole ranking. */
  readonly index: number;
  readonly level: number;
  /** The next patente badge and the committed points where it starts; null at the top badge. */
  readonly nextPatent: null | {
    readonly patent: number;
    readonly points: number;
  };
  readonly patent: number;
  readonly points: number;
  readonly position: number;
  readonly username: string;
};

/**
 * An account's standing (ADR 0062): committed points and credits (the only values ranking, badge, level and the room
 * gate read), the awards still waiting for their re-simulation, the patente badge (1..9), the room level (1..3) and the
 * ranking position (`null` before the first committed match).
 */
export type Standing = {
  readonly credits: number;
  readonly level: number;
  readonly patent: number;
  readonly pendingCredits: number;
  readonly pendingPoints: number;
  readonly points: number;
  readonly rank: null | number;
  /** Ranked accounts in all (InfoGui's `TotalRK`); 0 when an older service leaves it out. */
  readonly total: number;
};

/** Reads a finite integer, else undefined. */
const integer = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) ? value : undefined;

/**
 * Reads a `Standing` body; any missing or malformed number makes the whole answer unusable.
 * @param body the parsed JSON body
 * @returns the standing, or undefined
 */
export const standing = (
  body: Record<string, unknown>
): Standing | undefined => {
  const points = integer(body.points);
  const credits = integer(body.credits);
  const pendingPoints = integer(body.pendingPoints);
  const pendingCredits = integer(body.pendingCredits);
  const patent = integer(body.patent);
  const level = integer(body.level);
  const rank = body.rank === null ? null : integer(body.rank);
  const total = body.total === undefined ? 0 : integer(body.total);
  if (
    points === undefined ||
    credits === undefined ||
    pendingPoints === undefined ||
    pendingCredits === undefined ||
    patent === undefined ||
    level === undefined ||
    rank === undefined ||
    total === undefined
  )
    return undefined;
  return {
    credits,
    level,
    patent,
    pendingCredits,
    pendingPoints,
    points,
    rank,
    total
  };
};

/** Reads the `viewer` block of an `?around=me` answer; a malformed one reads as absent. */
const rankingViewer = (raw: unknown): RankingViewer | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const row = raw as Record<string, unknown>;
  const index = integer(row.index);
  const position = integer(row.position);
  const points = integer(row.points);
  const patent = integer(row.patent);
  const level = integer(row.level);
  if (
    index === undefined ||
    position === undefined ||
    points === undefined ||
    patent === undefined ||
    level === undefined ||
    typeof row.username !== 'string'
  )
    return undefined;
  const next = row.nextPatent;
  let nextPatent: RankingViewer['nextPatent'] = null;
  if (next && typeof next === 'object') {
    const step = next as Record<string, unknown>;
    const nextBadge = integer(step.patent);
    const nextPoints = integer(step.points);
    if (nextBadge !== undefined && nextPoints !== undefined)
      nextPatent = { patent: nextBadge, points: nextPoints };
  }
  return {
    index,
    level,
    nextPatent,
    patent,
    points,
    position,
    username: row.username
  };
};

/** Reads a `RankingPage` body, dropping malformed rows. */
const rankingPage = (
  body: Record<string, unknown>
): RankingPage | undefined => {
  const offset = integer(body.offset);
  const pageSize = integer(body.pageSize);
  const total = integer(body.total);
  if (
    offset === undefined ||
    pageSize === undefined ||
    total === undefined ||
    !Array.isArray(body.entries)
  )
    return undefined;
  const entries = body.entries.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return [];
    const row = raw as Record<string, unknown>;
    const position = integer(row.position);
    const points = integer(row.points);
    const patent = integer(row.patent);
    const level = integer(row.level);
    return position === undefined ||
      points === undefined ||
      patent === undefined ||
      level === undefined ||
      typeof row.username !== 'string'
      ? []
      : [
          {
            level,
            losses: integer(row.losses),
            matches: integer(row.matches),
            patent,
            points,
            position,
            username: row.username,
            wins: integer(row.wins)
          }
        ];
  });
  const viewer = rankingViewer(body.viewer);
  return viewer
    ? { entries, offset, pageSize, total, viewer }
    : { entries, offset, pageSize, total };
};

/** Keeps only string values of a `fields` object. */
const toFields = (value: unknown): AccountFields =>
  value && typeof value === 'object'
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      )
    : {};

/**
 * Creates the client for the routes under `base` (`/api/account` on the game's own origin by default).
 * @param base the routes' path or URL, without a trailing slash
 * @param fetcher the fetch to use
 * @returns one function per route
 */
export const createAccountApi = (
  base = '/api/account',
  fetcher: Fetch = (input, init) => fetch(input, init)
) => {
  /** Runs one request and sorts its answer. */
  const call = async <T>(
    path: string,
    init: RequestInit & { timeoutMs?: number },
    read: (body: Record<string, unknown>) => T | undefined
  ): Promise<AccountResult<T>> => {
    let response: Response;
    try {
      response = await fetcher(`${base}/${path}`, {
        ...init,
        credentials: 'same-origin',
        headers: init.body ? { 'content-type': 'application/json' } : undefined,
        signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS)
      });
    } catch {
      return { kind: 'offline' };
    }
    if (!response.headers.get('content-type')?.includes('application/json'))
      return response.status === 204
        ? ({ kind: 'ok', value: read({}) } as AccountResult<T>)
        : { kind: 'offline' };
    const body = await jsonObject(response);
    if (!body) return { kind: 'offline' };
    if (response.status === 401) return { kind: 'unauthorized' };
    if (response.status === 429)
      return {
        kind: 'throttled',
        retryAfter: typeof body.retryAfter === 'number' ? body.retryAfter : 60
      };
    if (!response.ok)
      return {
        code: typeof body.error === 'string' ? body.error : 'unknown',
        kind: 'error',
        status: response.status
      };
    const value = read(body);
    return value === undefined ? { kind: 'offline' } : { kind: 'ok', value };
  };
  /** Reads `{ username }`. */
  const username = (body: Record<string, unknown>) =>
    typeof body.username === 'string' ? body.username : undefined;
  /** Reads `{ fields, revision }`. */
  const profile = (body: Record<string, unknown>) => ({
    fields: toFields(body.fields),
    revision: typeof body.revision === 'number' ? body.revision : 0
  });
  return {
    // spec: docs/specs/networking/accounts.md#password-reset
    /** Asks for a reset e-mail; the answer never says whether the account exists. */
    forgot: (name: string, locale: string, turnstile?: string) =>
      call(
        'forgot',
        {
          body: JSON.stringify({ locale, turnstile, username: name }),
          method: 'POST'
        },
        () => true
      ),
    /** Whether the service answers at all. */
    health: (timeoutMs?: number) =>
      call('health', { method: 'GET', timeoutMs }, (body) =>
        body.ok === true ? true : undefined
      ),
    /** Logs in and returns the account's whole profile. */
    login: (
      name: string,
      key: string,
      remember: boolean,
      locale: string,
      turnstile?: string
    ) =>
      call(
        'login',
        {
          body: JSON.stringify({
            key,
            locale,
            remember,
            turnstile,
            username: name
          }),
          method: 'POST'
        },
        (body) => {
          const user = username(body);
          return user === undefined ? undefined : { ...profile(body), user };
        }
      ),
    /** Ends this browser's session. */
    logout: () => call('logout', { method: 'POST' }, () => true),
    /** Sends changed fields (`set`) and removed ones (`remove`). */
    patchProfile: (
      set: AccountFields,
      remove: readonly string[],
      timeoutMs?: number
    ) =>
      call(
        'profile',
        { body: JSON.stringify({ remove, set }), method: 'PATCH', timeoutMs },
        (body) => (typeof body.revision === 'number' ? body.revision : 0)
      ),
    /** Reads the account's whole profile. */
    profile: (timeoutMs?: number) =>
      call('profile', { method: 'GET', timeoutMs }, profile),
    // spec: docs/specs/networking/accounts.md#progression
    /** Reads the account's committed standing and its pending awards (ADR 0062). */
    progression: (timeoutMs?: number) =>
      call('progression', { method: 'GET', timeoutMs }, standing),
    /** Reads one page of the live ranking of committed points (ADR 0062). */
    ranking: (offset = 0, timeoutMs?: number) =>
      call(
        `ranking?offset=${String(Math.max(0, Math.trunc(offset)))}`,
        { method: 'GET', timeoutMs },
        rankingPage
      ),
    /** Reads the page that holds the signed-in account, with its own place (`?around=me`). */
    rankingAround: (timeoutMs?: number) =>
      call('ranking?around=me', { method: 'GET', timeoutMs }, rankingPage),
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    /** Creates an unverified account that starts from `fields`; the service answers 202 and mails the link. */
    register: (
      name: string,
      key: string,
      remember: boolean,
      fields: AccountFields,
      options: {
        readonly email: string;
        readonly locale: string;
        readonly turnstile?: string;
      }
    ) =>
      call(
        'register',
        {
          body: JSON.stringify({
            email: options.email,
            fields,
            key,
            locale: options.locale,
            remember,
            turnstile: options.turnstile,
            username: name
          }),
          method: 'POST'
        },
        username
      ),
    /** Sets the new key for the account a reset link names. */
    reset: (token: string, key: string) =>
      call(
        'reset',
        { body: JSON.stringify({ key, token }), method: 'POST' },
        () => true
      ),
    /** Reads which username a reset link is for (the new key's salt needs it). */
    resetCheck: (token: string) =>
      call(
        'reset/check',
        { body: JSON.stringify({ token }), method: 'POST' },
        username
      ),
    /** Sets or clears the logged-in account's e-mail. */
    setEmail: (email: null | string) =>
      call(
        'email',
        { body: JSON.stringify({ email }), method: 'PUT' },
        () => true
      ),
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    /** Marks the account a verification link names as verified and logs in, as `login` does. */
    verify: (token: string) =>
      call(
        'verify',
        { body: JSON.stringify({ token }), method: 'POST' },
        (body) => {
          const user = username(body);
          return user === undefined ? undefined : { ...profile(body), user };
        }
      )
  };
};

/** The account client every shell module shares. */
export type AccountApi = ReturnType<typeof createAccountApi>;

/** The base of the account routes: `PUBLIC_BOTZIN_ACCOUNTS_URL`, else `/api/account` on the game's origin. */
export const accountBase = () => {
  const configured = import.meta.env.PUBLIC_BOTZIN_ACCOUNTS_URL;
  return typeof configured === 'string' && configured !== ''
    ? configured.replace(/\/+$/u, '')
    : '/api/account';
};
