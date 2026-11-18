// How the boot check reads a release document (`client.json`, the pinned assets index, `releases.json`): always past
// the HTTP cache (versions.md, "Serving": the mutable files are fetched with `no-cache`, and a stale published-client
// list would clear a record whose client is published, or reload into one that is not), and an HTTP error is a
// failure, never a document.

/** The one `fetch` call the reader makes, passed in so a test can see the request. */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Fetches a JSON document without the HTTP cache's help; rejects on an HTTP error, naming the URL and the status. */
// spec: docs/specs/release/versions.md#serving
export const fetchJson = async (
  url: string,
  fetcher: Fetcher
): Promise<unknown> => {
  const response = await fetcher(url, { cache: 'no-cache' });

  if (!response.ok) {
    throw new Error(`${url}: HTTP ${String(response.status)}`);
  }

  return (await response.json()) as unknown;
};
