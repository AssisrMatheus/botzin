# T-416: Icon atlas build step in `asset-pack`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `cargo test -p botzin-asset-pack atlas` passes (packing, manifest, member-to-source check), `cargo clippy -p botzin-asset-pack --all-targets` is clean, and one `asset-pack atlas --out work/t-416/out` run prints `PASS`, writes `general` and `weapons` under `client/ui/atlas/` with every manifest member present, and writes the same bytes when run twice; each atlas image viewed once ([`../../architecture/validation.md`](../../architecture/validation.md))
- **Attempts:** 1/3
- **Depends on:** T-409
- **Parent:** T-403

## Objective

`asset-pack atlas` reads `packages/design-system/src/atlases.json` and the original source images, crops, keys out and packs each atlas into one lossless WebP with its `{ size, cells }` manifest under `client/ui/atlas/` of the pack output.

## Done when

- [x] The step reads the manifest, resolves every member to a source image (language copy, then `work/assets`) and fails naming the member when a source is missing or a crop leaves its image (`atlas_step_fails_*`, `cargo test` 9 atlas tests pass).
- [x] Both atlases are written as lossless WebP plus JSON, every cell decoded back and compared pixel for pixel (`PASS asset-pack atlas: 2 atlases, 82 icons`, `work/t-416/run1.txt`).
- [x] Same inputs give the same bytes (`diff -r` of two runs: identical; unit test `atlas_step_writes_both_atlases_twice_with_the_same_bytes`).
- [x] Rustdoc on every item, clippy clean, tests for packing and manifest.
- [x] Docs updated: `tooling/index.md`, `tooling/asset-pack/README.md`, `asset-bundles.md`, `design-system.md#icon-atlases`.

## Notes / evidence

- Output: `general.webp` 64x40 (5 icons), `weapons.webp` 512x177 (77 icons), 1-px transparent gutter, shelf packing tallest first then name; widths are powers of two.
- Viewed once (`work/t-416/general-view.png`, `weapons-view.png`, magenta behind transparency): general holds the stopwatch, score separator, two 7x7 aim icons (keyed out to transparent) and the 32x32 lag icon, which sits on a **lime** field with a red glyph (`keyOut: null` in the manifest, so it is kept); weapons holds 30 crosshairs and the idle (black field) and mounted (lime field) weapon pictures.
- If the owner picks "key the weapon picture out of its field" (T-409 Questions): set `keyOut` for the `idle` and `mounted` patterns in `atlases.json` (black `#000000` and the lime) and rerun; no code changes. Caveat: an exact-colour key leaves the glow's blended pixels on the field colour (the inexactness the question names).
- Not done here (outside scope): the dev server route serving `work/converted/client/ui/atlas/` (`apps/game/astro.config.mjs`), and the `ui/atlases` release bundle.

## Questions

None new. Weapon field question stays with T-409.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-19)

- Approach: new `tooling/asset-pack/src/atlas.rs` plus `encode_rgba_lossless`, `atlas` CLI command; reuses the HUD step's source lookup.
- Result: PASS. 9 atlas tests, clippy clean, real run writes both atlases, byte-identical on rerun.
- Evidence: `work/t-416/run1.txt`, `work/t-416/out/client/ui/atlas/`.
- Next: app-side route and the release bundle.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (`PASS asset-pack atlas: 2 atlases, 82 icons`, 9 atlas tests, clippy clean; above); milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
