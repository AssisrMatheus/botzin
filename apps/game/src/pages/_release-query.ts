/** Starts a clean game link on the same client release, dropping gameplay options and credentials. */
export const gameLink = (href: string) => {
  const url = new URL(href);
  const version = url.searchParams.get('version');
  url.hash = '';
  url.search = '';
  if (version !== null) url.searchParams.set('version', version);
  return url;
};
