# Upload an export to R2

Run this on the asset workstation after `export-cdn` has produced the complete local export. Each public file keeps its relative path under the `botzin/` key prefix of the `botzin-game-content` private bucket. The public game asset base is `https://assets.assisr.com/botzin/assets`; its read-only Worker serves authorized game requests through an R2 binding. The bucket has no public R2 URL. For example, a file under `assets/<version>/` is available at `PUBLIC_ASSETS_BASE_URL/<version>/`. Uploading reuses the dated versions in the export.

## Publish

Install the AWS CLI with support for conditional `s3api put-object` writes. Set `CLOUDFLARE_ACCOUNT_ID` and configure an AWS CLI profile or the standard `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables using a local R2 Object Read & Write credential for this bucket. [R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/)

From the repository root, run:

```sh
pnpm --filter @botzin/release start upload-r2 --root work/cdn-upload/botzin
```

The command hashes the local files and checks their sizes and single-part ETags against R2. It uploads missing immutable objects with the matching MIME type, cache policy, Content-MD5 and SHA-256 metadata. An existing dated key with different bytes stops publication. A second bucket listing checks all immutable objects before the simulation channel pointers advance. Channel writes use the ETag observed at the start of the run. A retry rechecks the bucket and skips completed files. Retained versions already in the bucket stay available. [Conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)

## One file with Wrangler

For a known new key in an unpublished dated export, the installed Wrangler CLI can upload a file using the workstation's Cloudflare login. Supply its actual local path and dated key in place of the example values.

```sh
pnpm --filter @botzin/classic-directory-worker exec wrangler r2 object put "botzin-game-content/botzin/assets/<version>/<texture>.ktx2" --file "<local-file>.ktx2" --content-type image/ktx2 --cache-control "public, max-age=31536000, immutable" --remote
```

For a GLB use `model/gltf-binary`. Use the bulk publisher for collision detection, verification and channel updates. [Wrangler object commands](https://developers.cloudflare.com/r2/reference/wrangler-commands/#r2-object-put)
