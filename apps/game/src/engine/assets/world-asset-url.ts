/** Looks up a world asset's pack path when the scene reads a released bundle. */
export type WorldAssetUrl = (path: string) => string | undefined;

/** Resolves a required pack path and reports absent inputs before a loader starts. */
export const requireWorldAsset = (url: WorldAssetUrl, path: string) => {
  const resolved = url(path);
  if (resolved === undefined) throw new Error(`Missing lobby asset: ${path}`);
  return resolved;
};

/** Reads bytes for a world loader that needs access to the source data. */
export const fetchWorldAsset = async (url: string, signal?: AbortSignal) => {
  const response = await fetch(
    url,
    signal === undefined ? undefined : { signal }
  );
  if (!response.ok)
    throw new Error(`${url} returned ${String(response.status)}`);
  return response;
};
