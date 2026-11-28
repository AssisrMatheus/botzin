// spec: docs/specs/networking/accounts.md#bot-protection
/**
 * Cloudflare Turnstile for the account forms: I/O only (INV-STRUCTURE-005). Managed mode with
 * `appearance: "interaction-only"` keeps the widget hidden until Cloudflare asks the player for an interaction. A page
 * built without `PUBLIC_BOTZIN_TURNSTILE_SITE_KEY` and `PUBLIC_BOTZIN_TURNSTILE_SCRIPT` loads nothing and sends no token.
 */

/** The `window.turnstile` surface the page uses. */
type TurnstileApi = {
  readonly remove: (widget: string) => void;
  readonly render: (
    element: HTMLElement,
    options: Readonly<Record<string, unknown>>
  ) => string;
  readonly reset: (widget: string) => void;
};

/** The action the worker expects in the verified token. */
const ACTION = 'botzin-account';
/** How long a submit waits for a token (an interaction may be on screen). */
const TOKEN_WAIT_MS = 30_000;
/** Cloudflare's script, configured beside the site key (`PUBLIC_BOTZIN_TURNSTILE_SCRIPT`), never hard-coded. */
const scriptUrl = () => {
  const url = import.meta.env.PUBLIC_BOTZIN_TURNSTILE_SCRIPT;
  return typeof url === 'string' && url !== '' ? url : undefined;
};

let loading: Promise<TurnstileApi | undefined> | undefined;

/** The public site key, or undefined when the build has none. */
export const turnstileSiteKey = () => {
  const key = import.meta.env.PUBLIC_BOTZIN_TURNSTILE_SITE_KEY;
  return typeof key === 'string' && key !== '' && scriptUrl() !== undefined
    ? key
    : undefined;
};

/** Loads Cloudflare's script once; resolves undefined when it cannot load. */
const loadApi = () =>
  (loading ??= new Promise((resolve) => {
    /** Hands back the loaded API. */
    const ready = () => {
      resolve(Reflect.get(window, 'turnstile') as TurnstileApi | undefined);
    };
    if (Reflect.get(window, 'turnstile')) {
      ready();
      return;
    }
    const script = document.createElement('script');
    script.src = scriptUrl() ?? '';
    script.async = true;
    script.addEventListener('load', ready, { once: true });
    script.addEventListener(
      'error',
      () => {
        loading = undefined;
        resolve(undefined);
      },
      { once: true }
    );
    document.head.append(script);
  }));

/**
 * Mounts one widget into `element` and keeps its latest token.
 * @param element the login screen's captcha slot
 * @param locale the page language, for the widget's own text
 * @returns `token()` waits for a fresh token (undefined without a site key or when the check fails), `reset()` asks
 *   for a new one after each attempt, `dispose()` removes the widget
 */
export const mountTurnstile = (element: HTMLElement, locale: string) => {
  const sitekey = turnstileSiteKey();
  let widget: string | undefined;
  let api: TurnstileApi | undefined;
  let current: string | undefined;
  let waiting: ((token: string | undefined) => void)[] = [];
  let disposed = false;
  /** Hands the token (or its absence) to every waiting submit. */
  const settle = (token: string | undefined) => {
    current = token;
    const waiters = waiting;
    waiting = [];
    for (const resolve of waiters) resolve(token);
  };
  if (sitekey)
    void loadApi().then((loaded) => {
      if (disposed) return;
      api = loaded;
      if (!loaded) {
        settle(undefined);
        return;
      }
      widget = loaded.render(element, {
        action: ACTION,
        appearance: 'interaction-only',
        /** Keeps the token Cloudflare issued. */
        callback: (token: string) => {
          settle(token);
        },
        /** Gives up on this token: the request goes without one. */
        'error-callback': () => {
          settle(undefined);
        },
        /** Drops an expired token. */
        'expired-callback': () => {
          current = undefined;
        },
        language: locale === 'pt-BR' ? 'pt-br' : 'en',
        sitekey,
        size: 'compact'
      });
    });
  return {
    /** Removes the widget when the screen closes. */
    dispose: () => {
      disposed = true;
      if (api && widget !== undefined) api.remove(widget);
      settle(undefined);
    },
    /** Asks for a new token after one was spent. */
    reset: () => {
      current = undefined;
      if (api && widget !== undefined) api.reset(widget);
    },
    /** The current token, or the next one within the wait. */
    token: (): Promise<string | undefined> => {
      if (!sitekey) return Promise.resolve(undefined);
      if (current !== undefined) return Promise.resolve(current);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiting = waiting.filter((entry) => entry !== done);
          resolve(undefined);
        }, TOKEN_WAIT_MS);
        /** Resolves once, clearing the timer. */
        const done = (token: string | undefined) => {
          clearTimeout(timer);
          resolve(token);
        };
        waiting.push(done);
      });
    }
  };
};

/** One mounted widget. */
export type Turnstile = ReturnType<typeof mountTurnstile>;
