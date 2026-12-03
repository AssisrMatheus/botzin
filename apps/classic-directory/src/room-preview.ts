// spec: docs/specs/ui/classic-menu.md#lobby-invites

/** Filenames in the published menu-missions bundle. No path components are accepted. */
export const bannerFile = /^[a-z0-9][a-z0-9_]{0,63}\.png$/u;

/** Read-only operations on the published game content bucket. */
export type BannerBucket = {
  get(
    key: string
  ): Promise<null | { body: ReadableStream<Uint8Array>; size: number }>;
  head(key: string): Promise<null | { size: number }>;
};

/** Serves only immutable mission preview PNGs to link crawlers without browser credentials. */
export const roomPreview = async (request: Request, bucket?: BannerBucket) => {
  const match =
    /^\/room-preview\/(\d{4}-\d{1,2}-\d{1,2}-\d{1,2}\.\d{1,2}\.\d{1,2})\/([^/]+)$/u.exec(
      new URL(request.url).pathname
    );
  const version = match?.[1];
  const file = match?.[2];
  if (!bucket || !version || !file || !bannerFile.test(file))
    return new Response(null, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response(null, { headers: { Allow: 'GET, HEAD' }, status: 405 });
  const key = `botzin/assets/${version}/game/files/menu-missions/${file}`;
  const object: null | { body?: ReadableStream<Uint8Array>; size: number } =
    request.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key);
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body ?? null, {
    headers: {
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Length': String(object.size),
      'Content-Type': 'image/png'
    }
  });
};
