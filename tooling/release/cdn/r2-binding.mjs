// Wrangler exposes remote R2 bindings through its Node API. The release CLI supplies one checked
// page or batch per JSON line and owns the inventory, preconditions and publication order.
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

const proxy = await getPlatformProxy({
  configPath: fileURLToPath(new URL('./upload.wrangler.json', import.meta.url)),
  persist: false,
  remoteBindings: true
});
const bucket = proxy.env.CONTENT;
try {
  for await (const line of createInterface({
    input: process.stdin,
    crlfDelay: Infinity
  })) {
    try {
      const request = JSON.parse(line);
      let result;
      if (request.operation === 'list') {
        const page = await bucket.list({
          prefix: 'botzin/',
          cursor: request.cursor ?? undefined,
          limit: 1000
        });
        result = {
          Contents: page.objects.map(({ key, size, httpEtag }) => ({
            Key: key,
            Size: size,
            ETag: httpEtag
          })),
          cursor: page.truncated ? page.cursor : null
        };
      } else if (request.operation === 'put') {
        result = await Promise.all(
          request.objects.map(
            async ({ path, key, previous, mime, cache, sha256 }) => {
              const bytes = await readFile(path);
              const object = await bucket.put(key, bytes, {
                onlyIf:
                  previous === null
                    ? { etagDoesNotMatch: '*' }
                    : { etagMatches: previous },
                httpMetadata: { contentType: mime, cacheControl: cache },
                customMetadata: { sha256 },
                sha256
              });
              if (!object)
                throw new Error(`conditional write failed for ${key}`);
              return object.httpEtag;
            }
          )
        );
      } else {
        throw new Error('unknown R2 operation');
      }
      process.stdout.write(`r2:${JSON.stringify({ result })}\n`);
    } catch (error) {
      process.stdout.write(`r2:${JSON.stringify({ error: String(error) })}\n`);
    }
  }
} finally {
  await proxy.dispose();
}
