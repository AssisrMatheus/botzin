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
      turnstile?: string
    ) =>
      call(
        'login',
        {
          body: JSON.stringify({ key, remember, turnstile, username: name }),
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
    /** Creates an account that starts from `fields`, and logs in. */
    register: (
      name: string,
      key: string,
      remember: boolean,
      fields: AccountFields,
      options: { readonly email?: string; readonly turnstile?: string } = {}
    ) =>
      call(
        'register',
        {
          body: JSON.stringify({
            email: options.email,
            fields,
            key,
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
