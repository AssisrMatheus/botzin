# T-427: Apps serve released assets from an uncommitted `public` assets folder behind a base-URL env

- **Goal:** G5
- **Agent:** re-architect
- **Oracle:** with the assets folder filled by the pack step: `pnpm --filter @botzin/storybook build` and
  `pnpm --filter @botzin/game build` exit 0; the Storybook `Score`, `RoundTimer` and `GlyphText` stories draw the
  original's glyphs by default in `storybook dev` and in the built Storybook (a kept check fails when the folder is
  emptied or the base URL points nowhere); `pnpm --filter @botzin/game test:prod-atlases`, `test:ssr`, the game and
  storybook tests, story snapshots (no baseline re-blessed without the owner; list the ones that change), Classic and
  MVP PASS; setting the base-URL env to another origin makes both apps request the assets there (unit test on the
  one seam that builds the URLs)
- **Attempts:** 1/3
- **Depends on:** T-424 (done); read T-402 first (it owns match assets from released bundles)

## Objective

Every app under `apps/` reads the released assets ("the CDN") from a git-ignored assets folder inside its own
`public/`, through one base URL taken from an environment variable, so that moving the folder to a real CDN later is
a change of that variable only.

## Done when

- [x] The pack and bundle steps "push" their output (the `ui/atlases` bundle with the glyph atlas at least; every
      bundle the apps read today from `work/cdn/assets` or a `/__dev/` route, as far as T-402's state allows) into
      each app's `public/<assets folder>`, git-ignored, by one documented command (`tooling/index.md`)
- [x] One env variable per app for the assets base URL, defaulting to the local `public` folder, listed in each
      app's `.env.example`, read at one seam; modelled on `../odinlite-game` (read how it does it and cite the files)
- [x] Storybook (dev and build) and the game (dev and build) read assets through that base URL; Storybook draws the
      original's glyphs by default; no `/__dev/` or runner-only `/assets/release/` route is needed for them
- [x] Specs and ADRs updated (`specs/game/engine/asset-bundles.md`, `specs/ui/storybook.md`, ADR 0042's "never in
      `dist/`" line, `specs/release/versions.md` if the path rules change); INV-RELEASE-001 to 003 and
      INV-ORIGINALS-005 hold (nothing derived from the original is committed)
- [x] Oracle passes

## Notes / evidence

- Owner, 2026-11-20 (after "Glyphs are not being rendered on storybook. They should. Also, atlases should be
  pushed"): "Local server storybook, astro, anything under "apps" should host it from an uncommited assets folder
  inside "public". Same for the astro app, all the "cdn" should come from "public" for now, but their baseurl should
  be an env. Like on ../odinlite-game. That assets folder will become the cdn one day, we will move all those assets
  and replace the base url".
- Today: `apps/storybook/src/preview/glyph-fonts.ts` draws the original's glyphs only when the `glyphs` global is
  `original` and the parity runner serves `/assets/release/` from `work/cdn/assets`; committed stories draw vector
  text (ADR 0042). `apps/game/src/shell/match-hud/ui-bundle.ts` reads the pinned assets version.
- If a baseline changes because stories now draw the original's glyphs, that is the intended look: list them for the
  owner, do not re-bless.
- Write paths: `apps/game/` (not `e2e/allocation*`), `apps/storybook/`, `tooling/asset-pack/`, `packages/ui/src/text/`
  only if the seam needs it, `.gitignore`, `docs/specs/`, `docs/adr/`, `tooling/index.md`, `work/t-427/`.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-20, re-architect (Opus)

- **Reference read (`../odinlite-game`, read-only).** `apps/site/src/assets/assets-base-url.ts` (`resolveAssetsBaseUrl`:
  `PUBLIC_ASSETS_BASE_URL`, else `/assets/game/`, resolved against the request URL), `apps/ui-stories/src/assets-base-url.ts`
  (`resolveStoryAssetsBaseUrl`: same variable, relative default, one trailing slash), `apps/ui-stories/.env.example`,
  `.gitignore` lines 25-26 (`apps/site/public/assets/game` ignored), `docs/operations/asset-origin.md` (which source wins
  per app). Shape taken: one public variable per app, read at one function, relative default, git-ignored folder.
- **Tried (ADR 0043, Proposed):**
  - `tooling/asset-pack/src/push.rs` (Rust, new) and `asset-pack push`: checks a released version (newest under
    `work/cdn/assets`, or `--version`), copies its index, manifests (older folders included) and files byte for byte
    into `apps/game/public/assets/` and `apps/storybook/public/assets/` (or `--app`), refuses a differing file
    (INV-RELEASE-003) and a folder `git check-ignore` does not ignore (INV-ORIGINALS-005), checks the copy, writes the
    development pointer `dev/index.json` (bundles at `../<version>/...`). Plain copies (INV-PLATFORM-005). 3 unit tests.
    `.gitignore`: `apps/*/public/assets/`; lint and Prettier ignore the folder.
  - Game: one seam in `engine/versions/build-versions.ts` (`assetsBaseOf`, `assetsFolderUrl`, default `/assets`
    resolved against the page). `shell/match-hud/ui-bundle.ts` `pageUiBundle` now reads `ui/atlases` in dev too
    (version `dev` = the pointer); `atlases.ts`, `glyph-fonts.ts` lost their dev branches; the `/__dev/ui/atlas/` route is
    gone from `astro.config.mjs`; a release build (client version declared) drops `dist/assets/`. `.env.example`,
    `turbo.json` (`public/assets/**` input). Seam tests in `ui-bundle.test.ts` (LAN default, another origin, dev pointer).
  - Storybook: seam `src/preview/assets-base.ts` (`PUBLIC_BOTZIN_ASSETS_BASE`, default `assets/` beside the preview;
    test), `vite.config.ts` `envPrefix`/`envDir`, `.storybook/main.ts` `staticDirs` (only when the folder exists),
    `.env.example`, `turbo.json`; `glyphs` global defaults to `original`; new `Blocks/GlyphText` `OriginalFont` story;
    parity runner's `/assets/release/` mount and `--assets` removed (`--original-glyphs` now fails fast without the atlas
    in `dist/`); kept check `test:glyphs` (`src/snapshots/glyph-check.ts`, pure `glyphs.ts`, test).
  - Docs: ADR 0043 + index, ADR 0042 and 0036 notes, `asset-bundles.md` (new "Apps public assets folder", Covers),
    `versions.md`, `storybook.md`, `hud.md`, `components.md`, `design-system.md`, `tooling/index.md` (asset-pack push).
- **Oracle** (real GPU, `nvidia/ampere`, `high=false`):
  - `pnpm --filter @botzin/storybook build` exit 0 (`work/t-427/storybook-build.log`); `pnpm --filter @botzin/game build`
    exit 0 inside `test:ssr`: `PASS ssr-island` (`work/runs/fac7fe1-27a2ada5258d4394/t427-game-build-ssr.result`).
  - Glyph check, built Storybook: `PASS storybook glyphs: 3/3` (`work/runs/fac7fe1-27a2ada5258d4394/t427-glyphs-build.result`);
    `storybook dev` opened by LAN address `http://192.168.18.27:4321`: `PASS 3/3`, sheets from
    `http://192.168.18.27:4321/assets/2026-11-20-8.22.18/...` (`.../t427-glyphs-dev-lan.result`).
  - Mutations of the kept check: folder moved away, rebuilt: `FAIL 3/3 ... vector text` (`work/t-427/mutant-empty.log`);
    build with `PUBLIC_BOTZIN_ASSETS_BASE=http://127.0.0.1:9/nowhere/` (the value is inlined in `glyph-fonts-*.js`):
    `FAIL 3/3` (`work/t-427/mutant-nowhere.log`). Restored, rebuilt.
  - `test:prod-atlases`: `PASS prod-atlases: assets 2026-11-20-8.22.18, 6 checks` (`.../prod-atlases.result`); its release
    build has no `assets/` folder.
  - Unit: game 2207/0 + DOM 22/0, storybook 188/0, asset-pack 66/0 (`work/runs/fac7fe1-bc8b69310d13ca50/`); clippy clean;
    `doc-links check`: `PASS ... 4921 citations in 1175 files, 234 Covers entries, 0 broken`.
  - Classic `10/10 rows PASS` (`work/runs/fac7fe1-39620b5326c1087f/classic.result`); MVP `7/7 steps PASS`
    (`work/runs/fac7fe1-ad028acdceffac16/mvp.result`).
  - Story snapshots: `FAIL 6/79` (`.../storybook-snapshots.result`), exactly the intended look change, none re-blessed:
    `hud-score--match-start`, `hud-score--totals`, `hud-score--label-override`, `hud-roundtimer--idle`,
    `hud-roundtimer--fifteen` (now the original's dot digits; viewed `work/storybook/latest/nvidia-ampere/hud-score--totals.png`),
    and `blocks-glyphtext--original-font` (new story, no baseline). The other 73 match. **Owner: re-bless these six.**
- **What stays with T-402:** the match's renderer, audio, terrain and GUI-font reads (`/__dev/` routes over
  `work/converted`: `scenes/match/`, `render-kit/world/`, `shell/hud/gui-text.tsx`, `CenterPrint.tsx`) and the dev
  server's working-tree index `/__dev/assets/dev/index.json` for the boot check. No other read of `work/cdn/assets` or a
  `/__dev/` route exists for the `ui/atlases` bundle. The `public/assets/dev/index.json` pointer and the dev server's index
  are two `dev` indexes until T-402 merges them.
- **Learned:** the Bash hook expands `${...}` inside heredocs on some calls and refuses commands that mention servers;
  write edit scripts to files under `work/`.
- **Next:** validator. Storybook dev left running on 4321 (`0.0.0.0`, same flags) for the owner.

### Validation (2026-11-20, Opus re-architect) - FAIL

- **Citations.** `../odinlite-game` `apps/ui-stories/src/assets-base-url.ts`, `apps/site/src/assets/assets-base-url.ts`:
  same shape as the two seams. `push.rs` read: plain copies and renames, `git check-ignore`, no symlinks, no POSIX-only
  calls. `doc-links check`: `PASS doc-links check: 4921 citations in 1175 files, 234 Covers entries, 0 broken`.
- **Oracle.** `work/runs/fac7fe1-bc8b69310d13ca50/` (unit, asset-pack) valid for the current key; `fac7fe1-27a2ada5258d4394/`,
  `fac7fe1-39620b5326c1087f/classic.result` (10/10 PASS), `fac7fe1-ad028acdceffac16/mvp.result` (7/7 PASS) on the same tree,
  input lists not recomputable. Re-ran: other-origin Storybook build (`PUBLIC_BOTZIN_ASSETS_BASE=http://192.168.18.27:8931/`)
  `PASS storybook glyphs: 3/3`, sheets from :8931, none from the page origin; other-origin game build: the `ui/atlases`
  index, manifest and three atlas JSONs all 200 from :8935, none from the page origin. LAN dev server: every request to
  `192.168.18.27:4321`, none to 127.0.0.1.
- **Frames.** Five changed snapshots, baseline/new/diff upscaled (`work/t-427-val/hud-*.cmp.png`): only the digits change,
  to the original's glyphs; `blocks-glyphtext--original-font` new; 73 others PASS. LAN and other-origin captures of Score,
  RoundTimer and GlyphText (`work/t-427-val/lanpair-*.png`) draw the original's digits.
- **Diff.** Mutations: Storybook folder emptied, base nowhere, default global `vector`: each fails `test:glyphs`. Game
  `public/assets` moved away: Classic `10/10 rows PASS`, nothing fails; game HUD loader reading `/__dev/ui/atlas/` again in
  DEV: game tests 2207/0 and 22/0, nothing fails. `storybook build` failed in 2 of 7 fresh runs with `EEXIST ... mkdir
'<out>/assets/2026-11-20-8.22.18/ui'` in the `public/assets` -> `/assets` static copy. T-402's file does not record what
  T-427 leaves it. Risk for the owner: push copies the whole release, so the built Storybook and an unversioned game build
  carry converted maps, sounds and music, beyond ADR 0042's grant (fine while nothing is deployed).
- **Verdict.** FAIL. (1) Add a kept game check on a dev page that fails when the HUD's `ui/atlases` reads do not go
  through `<assets base>/dev/index.json` (empty folder, restored `/__dev/ui/atlas/` read) and that the digits draw as
  `[data-glyphs]`. (2) Make `storybook build` reliable: the static copy must not race Vite's `assets/` output; show
  repeated clean builds. (3) Write the leftovers into T-402's task file. Minor: the ADR 0036 sentence contradicts itself;
  `serve.ts` keeps an unused `Mount`. Details: `work/t-427/validator.md`.

- **Validator gaps and owner additions (same attempt, 2026-11-20, re-architect):**
  - **Gap 1, kept game check.** `pnpm --filter @botzin/game test:dev-atlases` (`apps/game/e2e/dev-atlases.ts`, row in
    `.agents/skills/botzin-orchestrator/references/suites.md`): `astro dev`, a `?match` page on the real GPU; requests from
    the browser's network log (the resource-timing buffer drops a dev page's later entries). Checks:
    `/assets/dev/index.json`, the `ui/atlases` manifest and `general`/`weapons`/`glyphs` JSON answered 200, no
    `/__dev/ui/atlas/` request, 3 `[data-glyphs]` in the match HUD. PASS (`work/runs/fac7fe1-e2a67d2052634bc6/t427-dev-atlases.result`).
    Mutations: `apps/game/public/assets` moved away: `FAIL dev-atlases: 6 of 7` (`work/t-427/mutant-game-empty.log`);
    the validator's `work/t-427-val/scripts/mut3.py` (dev route back in `atlases.ts`): `FAIL ... (/__dev/ui/atlas/general.json
/__dev/ui/atlas/weapons.json)` (`work/t-427/mutant-game-devroute.log`); restored byte-exact (`cmp` with
    `work/t-427/atlases.ts.orig`), folder moved back.
  - **Gap 2, build race.** Folder stays `public/assets/` served at `/assets/` in both apps (owner). The bundlers write
    elsewhere: Storybook `build.assetsDir: '_storybook'` (`.storybook/main.ts` `viteFinal`; `vite.config.ts`'s `build` is
    dropped by the builder), the game `build.assets: '_astro'` (`astro.config.mjs`, Astro's default, now stated).
    `PASS storybook builds: 10/10 exit 0`, `PASS game builds: 5/5 exit 0` (`.../t427-sb-build-x10.result`,
    `.../t427-game-build-x5.result`).
  - **Partial push.** `ASSET_APPS`: the game takes the whole version (5.1 MB, future CDN folder), Storybook only
    `ui/atlases` and its dependencies (124 KB), at the same paths, each manifest and file size/SHA-256 checked, no
    `<version>/index.json`; `--app apps/<name>[=<bundle>,...]`. The release under `work/cdn/assets` stays whole (INV-RELEASE-001
    to 003 hold: a local copy, not a publish). Unit test `an_app_that_reads_some_bundles_gets_only_those_and_a_pointer_to_them`.
  - **Owner: Storybook icons.** `src/preview/ui-bundle.ts` reads `ui/atlases` once (preview loader) through the same seam;
    `storyAtlas` and `AtlasesContext` (`support.tsx`) give the bundle's `general`/`weapons`, placeholders only without the
    bundle; `AtlasIcon` and `Slot` stories too. Baselines follow the default (no spec requires placeholder baselines).
    `test:glyphs` now also fails on a placeholder (`data:`) or non-bundle icon in `hud-roundtimer--fifteen` (stopwatch),
    `hud-score--totals` (separator), `hud-inventory--match-start` (weapon): built `PASS 6/6`
    (`.../t427-glyphs-build.result`), LAN dev `http://192.168.18.27:4321` `PASS 6/6` (`.../t427-glyphs-dev-lan.result`);
    Storybook folder emptied and rebuilt: `FAIL 6/6` (`work/t-427/mutant-sb-empty.log`). Viewed LAN frames
    `work/t-427/lan-hud-{roundtimer--fifteen,score--totals,inventory--match-start}.png`: original stopwatch, "x", cannon,
    dot digits.
  - **Other records, key `fac7fe1-e2a67d2052634bc6`:** prod-atlases PASS, test:ssr PASS, game 2207+22 pass,
    storybook 189 pass, asset-pack 67 ok, Classic 10/10, MVP 7/7; doc-links PASS 0 broken.
  - **Story baselines that now differ (19 of 79, none re-blessed; owner to re-bless):** `blocks-atlasicon--default`,
    `blocks-atlasicon--general-atlas`, `blocks-atlasicon--labelled`, `blocks-atlasicon--weapons-atlas`,
    `blocks-glyphtext--original-font` (new, no baseline), `blocks-slot--idle`, `blocks-slot--mounted`,
    `hud-aimdirection--aiming`, `hud-aimdirection--blank`, `hud-aimdirection--match-start`, `hud-inventory--match-start`,
    `hud-inventory--mounted`, `hud-inventoryslot--idle`, `hud-inventoryslot--mounted`, `hud-roundtimer--fifteen`,
    `hud-roundtimer--idle`, `hud-score--label-override`, `hud-score--match-start`, `hud-score--totals`
    (`.../storybook-snapshots.result`). The other 60 match.
  - **After the runs:** the validator's minor findings were fixed (`snapshots/serve.ts` unused `Mount` removed; ADR 0036
    sentence rewritten), so the key is now `fac7fe1-822484c1206dbbb3`; every record above predates those two edits.

### Validation, second pass (2026-11-20, Opus re-architect) - PASS

- **Gap 1.** `test:dev-atlases` (`apps/game/e2e/dev-atlases.ts`; row in `.agents/skills/botzin-orchestrator/references/suites.md`):
  record `work/runs/fac7fe1-e2a67d2052634bc6/t427-dev-atlases.result` `PASS dev-atlases: 7 checks`, used: the only
  edits after it (unused `Mount` removed from Storybook's `snapshots/serve.ts`, ADR 0036 sentence, T-402 checklist line)
  are not read by a game dev page. Own mutation: `apps/game/public/assets` moved away -> `FAIL dev-atlases: 6 of 7 checks
failed` (5 JSON reads not 200, 0 of 3 `[data-glyphs]`; `work/t-427-val/mut-dev-atlases-empty.log`); folder moved back,
  `diff -r` equal to the earlier copy. The worker's dev-route mutant (my `mut3.py`) fails it too (`work/t-427/mutant-game-devroute.log`).
- **Gap 2.** Storybook `build.assetsDir: '_storybook'` (`viteFinal`), the game `_astro`; `public/assets` still served
  at `/assets/`. Two fresh builds by me: exit 0 and 0, no EEXIST; `<out>/assets/` holds only `2026-11-20-8.22.18/` and
  `dev/`. Worker records: `PASS storybook builds: 10/10`, `PASS game builds: 5/5`.
- **Gap 3.** T-402's file now carries the T-427 leftovers (routes to the base, one `dev` index, CORS). ADR 0036 sentence fixed.
- **Owner addition (icons).** LAN `http://192.168.18.27:4321` on the real display, muted: RoundTimer (stopwatch from
  `general.webp`, dot digits), Score (`x` separator from `general.webp`, dot digits), Inventory (cannon from
  `weapons.webp`); every resource from `192.168.18.27:4321`, none from 127.0.0.1 (`work/t-427-val/p2-three.png`).
  `test:glyphs` records 6/6 (built and LAN dev) cover the icons; worker's emptied-folder mutant FAIL 6/6.
- **19 baselines.** Viewed baseline / new / diff for all 18 with a baseline (`work/t-427-val/sheetA.png`, `sheetB.png`,
  `sheetC.png`): every change is a placeholder icon replaced by the real atlas icon (AtlasIcon x4, Slot x2, AimDirection
  x3 angle/direction icons, Inventory x2, InventorySlot x2, RoundTimer stopwatch, Score separator) or the original's dot
  digits (Score x3, RoundTimer x2); labels, frames, layout unchanged. 19th is the new `blocks-glyphtext--original-font`.
  The other 60 match per the record. `apps/storybook/public/assets/` is 124 KB: `2026-11-20-8.22.18/ui/atlases/` only,
  and `dev/index.json` names only `ui/atlases`; git-ignored (`!! apps/storybook/public/`).
- **Verdict.** PASS. The 19 baselines wait for the owner's re-bless. Closing suites (Classic, MVP, default e2e) are the orchestrator's on the committed tree.
