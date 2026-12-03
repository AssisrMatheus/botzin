// spec: docs/specs/release/offline.md#serving
/** Serves a single media byte range from a verified full cached representation. */
export const cachedRange = async (
  response: Response,
  range: string
): Promise<Response> => {
  const parts = /^bytes=(\d*)-(\d*)$/iu.exec(range);
  if (!parts || (!parts[1] && !parts[2])) return response;
  const body = await response.blob();
  const start = parts[1]
    ? Number(parts[1])
    : Math.max(0, body.size - Number(parts[2]));
  const end =
    parts[1] && parts[2]
      ? Math.min(Number(parts[2]), body.size - 1)
      : body.size - 1;
  const headers = new Headers(response.headers);
  headers.set('accept-ranges', 'bytes');
  if (start > end || start >= body.size) {
    headers.set('content-range', `bytes */${String(body.size)}`);
    headers.set('content-length', '0');
    return new Response(null, { headers, status: 416 });
  }
  headers.set(
    'content-range',
    `bytes ${String(start)}-${String(end)}/${String(body.size)}`
  );
  headers.set('content-length', String(end - start + 1));
  return new Response(body.slice(start, end + 1), { headers, status: 206 });
};
