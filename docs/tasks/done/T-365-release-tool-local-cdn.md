# T-365: Release files and the local CDN

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/release start check --root work/cdn` prints PASS: every release file validates; every sim file hash matches; every client's pinned assets version exists; each sim range is valid semver; a second write to an existing version folder is refused (negative test). `serve` answers a version-folder file with `Cache-Control: public, max-age=31536000, immutable` and a channel file with `no-cache` (checked by the tool's own test)
- **Attempts:** 3/3
- **Depends on:** T-363
- **Parent:** T-360

## Objective

A Rust release tool writes `release.json`, `client.json`, `releases.json` and channel files into `work/cdn/`, and a local static server serves the three bases with CDN headers.

## Done when

- [x] `tooling/release` (Rust, INV-STRUCTURE-006) with `sim`, `client`, `channel`, `check` and `serve` subcommands; `tooling/index.md` updated
- [x] Schemas for the release files in `packages/game-schema/schema/`
- [x] Runs on Windows, Linux and macOS (INV-PLATFORM-005): code evidence and the portability scan (owner, 2026-11-17)
- [x] A sim release takes only `sim-derive` output; `check` fails on any original file (T-372)
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`versions.md`](../../specs/release/versions.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `tooling/release/` (new), `packages/game-schema/schema/` (new files only), `tooling/index.md` (release section).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1: 2026-11-17, codex re-analyst

- **Changed:** implemented the Rust release workspace, release schemas and local server; registered the workspace and documented the commands and spec coverage. A client build supplies a declaration matching its release metadata.
- **Checks:** a real `sim-derive` output published and checked in `work/cdn/sim/2026.11.17.1`. A labelled synthetic client fixture published as `0.4.2-t365` with an assets pin; both channel commands passed. Five unit tests passed, including immutable publication, HTTP headers and rejection of original terrain and shapes even after rehashing. The full oracle and scoped gates follow in run records.
- **Note:** the fixture is not the game build. Windows and macOS execution has not been measured on this host. The workspace input checker also reports pre-existing drift in other workspaces outside this task's scope.

### Validation 1: 2026-11-17, re-architect (black box): FAIL

- Oracle PASS on a fresh key (`work/runs/64c247f-2e92a268ea23e961/t365-oracle.result`); `check` rejected every broken
  copy of `work/cdn` (`work/t365-validate/negatives.py`); live `serve` headers and the second-write refusal held.
- FAIL for test strength: 14 rule lines in `tooling/release/src/lib.rs` survive removal with all 5 tests passing
  (`work/t365-validate/mutants.log`); `tooling/index.md` entry sits inside the template comment, with no table row or
  usage block. Smaller: `GET /` without a stable channel drops the connection; `release_id` accepts `2026.11.17.`.
- Windows and macOS: code evidence only (portability-scan clean for `tooling/release/`); box stays unticked.
- Sent back to `t-365-release` for attempt 2 (`work/t-360/brief-t-365-attempt2.md`).

### Attempt 2: 2026-11-17, codex re-analyst

- **Changed:** added an isolated CDN fixture and tests for schema, hash and size checks, sim and client identities,
  assets pins, ranges, channel targets, the client index, unlisted files, WASM headers and derived inputs. Expanded
  publication refusal and HTTP header tests; fixed missing-stable-channel responses and release date validation.
- **Documentation:** moved release usage into the tools list and usage section, with options, exit codes and gates.
- **Platform:** code evidence only (standard paths and sockets; the current portability scan reports no findings in
  `tooling/release/`, but fails on 29 findings elsewhere). Windows and macOS have not been run; the platform box remains unticked.
- **Checks:** all mutations in the validator's list were killed, including the derived-input guard on a second run.
  The oracle, crate tests and lint run through run-record on the resulting tree.

### Validation 2: 2026-11-17, re-architect (black box): FAIL

- PASS: oracle (`work/runs/64c247f-3e8b4f3f43437e7f/t365-v2-oracle.result`), `cargo test -p botzin-release` 11/11 and
  lint (`work/runs/64c247f-a6c705c938d35fca/t365-v2-{tests,lint}.result`), rustdoc, rustfmt, live second-write refusal,
  all 17 Validation 1 survivors killed, `tooling/index.md` entry, doc-links, portability of `tooling/release/`.
- FAIL: 30 of 31 one-line removals in `tooling/release/src/lib.rs` survive (`work/t365-validate2/mutate.py`,
  `mutants.log`). Spec rules with no test: `client()` (build-declaration match :373, assets pin :369, `releases.json`
  update :385, semver :364); `channel()` (target-exists refusal :432-433, kind and name checks); site root serving the
  `stable` client (:580); a sim release holds only derived data (`unexpected sim file` :245, `unpaired shape blob` :242,
  paired-maps count :248); client version semver in `check` (:481); per-version assets check (:458, `release_id` folder
  :455); `contentVersion` agreement between `release.json` and `content.json` (:221). Hardening lines also unpinned
  (loopback bind :541, GET-only :585, wasm MIME, 404 `no-cache`, `read_under` :75, symlink refusal :146, `relative`
  :54, publish lock :275, sim map names :230, :321): not counted in the verdict.

### Attempt 3: 2026-11-17, codex re-analyst (same thread)

- **Changed:** added command, release-list, server, filesystem and publication tests against isolated temporary CDNs;
  extracted the paired-map count guard for direct checking without changing its rule.
- **Platform:** Windows and macOS remain untested; the platform box stays unticked.
- **Mutations:** `work/t365-attempt3/mutants.log` records all 48 cases: 47 killed, one compile error, none survived.
  The harness restored `lib.rs` byte-identically; both copies hash to
  `2d9ca74eff804c14d496b8a895e7c37d7adb2dff56b4f1544fdb1510ce5129eb` (SHA-256).

### Validation 3: 2026-11-17, re-architect (black box): FAIL

- PASS: oracle (`work/runs/64c247f-4bc59a7ac5ed9f07/t365-v3-oracle.result`), tests 22/22, clippy, rustfmt, doc-links
  (`work/runs/64c247f-f52d530ce74e97f7/`), `// spec:` citations and Covers; live second write refused, tree unchanged;
  live `serve` headers correct.
- FAIL: fresh one-line-removal pass over `lib.rs` L1-702 (`work/t365-validate3/mutants.log`): 406 mutants, 115 killed,
  243 compile errors, 48 survived; restored byte-identical. Spec-rule survivors: the client build is not copied
  (L296, L384); sim inputs not bound to the sim-derive manifest hashes (L333, L334); `channel` writes `{}` (L440);
  `serve` never answers (L550); `run()` untested (L672-L692, `--` prefix strip L680). Uncounted: equivalent or
  redundant lines, hardening, MIME arms (JS at L600 worth a test). Platform box still unticked (code evidence only).
- Plan from the validator: tests (a) the published client folder holds the build's `index.html` bytes; (b) `sim` with a
  derived-form terrain or shapes whose hash differs from the manifest fails `derived document hash mismatch`; (c) after
  `channel`, the file reads back `{kind: version}` and `check()` passes; (d) `serve` on a free loopback port in a thread
  answers one request with the right headers; (e) `run()` handles `--root`, refuses a duplicate option, dispatches each
  subcommand. Then `work/t365-validate3/mutate.py run 0 406`: those lines must be killed.
- 3/3 attempts used: moved to `blocked/`, escalated to re-architect (orchestrator, 2026-11-17).

### Attempt 4 (escalation): 2026-11-17, re-architect

- **Approach:** scope kept to test strength (Validation 3's plan); the code's behaviour is unchanged. One seam:
  `run()` now reads the working directory and calls `run_in(cwd, args)`, mirroring `local_root`/`local_root_from`
  (the old `local_root` is folded into it), so the command line is tested without a process-wide `cwd`.
- **Tests added** (`tooling/release/src/check_tests/command_tests.rs`, 6 tests, each citing `versions.md`):
  (a) `client` publishes the build's files byte for byte, the same file set, and the declared `client.json`;
  (b) `sim` refuses a derived-form terrain (one height changed) and a derived-form shapes blob (one entry dropped)
  whose hashes differ from the sim-derive manifest, with `derived document hash mismatch`, and writes nothing, while
  `derived()` accepts both (so only the manifest binding can refuse them); (c) `channel` writes `{kind: version}` for
  `sim` and `client`, refuses a non-semver client target, and `check` passes; (d) the `serve` loop on a free loopback
  port in a thread answers a `.js` file with `text/javascript` and the immutable policy, a channel with
  `application/json` and `no-cache`, a missing file with 404 and `no-cache`; (e) `run_in` prints help for
  `--help`/`-h`/`help`, honours `--root` (the default `work/cdn` fails), refuses duplicate, unprefixed and valueless
  options, unknown commands, roots outside `work/` and `..`, and dispatches `sim`, `client`, `channel`, `check` and
  `serve` (one GET through `--address`). 28 tests pass.
- **Mutation pass** (`work/t365-escalation/mutate.py`, copied from `work/t365-validate3/`, `run 0 407` over the
  current `lib.rs`): 407 mutants, 134 killed, 244 compile errors, 29 survived (`mutants.log`; each survivor classed in
  `survivors.tsv`: equivalent, hardening, untested MIME arms, wasm-only stub, `L97` February 28, `L423` empty channel
  name). Every target is killed: L296, L333, L334, L384, L440, L550, L600, and L673-L694 of `run_in` (help, `--`
  strip, duplicate, each dispatch arm); also L433 and L599/L602. `lib.rs` restored byte-identically after every
  mutant: sha256 `d9556ea6cf7466deedf10f288fca913b5dd8084f127f7c0daad0ecc24726c071` equals `orig/lib.rs`.
- **Checks:** run records `t365-esc-{oracle,tests,clippy,fmt,doclinks}` under `work/runs/<key>/`, run after this entry
  so the key covers it.
- **Platform:** unchanged: code evidence only; the Windows and macOS box stays unticked.

### Validation 4: 2026-11-17, re-architect (black box): FAIL

- PASS: oracle (`work/runs/64c247f-ea56223e43af1cab/t365-v4-oracle.result`), 28/28 tests, clippy, rustfmt, doc-links
  (`work/runs/64c247f-1c4b0be6741e7b95/`); citations, Covers and `tooling/index.md` complete; fresh mutation pass
  (`work/t365-validate4/`): 407 mutants, 134 killed, 244 compile errors, 29 survived; every Validation 3 target killed.
- FAIL: (1) L97 `2 => 28` survives (no test accepts a non-leap February id, `YYYY.MM.DD.N`); (2) `serve` answers 404 to
  any URL with a query (`respond()` keeps `?…`, `relative()` refuses `?`): live `GET /client/0.4.2-t365/?room=abc` 404
  (`work/t365-validate4/serve.out`), while versions.md keeps the query on reload and scene-management.md puts
  `scene=<name>` in every page URL. Sent back to the escalation agent (strip the query; tests for both).
- **Owner, 2026-11-17:** the Windows and macOS box closes on code evidence ("365 can code regardless"): the
  portability review and scan, no run on those systems required.

### Attempt 5 (escalation, after Validation 4): 2026-11-17, re-architect

- **Fixes in `tooling/release/src/lib.rs`:** (1) `respond` drops the query and any fragment before the path lookup and
  takes the cache policy from the path, so a reload into `<client base>/<version>/?scene=…` or `?room=…` is served
  (`versions.md#opening-the-game-during-a-match`); before, `relative()` refused the `?` and every such URL got 404.
  (2) HEAD answers with GET's headers (`Content-Length` included) and no body; other methods keep 404. (3) `range()`
  refuses a comma (`">=0.4.0, <0.5.0"`): the spec's form is space-separated comparators, which npm's `semver` reads and
  a comma form is not; the redundant first parse is gone with it (Attempt 4's equivalent L123/L124).
- **Tests:** `serve_ignores_the_query_and_answers_head` (real `serve` loop: `/client/0.4.2/?scene=lobby`, `?room=abc`,
  `index.html?v=1` and a `#fragment` give 200, `text/html` and the immutable header; `/client/channels/stable.json?x=1`
  gives `no-cache`; HEAD gives the JS type, `Content-Length: 20`, immutable and no body; HEAD on a missing file gives
  404 with no body); the dates test accepts `2026.02.28.1` and serves it immutable; `semver_ranges` accepts `>=0.4.0`
  and `^0.4.0` and refuses the comma form. 29 tests pass.
- **Mutation pass** (`work/t365-escalation/mutate.py`, copied from `work/t365-validate4/`, `run 0 410`): 140 killed,
  244 compile errors, 26 survived (`mutants.log`, classed in `survivors.tsv`; Attempt 4's files kept as
  `*-attempt4.*`). Killed: L97 (`2 => 28`), L125/L126 (comma refusal), L582 (query strip), L628/L629 (HEAD body),
  and every Attempt 4 target at its new number (L335, L336, L386, L442, L552, L605, the `run_in` block).
  `lib.rs` restored byte-identically: sha256 `f5a963051150e4ef860035c02539cdd69cdab5997ce717380f4e0c2485d9c3a1`.
- **Spec note:** `versions.md#who-requires-whom` shows only the space-separated range; one sentence saying "no commas"
  would make the refusal explicit there (outside this attempt's write scope).
- **Checks:** run records `t365-esc5-{oracle,tests,clippy,fmt,doclinks}` under `work/runs/<key>/`, run after this
  entry so the key covers it. Platform box unchanged (code evidence only).

### Validation 5: 2026-11-17, re-architect (black box): PASS

- **Oracle.** `work/runs/64c247f-4d7c685b3377c91b/t365-v5-oracle.result`: `PASS release check`. Tests 29/29, clippy
  `-D warnings` (native and wasm32), rustfmt `--check`, doc-links PASS (3239 citations, 41 Covers entries, 0 broken)
  (`work/runs/64c247f-b1a2f6e6f3dbc6fa/t365-v5-*.result`). `lib.rs` sha256 `f5a96305…c9d3a1` unchanged since.
- **Mutations.** Fresh one-line-removal pass over `lib.rs` L1-L714 (`work/t365-validate5/`): 410 mutants, 140 killed,
  244 compile errors, 26 survived, restored byte-identically. Every Validation 3 and 4 target killed. Survivors, none a
  spec rule: equivalent or redundant (L62, L63, L287, L323, L325, L387, L388, L587, L664), hardening (L268, L458, L459,
  L468, L469, L481, L482, L567, L568), unpinned MIME arms (L606, L609-L613), the wasm32 stub (L639), the empty channel
  name (L425; channel names still open in versions.md).
- **Live.** `serve` on a copy of `work/cdn` (`work/t365-validate5/serve.out`): version folders with a query give 200
  and the immutable header; channels and `releases.json` with a query give `no-cache`; `/` serves the `stable` client;
  HEAD gives headers and no body; missing files 404 `no-cache`; POST 404.
- **Citations.** `// spec:` on each rule and test; Covers lists `tooling/release/src/` and the four schemas; the
  no-commas range sentence matches `range()`.
- **Diff.** No invariant conflict; portability scan 0 findings in `tooling/release/`; platform box closes on code
  evidence (owner, 2026-11-17). Note: `tooling/index.md`'s `serve` text lacked HEAD and query handling: added at commit.
- **Verdict.** PASS.
