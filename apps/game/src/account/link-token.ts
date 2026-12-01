// spec: docs/specs/networking/accounts.md#e-mail-verification
/**
 * The account links' fragment tokens. The page reads a token only when it is exactly the 43 base64url characters of
 * 32 random bytes; anything else is ignored and never sent to the service (the token is also never put in the DOM,
 * a navigated URL or a log).
 */

/** 32 random bytes in unpadded base64url. */
const TOKEN = /^[\w-]{43}$/u;

/**
 * Reads one link token from a URL fragment.
 * @param hash the location hash, with or without the leading `#`
 * @param name the fragment key: `verify` or `reset`
 * @returns the token, or undefined when it is absent or not a well-formed token
 */
export const linkToken = (hash: string, name: 'reset' | 'verify') => {
  const token = new URLSearchParams(hash.replace(/^#/u, '')).get(name);
  return token !== null && TOKEN.test(token) ? token : undefined;
};

/**
 * Whether the fragment names a link token key at all (well-formed or not), so the page can drop it from the address.
 * @param hash the location hash
 * @returns true when `verify` or `reset` is present
 */
export const hasLinkFragment = (hash: string) => {
  const params = new URLSearchParams(hash.replace(/^#/u, ''));
  return params.has('verify') || params.has('reset');
};
