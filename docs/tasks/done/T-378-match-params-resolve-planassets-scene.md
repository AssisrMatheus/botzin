# T-378: Match params, `resolve`, `planAssets`, the scene state

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `resolve.test.ts` (valid input, malformed input, mismatched `client`/`assets` → `VersionMismatchError`, unknown map, bad room fragment), `plan-assets.test.ts`, `state.test.ts` (each case, the exhaustive default, the JSON round trip, scene-management.md "Tests"); `bun run e2e/run.ts --mode bots`, `--mode difficulty`, `--mode scenario` PASS (the params the singletons carried).
- **Attempts:** 2/3
- **Depends on:** T-376.
- **Parent:** T-370

## Objective

the plain-data contract of the match and its pure parts, unit-tested, before anything runs through them.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370c"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the plain-data contract of the match and its pure parts, unit-tested, before anything runs through them.
- **Creates:** `scenes/params.ts` `match` entry (`versions`, `map`, `room`, `setup` incl. seed, bots per player,
  difficulty, items, scenario name; debug knobs `script`, `aim`, `idle`, `shots`, `lag`, `clock` as a `debug` field:
  Q6); `scenes/match/resolve.ts` (narrows `unknown`; room and transport plan; version checks: `dev` only, Q2);
  `scenes/match/plan-assets.ts` (pure; empty lanes while assets come from `/__dev/`, Q3); `scenes/match/state.ts`
  (phase, net status, failure message, versions; actions `match/opponentJoined`, `match/opponentLeft`,
  `match/stopped`, `match/over`, plus the shared `scene/*`; effects `writeActiveMatch`, `clearActiveMatch`,
  `publishNet`); `scenes/match/scene.ts` exporting `resolve` and `planAssets` only (not registered yet).
- **Changes:** `shell/Game.tsx` builds the match input from the URL (one parse function, tested) and passes it to
  `resolve`, then calls `createMatchEngine` with the resolved data instead of `MatchOptions`; the global
  `chooseBotsPerPlayer`/`chooseDifficulty`/`chooseItems` module singletons become fields read by `match-setup.ts` from
  params (the files move to `scenes/match/sim/` or `data/`). `params.ts` loses its two eslint-disable lines.
- **Stays:** everything at run time; `registry.ts` keeps its disable until T-379.
- **Depends on:** T-376.
- **Oracle:** `resolve.test.ts` (valid input, malformed input, mismatched `client`/`assets` →
  `VersionMismatchError`, unknown map, bad room fragment), `plan-assets.test.ts`, `state.test.ts` (each case, the
  exhaustive default, the JSON round trip, scene-management.md "Tests"); `bun run e2e/run.ts --mode bots`,
  `--mode difficulty`, `--mode scenario` PASS (the params the singletons carried).
- **Allocation sites:** none (action path only).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Attempt 1: 2026-11-18, main loop

- **Created:** `scenes/params.ts` `match` entry (`versions`, `map`, `room`, `setup`, `debug`; both `eslint-disable` lines
  gone); `scenes/match/url-params.ts` (`matchParamsFromUrl`, the one function that reads the URL form);
  `scenes/match/resolve.ts` (`readMatchParams`, `resolveMatch`, `MatchInputError`, the `fetchText` and
  `planTransport` capabilities); `scenes/match/plan-assets.ts` (empty lanes, Q3); `scenes/match/state.ts` (phase, net
  status, failure, room id, versions, `recordActive`; actions `match/opponentJoined`, `opponentLeft`,
  `connectionFailed`, `over`, `stopped` and the shared `scene/*`; effects `writeActiveMatch`, `clearActiveMatch`,
  `publishNet`); `scenes/match/scene.ts` exporting `resolve` and `planAssets` (not registered);
  `shell/match-input.ts` (the query and fragment, untouched).
- **Changed:** `shell/Game.tsx` passes `matchInputOf(location)` and the page URL to `createMatchEngine`, and no longer
  parses or records any match choice; `renderer/match-engine.ts` calls `resolveMatch` first and takes the room, the
  transport plan, the setup document and the knobs from its data (`MatchOptions` is `bus`, `canvas`, `href`,
  `input`); it fills the page's versions into a URL input as the manager will. The module singletons are gone
  (`chooseBotsPerPlayer`, `chooseDifficulty`, `chooseItems`, `chooseScenario` and their `chosen*` readers):
  `hotSeatSetup` takes every choice as an argument, with the lobby's `DEFAULT_*` as defaults.
- **Moves** (`work/t-360/t368-move.py setup-options`, `map-param`): `match/{bot-count,difficulty,items,scenario,scenario-load}.ts`
  and `shell/map-param.ts`, with their tests, into `scenes/match/sim/`; `match/` keeps only `interpolation.ts`
  (T-386). `DEFAULT_MAP_ID` sits in `sim/map-param.ts`; `scenes/params.ts` is types only again, and file-layout.md and
  scene-management.md say so (T-377 had put the constant there for the shell, which no longer reads it).
- **Decisions the plan left open:**
  - The shell cannot import `scenes/match/` (import zone), so the URL is read inside the scene: input with a `url` is
    the URL form, any other input must already be params; both are then checked by one rule.
  - `resolve` is strict where the URL reading is lenient: a seed, `idle`, `shots` or `lag` that is not a number was
    `NaN` in the setup before and is now a `MatchInputError` naming the field, before anything is allocated.
  - "Unknown map" in `resolve` is a map that is not a plain stem; a stem the content does not describe is still
    refused when the match loads its content (`readMapEnvironment`), until the world boot gives `resolve` the content
    (T-389).
  - The transport plan is a capability (`planTransport({ joining, relay })`), because the plan depends on the build's
    configuration and allowlist; `net/select-transport.ts` `planTransport` and `configuredRelayUrl` accept those two
    values in place of a page URL (`RelaySource`), nothing else changed there.
  - `match/connectionFailed` is a fifth action: the status `failed` needs one.
  - A later `match/stopped` replaces the failure message, as each `stop` does today; the reducer is not wired yet
    (T-381), `match-engine.ts` keeps its own variables.
  - `scenes/registry.ts` stays empty; its map is typed `Partial` until the match is registered (T-379).
- **Tests changed (named, with reason):**
  - `sim/difficulty.test.ts`, `sim/items.test.ts`, `sim/scenario.test.ts`: the cases that set a singleton and read it
    back through `hotSeatSetup` now pass the choice as an argument, and pin that a setup given none uses the default
    and that a loaded scenario is not remembered.
  - `sim/trajectory-flight.test.ts`: its `chooseDifficulty` calls are removed; it already passed the mission type.
  - `debug/dev-inspector.test.ts` and `renderer/dev-camera.test.ts`: the source patterns follow `new URL(href)` (was `page.href`).
- **Docs:** `docs/specs/game/scenes/match.md` gains "Params", "Resolve", "State" and "Assets" and its layout rows;
  `docs/architecture/scenarios.md`, `docs/research/match-rules.md`, `docs/research/second-map.md` follow the moves.
- **Checks:** `tsc` clean on this task's files; ESLint clean; `bun test src/scenes src/shell src/engine/scenes src/debug`
  459 pass (`resolve.test.ts` 61, `state.test.ts` 17, `url-params.test.ts` 9, `plan-assets.test.ts` 3,
  `match-input.test.ts` 1); doc-links PASS (56 Covers).
- **Browser oracle** (scope-only worktree with this task's paths and T-367's transport packages, real GPU; records in
  `work/t378/runs/`): `e2e/run.ts --mode bots` PASS, `--mode difficulty` PASS (key `776c74f-0c34b524cf994a10`),
  `--mode scenario` PASS (key `776c74f-1fc82bb0aae0c4fe`: one test file was synced into the worktree between the
  runs). `bun test src e2e` there: 1523 pass, 2 fail, neither from this task: `renderer/loaded-world.test.ts` (no
  `agent-browser` on a plain `bun test` PATH, as before) and `engine/assets` "an index naming another version" (the
  worktree holds HEAD's `engine/` while `work/cdn` is already republished with T-395's dated versions).

### Validation 1: 2026-11-18, re-architect (black box) - FAIL

- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3512 citations in 762 files, 56
Covers entries, 0 broken`. New files cite `docs/specs/game/scenes/match.md` (`#params`, `#resolve`, `#state`,
  `#assets`) and `state.md`; match.md `## Covers` lists `scenes/match/` and `shell/match-input.ts`. The moved files
  keep their `gamelobby.cs` citations (diffed against HEAD: only the singletons and their comments removed).
- **Oracle.** Run records `work/t378/runs/776c74f-0c34b524cf994a10/t378-{bots,difficulty}.result` and
  `776c74f-1fc82bb0aae0c4fe/t378-scenario.result`: `PASS game e2e`, `ADAPTER [real] nvidia/ampere`, exit 0. Accepted:
  the only file changed after the runs began is `renderer/dev-camera.test.ts` (13:28 UTC, a source-pattern test the
  browser runs never read); no runtime file of this task changed since. Unit record `t378-unit` exit 1 with the two
  failures the Attempt log names (outside this task). Mutation oracle fixed by this validator under
  `work/t378/oracle/` (84 mutants, `command.txt`, `equivalent.md`, `README.md`); run-1 (`work/t378/oracle/run-1.log`,
  four worktree shards, baselines pass): 77 killed, **7 survived, none equivalent**: R02 (`readVersions` sim type
  unchecked: `readMatchParams` returns a numeric sim), R04 (`debug.clock` missing accepted), R08 (`lagMs` -0.5
  accepted: no test passes a negative lag), R24 (`url.search` type unchecked), R32 (`fetchText` called without
  `context.signal`: no test checks the signal's identity), S15 (`selectIsRunning` true when stopped), T02 (a
  `RelaySource` object's `joining` ignored by `planTransport`).
- **Frames.** None compared (no look change).
- **Diff.**
  - Q1 behaviour: room, transport plan (`joining` = `room.kind === 'join'`, as `isJoining`), setup document (same
    `hotSeatSetup` values, defaults equal the old singletons' initial values), knobs and order of failure all match HEAD,
    except the named refusal (non-integer or negative seed/idle/shots, non-finite or negative lag; match.md "Resolve"
    states it) and one unnamed change: a whitespace-only `?relay=` now reads as no relay (`url-params.ts:26` `present`)
    where HEAD's `configuredRelayUrl` passed it on and `planTransport` refused it. No e2e or doc relies on the old
    leniency: every e2e URL passes integer constants; `seed=x`, `idle=a`, `lag=b`, `shots=c` appear only in this task's
    unit tests.
  - Q2 scenario error: same message, same `renderer/failed` with status `error`, no match (`Game.tsx` returns on the
    engine's Error); it now surfaces after the live registry is installed, which changes nothing the player sees.
  - Q3/Q4 state (FAIL): `opponentJoined` (`state.ts:108`) accepts a join after `match/opponentLeft`: net goes back to
    `playing` and `writeActiveMatch` is emitted again, where `match-engine.ts:2470` returns early once a session exists
    (status stays `left`, no record). A second join while playing emits a duplicate `publishNet` and returns a new
    reference with equal content (state.md "State is plain data" 2); the engine does nothing. `opponentLeft`
    (`state.ts:131`) ignores a leave after a stop, while `match-engine.ts:2583` still publishes `left`. match.md:89
    says the engine "keeps the same rules": it does not. `recordActive` (`state.ts:56`) is derivable: in every
    reachable state it equals `net === 'playing' && phase === 'playing'` (state.md rule 3: a selector, not a field).
    Effects are plain data, the default is exhaustive, the JSON round trip is tested.
  - Q5 import zones: shell imports only `shell/`, `engine/`, `debug/`, `renderer/` (dynamic) and no `scenes/` file; the
    pure scene files import no `shell/` module; the only classes extend `Error`; no new game rule (the 1..2 bots and
    `u32` seed checks restate `gamelobby.cs:168-183` and the sim's setup type).
  - Q6: `Partial` registry with `loadSceneDefinition` returning `UnknownSceneError` for an unregistered name is sound;
    `SceneName = keyof SceneParams` is a string literal union, so `& string` was redundant. Gap: scene-management.md
    "The registry" still shows only `satisfies Record<keyof SceneParams, …>` and says nothing of the interim `Partial`;
    T-379 does not say it restores the exhaustive `satisfies`.
  - Commit coupling: `match-engine.ts:134` imports `localVersions` from `net/select-transport.ts`, which exists only in
    the other worker's uncommitted version-gate lines; this task cannot land before that one.
- **Verdict.** FAIL. The next attempt must: (1) make the reducer equal `match-engine.ts`'s rules or name each
  divergence as intended in match.md "State" (rejoin after `left`; second join; leave after stop) and return the same
  reference when nothing changes; (2) make `recordActive` a selector, or show a reachable state where it differs from
  `net === 'playing' && phase === 'playing'`; (3) kill R02, R04, R08, R24, R32, S15, T02 with tests (run
  `work/t378/oracle/command.txt`; the oracle is fixed, do not edit it); (4) name the whitespace `?relay=` change in
  match.md or keep HEAD's behaviour; (5) note the interim `Partial` in scene-management.md "The registry" and in
  T-379. The browser records need no rerun unless runtime files change.

### Attempt 2: 2026-11-18, main loop (Validation 1's gaps)

- **Reducer equals the engine** (`match-engine.ts` `joined`, `left`, `stop`, the `netStatus` and `recordActive`
  variables, read line by line): a join counts only from `waiting` or `failed` (a second join, or a peer that leaves
  and comes back, returns the same state: `match-engine.ts:2470`); a leave counts whenever the status is `playing`,
  also after a stop or the end (`:2583`); a connection failure shows whenever the status is `waiting`.
- **`recordActive` is gone:** `selectHoldsRecord` derives it (`net === 'playing' && phase === 'playing'`); the clear
  is emitted when a transition leaves that condition. match.md "State" states the rules and no longer claims more.
- **Survivors:** R02 (a wrong sim type is the shape error, by message), R04 (a missing `clock`), R08 (`lagMs` -0.5),
  R24 (a `url` whose `search` or `hash` is not text), R32 (the transition's signal by identity), S15
  (`selectIsRunning` after a stop), T02 (`joiningOf`, a small exported function in `net/select-transport.ts` holding
  the expression, tested with both forms; `configuredRelayUrl` tested with the params form).
- **Named change undone:** a whitespace-only `?relay=` is again a relay URL the plan refuses; only an empty one leaves
  the build's choice (`url-params.ts`).
- **Docs:** scene-management.md "The registry" says the map is `Partial` until T-379, and T-379 notes restoring it.
- **Oracle anchors:** the rewrite of `state.ts` and the relay line move 11 anchors of `work/t378/oracle/mutants.json`
  (`mutate check-list`: U11, S02 to S06, S08 to S10, S13 not present; S15 now occurs twice). The worker does not edit
  the oracle: the closing validator re-anchors them to the same rules in the new code before its run.
- **Commit order:** after T-367 (`match-engine.ts` imports `localVersions` from its lines).
- **Checks:** `tsc` and ESLint clean; `bun test src/scenes src/shell src/debug src/renderer/dev-camera.test.ts` 454
  pass; doc-links PASS. The browser records stand: no file a browser mode reads changed except `url-params.ts`'s relay
  line and `net/select-transport.ts`'s `joiningOf` (same expression), neither read by a local match.

### Validation 2 (closing): 2026-11-18, re-architect (black box) - PASS

- **Oracle anchors.** The validator re-anchored 11 mutants in `work/t378/oracle/mutants.json` (U11, S02, S04, S06,
  S08 to S10, S13, S15: same intent, new anchors; S03 and S05 replaced, because Validation 1 asked for those rules to
  follow the engine: S03 now puts back the old phase guard on a connection failure, and S05 writes the record on any
  networked join). The other 73 are unchanged byte for byte. The run-1 list is saved as `mutants.run-1.json`, and the
  changes are written up in the oracle `README.md`. `mutate check-list`: `PASS` with 84 mutants and 0 anchor problems.
- **Oracle.** `work/t397/oracle/bin/mutate-v2 run` with `command.txt`'s arguments and `--out work/t378/oracle/run-2`
  (log `work/t378/oracle/run-2.log`, four worktree shards, every baseline passed): `PASS mutate: every mutant killed`,
  84 of 84 killed, 0 survivors. Validation 1's seven survivors are each killed by a named test: R02 (`sim: 1`), R04
  (no clock), R08 (`lagMs: -0.5`), R24 (`search: 1`), R32 (`fetched[0].signal` checked against `context.signal` by
  identity), S15 (`selectIsRunning` after a stop), T02 (`joiningOf` in both forms).
- **Browser records stand.** The records are `work/t378/runs/776c74f-0c34b524cf994a10/t378-{bots,difficulty}.result`
  and `776c74f-1fc82bb0aae0c4fe/t378-scenario.result`, all `PASS game e2e` on the real GPU. Only three non-test files
  changed after the runs (13:27 to 13:29 UTC), found with `find -newermt` over `src`, `e2e` and both transport
  packages. None of them changes what the three local-match modes run:
  - `state.ts` is imported by no runtime module.
  - `url-params.ts` reads `relay` only inside `roomOf`, which a local match never reaches.
  - `joiningOf` is HEAD's expression moved into a function.
- **Validation 1's points.**
  - (a) The reducer now matches `match-engine.ts` on each rule:
    - Join: only from `waiting` or `failed` (`:2470` `netSession` guard).
    - Leave: only while `playing`, also after a stop or the end (`:2586`).
    - Connection failure: only while `waiting` (`:2655`).
    - Stop: replaces the message and clears the record once.
    - Over: clears once.
      The two remaining divergences are both named in match.md "State": a join after a stop or after the end writes no
      record ("while the match still runs"), and the engine's second, idempotent clear at a later leave is not repeated.
  - (b) `recordActive` is now the selector `selectHoldsRecord`. Observation, not a gap: `phase === 'stopped'` holds
    exactly when `failure !== null` in every reachable state. `phase` as a whole cannot be derived (`over` versus
    `playing`), so rule 3 holds.
  - (c) `url-params.ts:42`: an empty `?relay=` gives null (the build's choice), and a blank one is passed on for the
    plan to refuse, as at HEAD's `configuredRelayUrl`.
  - (d) scene-management.md:52 and T-379:66 both name the interim `Partial`.
  - (e) The tests exist and are meaningful: `state.test.ts` has 17 named cases covering each rule above.
- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3514 citations in 762 files, 56
Covers entries, 0 broken`. `state.ts` cites match.md, state.md and versions.md, and match.md `## Covers` lists
  `apps/game/src/scenes/match/`.
- **Frames.** None (no change to how anything looks).
- **Diff.** No findings against the invariants or owner rules. The commit order still applies: this task lands after
  T-367, because `match-engine.ts` imports `localVersions`.
- **Verdict.** PASS.

### Orchestrator check: 2026-11-18 (after Validation 2)

- T-367's validator saw `e2e/run.ts --mode mvp` at 0/7 with "Invalid room fragment" on a page, in a worktree made while
  this task's attempt 2 was being written. Rerun on the final files of both tasks (scope-only worktree, real GPU, key
  `d467e2b-f3df17ecfede8224`, `work/t378/runs/mvp/`): **MVP 7/7 PASS**. The earlier failure was the half-edited tree.
