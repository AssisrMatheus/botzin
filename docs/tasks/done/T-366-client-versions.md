# T-366: Versions in the client: pins, ABI check, active-match record, reload

- **Goal:** G1, G5
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/versions/` PASS: range and ABI checks; `dev` fits only `dev`; an active-match record with another client produces a reload to that client's URL keeping query and `#` fragment; an unpublished required client clears the record and reports; plus an e2e check against the local CDN (`work/cdn`) with two client versions: opening the game with a record for the older client lands on the older client (INV-RELEASE-002)
- **Attempts:** 3/3
- **Depends on:** T-362, T-365
- **Parent:** T-360

## Objective

The client knows its `Versions`, checks a sim's range and ABI, remembers the active match on the device, and reloads into the client a match requires.

## Done when

- [x] Version, assets pin and ABI list compiled into the build
- [x] Boot reads and validates `client.json` and the pinned assets index
- [x] The active-match record (frozen, versioned format; room id and `Versions`, never the room secret) written at match start and cleared at its end (the clear on a stopped or finished networked match is tested in T-381: mutants #184, #185, #187); rejoin only when the `#` fragment carries the secret
- [x] The client hashes sim files against `release.json` before running them (`verifySimFile`, built and tested
      here; the match adopts it when it plays a released sim, a T-370 Done-when item)
- [x] The boot check runs before the first scene
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- T-362 created `apps/game/src/engine/versions/versions.ts` (the `Versions` type and `VersionMismatchError`); this task
  builds parsing, compatibility and release files beside it.
- Spec: [`versions.md`](../../specs/release/versions.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/versions/`, `apps/game/src/engine/engine.ts` (boot check only), `apps/game/e2e/versions.ts` (new).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1: 2026-11-17, main loop

- **Language (INV-STRUCTURE-005):** the version checks are TypeScript in `engine/versions/`, as ADR 0031 places versions
  in the engine with the asset runtime and the scene manager (T-362, T-364): boot-time loading and I/O, no game rule.
- **Code (`apps/game/src/engine/versions/`):** `semver.ts` (versions, precedence, ranges as npm's `semver` reads the
  spec's form: space-separated `<`, `<=`, `>`, `>=`, `=`, `^`, `~`, npm's prerelease rule; any other form is an error,
  never a guess); `release-files.ts` (`client.json`, a sim's `release.json`, `releases.json`, channels, validated
  against the four T-365 schemas); `compatibility.ts` (`simFits`: `dev` fits only `dev`, the range, the frame layout
  and input block; `newestClientFor`); `abi.ts` (the frame layout and input block versions, now the single source the
  frame reader and the input block import); `build-versions.ts` (the client version and assets pin from
  `PUBLIC_BOTZIN_CLIENT_VERSION` and `PUBLIC_BOTZIN_ASSETS_VERSION`, `dev` without them or in the dev server; the
  client base); `active-match.ts` (the frozen record format 1: room and versions, no secret field, any other stored
  shape refused and removed); `boot.ts` (`decideBoot`, pure: continue, rejoin, invite, reload with the query and
  fragment, cleared with the reason; `bootVersions` at the edge with the I/O passed in); `integrity.ts`
  (`verifySimFile`: listed, size, SHA-256 through `crypto.subtle`).
- **Wiring:** `engine/engine.ts` `runBootCheck` (a released build checks its served `client.json` against itself and
  its pinned assets index, then the record); `shell/Game.tsx` runs it before anything else (reload: stop; error:
  failed status; cleared or invite: a `versions/notice` on the shell bus, shown by the HUD as
  `[data-testid=versions-notice]`); `pages/client.json.ts` writes `client.json` at build time from the same constants;
  `astro.config.mjs` builds a versioned release under `<client base>/<version>/`; the match writes the record when a
  networked match starts and clears it when the opponent leaves or the phase is `over` (not on `pagehide`: a reload
  keeps it).
- **Not done here, with the reason:** the match loads its sim from the dev server, which has no `release.json` (the dev
  sim folders hold sim-derive's `manifest.json`); hashing the sim files against a release is tested here
  (`integrity.test.ts`) and the match adopts it when it plays a released sim from `work/cdn` (T-370's DONE item).
  The dev server has no `/__dev/assets/dev/` index yet, so a `dev` build skips the assets-index check.
- **Found:** `work/cdn/sim/2026.11.17.1/release.json` declares frame layout 1, but the sim's frame is version 2
  (`packages/sim/src/frame.rs:103`): the release tool takes `--frame` on trust. An honest client refuses that sim. To
  fix when the release is republished for T-370 (a new sim version; published folders never change).
- **Checks:** `bun test src/engine/versions` 39 pass; `bun test src` 1320/1321 (the `agent-browser` PATH test);
  `e2e/versions.ts` 7/7 (`work/runs/385a51c-14154e199ac75d8e/t366-versions.result`).
- **Regression checks (one key, `work/runs/385a51c-d466c6d11a8d242b/`):** Classic 10/10 (`t366-classic`), `test:e2e`
  231 ok with only the two app-wide allocation checks failing (`t366-e2e`); no allocation site in the new code (the
  `place` and `frame` sites are T-370's P1 and P3).
- **Attempt 1 complete (main loop), sent to validation.**

### Validation 1: 2026-11-17, re-architect (black box): FAIL

- PASS: `bun test src/engine/versions/` 39; `e2e/versions.ts` 7/7 on the real GPU
  (`work/runs/385a51c-7ce40b190b5fcb5a/t366-versions.result`); 200 000 random cases against npm semver 7.8.5, 0
  mismatches, the forms outside the subset refused; the record holds only the room and the versions (INV-NET-003),
  written at the networked session's start, cleared at `over` and on leave, not on `pagehide`; no per-frame
  allocation; import zones; INV-STRUCTURE-005 reading acceptable.
- FAIL: 8 of 81 mutants survive with behaviour change (#24 npm's prerelease rule, #10 the `-0` upper bound of `^` and
  `~`, #2 an empty prerelease identifier, #37-39 the record's nested `versions` checks, #63 and #73 `abi: null` or a
  null file entry throwing `TypeError`); `BootDecision`'s member comments sit on the wrong members; the hashing and
  dev-assets-index deferrals are recorded in no task; an unreadable `releases.json` clears the record and says "no
  longer published"; versions npm refuses (a number above `MAX_SAFE_INTEGER`, more than 256 characters) are accepted.
- Not blocking: `stop()` keeps the record; `checkRelease`'s failure paths untested; `// spec:` missing on the release
  base, the record write and clear and the boot block; `shell.md` covers `shell/` and `astro.config.mjs`.

### Attempt 2: 2026-11-17, main loop

- **Mutants:** tests for #24 (`0.4.2-rc` is out of `<=0.4.2`), #10 (`^1.2.3 >=2.0.0-alpha` and `~0.2.3 >=0.3.0-alpha`
  admit no prerelease of the next version), #2 (`1.2.3-a..b`), #37-39 (a record whose `versions` has a `secret`, a
  numeric `client` or a null `assets` is refused and removed), #63 and #73 (`abi: null` and a null file entry are
  `ReleaseFileError`s).
- **npm's limits:** `parseVersion` refuses more than 256 characters and a number above `MAX_SAFE_INTEGER` (tested).
- **`BootDecision`:** each description now sits inside its member, so sorting cannot separate them.
- **Unreadable list:** a new decision, `unavailable`: the record is kept (the client may still be published) and the
  page says the list could not be read; `cleared` is only for a client the list does not hold (versions.md step 4).
- **`stop()`** clears the record: a stopped match (desync, sim error) cannot be rejoined.
- **`checkRelease`** moved to `engine/versions/release-check.ts` with its reads passed in; tests for a mismatched
  client, assets pin or ABI, an invalid or unreadable `client.json`, a missing, invalid or other-version assets index,
  and a `dev` build reading nothing.
- **Citations and specs:** `// spec:` on `releaseBase`, the record write and clear and the boot block;
  `docs/specs/game/shell.md` gains a "Boot check (T-366)" bullet.
- **Deferrals recorded:** T-370's Done when gains the released-sim hashing (and the republished sim declaring frame
  layout 2) and the dev server's `/__dev/assets/dev/index.json`.
- **Checks (attempt 2, real GPU):** `bun test src/engine` 138 pass; `e2e/versions.ts` 7/7 and Classic 10/10
  (`work/runs/5d9cb67-2aecd1d2a4c74d0a/t366-a2-{versions,classic}.result`); `test:e2e` 231 ok, only the two app-wide
  allocation checks failing (`work/runs/5d9cb67-a8edb0bf50a1f3df/t366-a2-e2e.result`; its key differs only by an edit
  to `docs/progress.md` during the run).
- **Attempt 2 complete (main loop), sent to validation.**

### Validation 2: 2026-11-17, re-architect (black box): FAIL

- PASS: every Validation 1 point fixed and its mutants killed; `e2e/versions.ts` 7/7 on the real GPU
  (`work/runs/5d9cb67-675ba04a7a03c257/t366-v2-versions.result`); 300 000 cases against npm semver 7.8.5, 0
  mismatches, 33 non-subset forms refused, the 256-character and `MAX_SAFE_INTEGER` edges as npm; record lifecycle
  (start, `over`, leave, `stop()`, not `pagehide`), no secret; no per-frame allocation; hashing scoped to T-370 judged
  reasonable.
- FAIL (test strength, `work/t366-validate2/mutate-{unit,e2e}.out`, 141 mutants): behaviour-changing survivors #3, #5,
  #6 (semver limits on the minor and patch and at their exact edges), #53 (a non-string room), #55 (`versions: null`
  throwing before the record is removed), #105, #118, #121 (non-object release documents throwing a `TypeError`), #133
  (a broken release no longer stopping the page: no page-level check), #129, #130 (the build-value rule untested). The
  code is right on each input (`survivor-probe.out`); the tests were missing.
- Not blocking: versions.md "Opening the game during a match" does not name the `unavailable` outcome; file-layout.md's
  tree lists only `versions.ts` under `versions/`.

### Attempt 3: 2026-11-17, main loop

- **Tests for every behaviour-changing survivor:** semver's limits on each of the three numbers and at the exact edges
  (256 characters accepted, 257 refused; `MAX_SAFE_INTEGER` accepted, one above refused); a record with a numeric room
  or a null `versions` refused and removed; `null`, a number, a string and an array as every release document, and
  `releases.json` with a non-array `clients`, all `ReleaseFileError`s; `build-versions.ts` exports
  `buildValue(value, devServer)` and `build-versions.test.ts` pins its rule (always `dev` in the dev server; `dev` for
  none, empty or non-string).
- **Page-level check (#133):** `e2e/versions.ts` case 6 serves the same client folders from a second CDN root without
  the assets (`work/t-366/cdn-noassets`, port 8767); the released client must stop with an error status naming the
  assets version.
- **Self-check before validation:** the validator's mutation script, copied to `work/t366-a3/` with a fresh snapshot
  of the current files, run over the unit mutants.

### Validation 3: 2026-11-17, re-architect (black box): FAIL

- PASS: `bun test src/engine/versions/` 56; `e2e/versions.ts` 8/8 on the real GPU
  (`work/runs/5d9cb67-03a90796f519f1ad/t366-v3-versions.result`); every Validation 2 survivor killed (#3, #5, #6, #53,
  #55, #105, #118, #121, #129, #130, #133); remaining unit survivors equivalent (`work/t366-validate3/eq-probe.out`, 0
  differing outcomes); doc-links PASS.
- FAIL: three behaviour-changing survivors in the page wiring (`work/t366-validate3/mutate-e2e.out`): #151
  (`shell/Game.tsx` without the `unavailable` branch shows no notice when the published list cannot be read, against
  versions.md step 4; no page-level check), #144 and #145 (passing `false` instead of `import.meta.env.DEV` to
  `buildValue`: the dev server would take env versions; the rule is tested, its call site is not).
- Plan from the validator: an e2e case with a CDN root whose `releases.json` cannot be read (the newer page with a
  record for the older client stays, keeps the record, and shows a notice containing "could not be read"); the build
  declaration from a pure `buildRelease(env)` with a unit test of `{ DEV: true, PUBLIC_BOTZIN_CLIENT_VERSION: 'x' }`
  giving `dev`. Re-run `work/t366-validate3/mutate.ts`.
- 3/3 attempts used: moved to `blocked/`, escalated to re-architect (orchestrator, 2026-11-17).

### Attempt 4 (escalation): 2026-11-17, re-architect (Opus, high effort)

- **Partial work verified:** `bun test src/engine/versions/` 59 pass; `e2e/versions.ts` 9/9 on the real GPU
  (`work/runs/5d9cb67-55f6cc193d481800/t366-esc2-versions.result`).
- **Code restructured so the page wiring is testable (behaviour kept):**
  - `boot.ts`: on a reload `bootVersions` never settles (the page is being replaced), so nothing after the boot check
    runs; its return type is `PageDecision` (every decision but `reload`). `bootNotice(decision)` gives the notice text
    (cleared, unreadable list, invite) that `Game.tsx` used to build inline. Both unit-tested.
  - `fetch-json.ts` (new): `fetchJson(url, fetcher)`, the no-cache read with HTTP errors as rejections, unit-tested;
    `engine.ts` passes the page's `fetch`.
  - `build-versions.ts`: `baseValue(value, fallback)` (none, empty or non-string is the fallback), unit-tested;
    `CLIENT_BASE` and `ASSETS_BASE` (moved from `engine.ts`) use it.
  - `Game.tsx`: an error status stops the page; otherwise it shows `bootNotice`'s notice, if any, and boots on.
- **Tests added:** unit tests for the reload that never returns, every notice, the no-cache request, the base rule,
  and the old equivalent-by-outcome unit survivors by their messages (#27, #28 semver guards; #83 size before hash;
  #87, #93 release-check messages; #92 a two-layout build; #97 a missing field named).
  `e2e/versions.ts` gains: two development builds (empty and no version: `dev` at the root, `releaseBase`); the newer
  client on the default bases and the older one on `/client/` (astro must trim it); `ready` required in cases 2 and 3;
  6b (a mismatched served `client.json`: error status and no boot after it); 8 (a `/game/` build with `/game-assets/`
  served from that layout); 12 (a CDN serving the list cacheable for an hour: a client published since the last boot
  is found); and on the dev server over its own relay, with an assets pin in its env: 9 (both peers write the record:
  room id, `dev` versions, no secret), 10 (the opponent leaves: cleared), 11 (a local match writes none). `--only
cdn|match` runs half.

### Attempt 5: 2026-11-17, main loop (owner: "I finish the gaps")

- The escalation was stopped by the owner before its e2e half ran on the final tests (`match` mode refused on a stale
  snapshot; the full `cdn` output empty). Fixed oracle for closing: the escalation's 189 mutants plus #190 (#172 again
  in `match` mode, where the dev server can show it), run by `work/t366-a5/mutate.ts` from a fresh snapshot
  (`work/t366-a5/orig.sha256`); PASS when every survivor is in `work/t366-a5/equivalence.md`.
- Unit mode: 144 run, 140 killed; survivors #51, #64, #70, #157, each judged equivalent with its reason
  (`work/t366-a5/mutate-unit.out`, `equivalence.md`); every file restored byte-identically.
- `cdn` and `match` modes (browser, real GPU) wait for the T-369 escalation to stop mutating the tree, so none of its
  mutants is built or served into these runs.
- **Browser half done (2026-11-17, parallel runs in scope-only worktrees, owner rule):** all 190 mutants run. 180
  KILLED; equivalent: #51, #64 (its e2e twin #128 KILLED), #70, #157, #172 (production build; its dev-server copy #190
  KILLED), #181, #189 (dev build: all three versions `dev`; T-392's Done when pins it); deferred to T-381 by name
  (its Done when): #184, #185, #187 (the record cleared when a networked match stops or ends; no harness can end a
  networked match yet). Logs: `work/t366-a5/mutate-{unit,cdn,cdn-a,cdn-d}.out`, `work/t366-a5/wt-results/`
  (`lost-logs.md`: the `match` and two `cdn` logs were deleted with their worktrees; results recorded there), every
  file restored byte-identically (`sha256` against `work/t366-a5/orig.sha256` after each run). Baseline:
  `e2e/versions.ts` 18 checks PASS (`work/runs/0a84352-a4852c6647d7eb3c/t366-a5-versions.result`).
- **Sent to the closing validation** (validation.md "Validator rounds": the fixed list, no new mutants).

### Validation 4 (closing): 2026-11-17, re-architect (black box): FAIL

- **Oracle (fixed list, no new mutants).** Results are real. Re-run in scope-only worktrees, every file checked
  against `work/t366-a5/orig.sha256` before and after: `match` mode, 12 mutants, exactly as `lost-logs.md` records
  (killed #179 #180 #182 #183 #186 #188 #190; survived #181 #184 #185 #187 #189;
  `work/t366-validate-close/mutate-match.out`); `cdn` #164 killed, #172 survived (`mutate-cdn-recheck.out`); #175 and
  #176 killed by named checks, #173 and #178 killed by the harness timeout (200 s; the unmutated cdn and match run
  takes 33 s), (`m173.out`, `m175.out`, `m176.out`, `m178.out`). Worktree baseline 18 PASS (`wt-baseline.out`).
- **Equivalences and deferrals.** #51, #64 (twin #128 killed), #70, #157, #172 (twin #190 killed) and #181 are sound.
  #157 also lets a stale boot install the debug live registry during a dev fast refresh, but only in dev and in a
  window the code already has after the check. #184, #185 and #187 are named in T-381's Done when, and #189 in T-392's.
- **Checks.** `bun test src/engine/versions/` 68 pass (`work/runs/0a84352-7efd2644de84b528/t366-close-unit.result`);
  `e2e/versions.ts` 18 checks PASS on the real GPU (nvidia/ampere)
  (`work/runs/0a84352-7810c3acf3edcb6f/t366-close-versions.result`); ESLint, Prettier and `tsc --noEmit -p .` clean
  (`work/t366-validate-close/{eslint,prettier,tsc}.out`); doc-links: `PASS doc-links check: 3379 citations in 740
files, 47 Covers entries, 0 broken`. Done-when items, `// spec:` citations, Covers (versions.md; shell.md for
  `shell/`, `astro.config.mjs`, `match-engine.ts`), the bus and HUD notice, the record's write and clear and no
  per-frame allocation all check out.
- **FAIL 1: the release base ignores the env files the versions come from.** `apps/game/astro.config.mjs:393-403`
  (`releaseBase`) reads `process.env` only. Astro evaluates its config before its env plugin copies the `.env*` files
  into `process.env` at `buildStart` (`astro/dist/env/vite-plugin-env.js:18-27`). `BUILD_RELEASE`
  (`build-versions.ts:51`) reads `import.meta.env`, which does include those files. Scenario: with
  `PUBLIC_BOTZIN_CLIENT_VERSION=0.9.9-val` and `PUBLIC_BOTZIN_ASSETS_VERSION=2026.11.17.1` in `apps/game/.env.local`
  (where the repo keeps real env values; `.env.example` lists both), `astro build` gives `client.json` = 0.9.9-val
  while the page loads `/_astro/Game.*.js` from the root. `release client` publishes it (`PASS release client`).
  Served, `/client/0.9.9-val/` answers 200, `/_astro/Game.DNleaHQU.js` 404 and
  `/client/0.9.9-val/_astro/Game.DNleaHQU.js` 200, so the page never boots, and neither the release tool nor the boot
  check notices (`work/t366-validate-close/envfile-build/`, `envfile-serve.out`). Fix: read the variables in
  `astro.config.mjs` from the same sources (Vite's `loadEnv` for the build's mode, root `/` for `astro dev`). Also
  make a released build refuse a base that is not `<client base>/<client>/` (`import.meta.env.BASE_URL`), and add an
  e2e build case that sets the versions in an env file.
- **FAIL 2: `.env.example` misses a variable.** `apps/game/.env.example:14-19` does not list
  `PUBLIC_BOTZIN_ASSETS_BASE`, which this task introduces (`build-versions.ts:70-74`) and its e2e sets
  (`e2e/versions.ts:156,172`). AGENTS.md: "`.env.example` lists every variable."
- **Not blocking.** #164 fails by a harness crash (`observe()` evaluates a 404 page: `"not found" is not valid JSON`,
  `e2e/versions.ts:487`), and #173 and #178 fail by the harness timeout: none of the three fails a named check. Bound
  the waits so each case fails by name. A shell-exported `PUBLIC_BOTZIN_CLIENT_VERSION` moves `astro dev` to
  `/client/<v>/`, though the dev server declares `dev`; FAIL 1's fix covers it. The `versions-notice` paragraph has no
  style rule.
- **Verdict.** FAIL on FAIL 1 and FAIL 2. Neither touches the mutation list. After the fixes, re-run the `cdn` mode of
  `work/t366-a5/mutate.ts` and `e2e/versions.ts`.

### Attempt 6: 2026-11-17, main loop (Validation 4's two FAILs)

- **FAIL 1 fixed:** `astro.config.mjs` `releaseBase` reads the build's variables with Vite's `loadEnv` for the build's
  mode (`.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local`, then the process environment), the same sources as
  `import.meta.env`, and returns `/` under `astro dev`; `vite@8.3.5` (Astro 7.4.4's own) added to `@botzin/game`
  devDependencies for it. A release build refuses a base other than `<client base>/<client>/`:
  `build-versions.ts` `baseMismatch` (unit-tested), thrown by `pages/client.json.ts` at build time.
- **FAIL 2 fixed:** `.env.example` lists `PUBLIC_BOTZIN_ASSETS_BASE`.
- **Tests changed (named):** `e2e/versions.ts` case 1b (versions set only in `.env.<mode>.local`, written and removed
  by the harness, reach the declaration and the base), case 1c (a build forced to `--base /wrong/` fails naming the
  mismatch), the dev server also given a client version (it must stay at the root and declare `dev`), and `observe()`
  turns an unreadable `client.json` into a named failure instead of a harness crash (#164).
- **Oracle changed (named):** `work/t366-a5/mutate.ts` #173-#175 re-anchored to the rewritten `releaseBase` (same
  mutations); #191-#196 added for the new lines; `snapshot.ts` covers `pages/client.json.ts`. Re-run: the changed and
  new mutants (#173-#178, #191-#196) in four scope-only worktrees; the other mutants' files are unchanged and the
  harness only gained checks, so their kills stand.
- Checks: `bun test src/engine/versions/` 70 pass (`work/runs/*/t366-a6-unit.result`); `e2e/versions.ts` 19 checks
  PASS before case 1c (`work/runs/*/t366-a6-versions.result`); ESLint and `tsc` clean.
- **Re-run results (four scope-only worktrees):** #173, #174, #175, #176, #177, #178 KILLED by named checks (#173,
  #175, #178 by the new build-time base check); #193 (build mode ignored) KILLED by case 1b; #195 KILLED by the unit
  test; #191, #192, #194, #196 running. Logs archived under `work/par/archive/t366-r{1,2,3}/`.
- **Harness race found and fixed (named test change):** the baseline failed case 12 once with five runs side by side
  (`work/runs/*/t366-a6-versions.log`: record cleared, no notice) and passed alone (20 checks,
  `t366-a6-versions-quiet`). Cause: `openWith` wrote the record while the setup page's own boot check was still
  running, which then consumed it; it now waits for the setup page to settle first.
- **Re-run complete:** #191 KILLED (case 9: the dev server must stay at the root), #192 KILLED (case 1b: the FAIL 1
  bug), #193 KILLED (case 1b), #194 and #195 KILLED (unit), #196 KILLED (case 1c). With #173-#178 above: every
  changed or new mutant killed by a named check, every file restored byte-identically (logs:
  `work/par/archive/t366-r{1,2,3,4}/`).
- **Final baseline** on the race-fixed harness: `e2e/versions.ts` PASS 20 checks
  (`work/runs/*/t366-a6-final.result`); snapshot retaken (`work/t366-a5/orig.sha256`). Sent to closing validation.

### Validation 5 (closing): 2026-11-17, re-architect (black box): PASS

- **FAIL 1 replayed in a scope-only worktree** (`work/wt/t366-v5`, every file matched `work/t366-a5/orig.sha256`
  before and after; no `PUBLIC_BOTZIN_*` in the process environment). With the versions only in
  `.env.production.local` and a plain `astro build` (the original scenario's default mode), `client.json` declares
  `0.9.9-v5` and the page names `/client/0.9.9-v5/_astro/*.js`, with no root `/_astro/` reference. The same holds for
  `.env.v5mode.local` with `--mode v5mode`. Served by `botzin-release serve` at `client/<v>/`, the page,
  `client.json` and every script it names answer 200 (`work/t366-validate-a6/serve-{prod,mode}.out`,
  `build-{prod,mode}.log`). Both env files were removed afterwards. Astro and the config's `loadEnv` resolve the same
  `vite@8.3.5`. `baseMismatch` and its call in `pages/client.json.ts` are sound; the build fails before anything
  ships.
- **FAIL 2:** `.env.example` lists `PUBLIC_BOTZIN_ASSETS_BASE`. Every `PUBLIC_BOTZIN_*` name used in `src/` and
  `astro.config.mjs` is listed.
- **Harness changes are sound, and none weakens a check.** Case 1b writes the variables only to
  `.env.t366env.local` and removes them from the process environment. It requires the declaration, the base path and
  no root `/_astro/`, and removes the file in a `finally`. Case 1c requires a non-zero exit and the exact mismatch
  text. The dev server is given `PUBLIC_BOTZIN_CLIENT_VERSION` and must stay at the root and record `dev`.
  `observe()` turns a non-OK or unparsable `client.json` into a value that fails its named check. `openWith` only adds
  a wait before writing the record. Only the named files differ from Validation 4's snapshot
  (`work/par/archive/t366-val/`): `astro.config.mjs`, `e2e/versions.ts`, `build-versions.ts` and its test, and the
  new `pages/client.json.ts`. The test count went from 68 to 70 and the e2e count from 18 to 20, so nothing was
  removed.
- **Oracle.** #173 to #175 keep the same mutations on the new anchors (`??` became `||`, and the trim is split over
  lines). #191 to #196 cover every new line, and #192 is exactly the FAIL 1 bug. The archived logs
  (`work/par/archive/t366-r{1,2,3,4}/t366-a5/a6-r*.out`) record all 12 as KILLED by named checks. The numbers moved
  while #191 to #196 were being added (r3's "#192" is today's #193, and r4's first "#194" is today's #195), so the
  logs are matched by mutant note, not by number. Re-run here: #192, #193 and #196 KILLED by cases 1b, 1b and 1c, and
  every file was restored (`work/t366-validate-a6/mutate-cdn-192-193-196.out`, `wt-restore.out`; archived to
  `work/par/archive/t366-v5/`).
- **Checks.** `bun test src/engine/versions/`: 70 pass
  (`work/runs/784c634-2eb3d775907e6ba9/t366-v5-unit.result`). `e2e/versions.ts`: PASS versions 20 checks on the real
  GPU, nvidia/ampere (`work/runs/784c634-589e7c6cabd9140a/t366-v5-versions.result`). The key moved between these two
  runs because of untracked T-397 files under `tooling/`. ESLint, Prettier --check and `tsc --noEmit -p .` are clean
  (`work/t366-validate-a6/{eslint,prettier,tsc}.out`). doc-links: `FAIL doc-links check: 3419 citations in 746
files, 47 Covers entries, 2 broken`. Both broken links are `T-400` in `tooling/mutate/src/equivalent.rs:89,95`, which
  is T-397's in-progress work. No T-366 file has a broken link. `refs apps/game/src/pages/client.json.ts` shows its two
  `versions.md` citations and its Covers entry.
- **Not blocking.** `buildVariables` reads only `--mode <m>`, not `--mode=<m>`. With the equals form and the
  versions in `.env.<m>.local`, the build fails at `client.json` ("built at /, but is served at /client/<v>/",
  `work/t366-validate-a6/build-modeeq.log`). Nothing broken ships, but a valid invocation is refused. `astroCommand`
  also returns undefined under Astro's programmatic API, which nothing here uses. `pnpm-lock.yaml` also carries
  T-397's `tooling/mutate` importer, so commit only T-366's hunk with T-366.
- **Verdict.** PASS. Validation 4's two FAILs are fixed, the oracle changes are named and sound, and the fixed
  mutant list has no new survivors.

### Closed: 2026-11-17, orchestrator

- Validation 5 (closing) PASS. Open notes routed: `astro build --mode=<m>` (the `=` form) is refused safely at
  `client.json` (T-395 handles it with the build changes); the record's clear on stop and over is tested in T-381;
  #189 is pinned by T-392. Committed with only the `vite` hunk of `pnpm-lock.yaml` (T-397's entry stays out).
