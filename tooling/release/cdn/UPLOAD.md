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

## Account e-mail artwork

Mail clients fetch images with no `Origin`, `Referer` or fetch metadata, so the read-only Worker serves exactly four public, immutable keys, `botzin/email/<hash>/{logo,mascot,backdrop,steel}.png`, to bare GET and HEAD (`<hash>` is 16 lowercase hex digits). Everything else under `botzin/` stays private. The account worker builds the URLs as `<PUBLIC_ASSETS_BASE_URL minus /assets>/email/<hash>/<name>`.

The pictures are cropped from the original login art by `apps/accounts/build.rs`, so they exist only where `originals/` is checked out, never in CI. After a crop change, on the workstation:

1. `cargo check -p botzin-accounts` (the script writes `email-*.png` and `email-version.txt` under that crate's build `OUT_DIR`; read it with `cargo check -p botzin-accounts --message-format json`).
2. Put each with `wrangler r2 object put "botzin-game-content/botzin/email/<hash>/<name>.png" --file <file> --content-type image/png --cache-control "public, max-age=31536000, immutable" --remote`. For a complete export, stage the files at `email/<hash>/<name>.png` and run `upload-r2` as above.
3. Read each object back (`wrangler r2 object get ... --remote --file <out>`) and compare it with the local file, then pin the hash in `apps/accounts/email-art-version.txt`.
