# Upload an export to R2

Run this on the asset workstation after `export-cdn` has produced the complete local export. Each public file keeps its relative path under the `botzin/` key prefix of the `botzin-game-content` private bucket. The public game asset base is `https://assets.assisr.com/botzin/assets`; its read-only Worker serves authorized game requests through an R2 binding. The bucket has no public R2 URL. For example, a file under `assets/<version>/` is available at `PUBLIC_ASSETS_BASE_URL/<version>/`. Uploading reuses the dated versions in the export.

## Publish

Use the workstation's existing Wrangler login. On a new workstation, install workspace dependencies with `pnpm install`, then run `pnpm --filter @botzin/release exec wrangler login` with an account that can write to the private content bucket. The publisher opens Wrangler’s remote R2 binding for the duration of the command. [Wrangler remote bindings](https://developers.cloudflare.com/workers/development-testing/bindings-per-env/)

From the repository root, run:

```sh
pnpm --filter @botzin/release start upload-r2 --root work/cdn-upload/botzin
```

The command hashes the local files and checks their sizes and single-part ETags against R2. It uploads missing immutable objects with the matching MIME type, cache policy, R2-verified SHA-256 and matching object metadata. An existing dated key with different bytes stops publication. A second bucket listing checks all immutable objects before the simulation channel pointers advance. Channel writes use the ETag observed at the start of the run. A retry rechecks the bucket and skips completed files. Retained versions already in the bucket stay available. [Conditional writes](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#conditional-operations)

## One file with Wrangler

For a known new key in an unpublished dated export, the installed Wrangler CLI can upload a file using the workstation's Cloudflare login. Supply its actual local path and dated key in place of the example values.

```sh
pnpm --filter @botzin/classic-directory-worker exec wrangler r2 object put "botzin-game-content/botzin/assets/<version>/<texture>.ktx2" --file "<local-file>.ktx2" --content-type image/ktx2 --cache-control "public, max-age=31536000, immutable" --remote
```

For a GLB use `model/gltf-binary`. Use the bulk publisher for collision detection, verification and channel updates. [Wrangler object commands](https://developers.cloudflare.com/r2/reference/wrangler-commands/#r2-object-put)
