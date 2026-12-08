# T-556: WebGL 2 fallback renderer shell

- **Goal:** G4
- **Agent:** main loop, re-analyst workers, re-architect validator
- **Oracle:** from `apps/game`, `bun run e2e/run.ts --backend webgl2 --only <group>` for each of `dev:page`,
  `dev:match`, `dev:map-world_1`, `dev:map-iceland`, `dev:map-swamp`, `dev:effects`, `dev:kit`, `dev:materials` (one
  group per run: a comma list matches nothing and passes empty) shows no FAIL that the WebGPU run of the same group
  does not show, the frames it saves show the Classic scene, and the unit suites pass
  ([`../../architecture/validation.md`](../../architecture/validation.md))
- **Attempts:** 1/3
- **Depends on:** none

## Objective

A browser without WebGPU (Safari 26 on macOS Sequoia and older) plays the game on a WebGL 2 fallback shell, Classic
look only, instead of getting the refusal.

## Done when

- [ ] `engine/backends/` holds the backend selection and one shell per backend; no engine or scene imports a shell
- [ ] WebGPU stays the renderer wherever an adapter exists; WebGL 2 is used only without one, or with `?renderer=webgl2`
- [ ] A browser with neither backend gets the refusal, with a message that names both
- [ ] On WebGL 2 every graphics setting resolves to Classic and the options screen says why
- [ ] The e2e harness runs its groups on WebGL 2 (`--backend webgl2`) and the oracle groups pass
- [ ] INV-PLATFORM-001 carries the owner's 2026-12-08 amendment; ADR 0066 supersedes ADR 0002; the spec
      `docs/specs/game/engine/renderer-backends.md` lists what the WebGL 2 shell does not run

## Notes / evidence

- Cause of the report: Safari 26.5 build `20624.x` is the macOS Sequoia build; WebKit exposes `navigator.gpu` only on
  macOS Tahoe 26, iOS 26, iPadOS 26 and visionOS 26 (WebKit bug 299237; web.dev "WebGPU is now supported in major
  browsers"). No code change enables WebGPU there.
- Owner decisions, 2026-12-08: amend INV-PLATFORM-001 (WebGPU primary, WebGL 2 fallback only where WebGPU is
  missing); the fallback is three.js `WebGPURenderer` on its WebGL 2 backend (`forceWebGL`), sharing every TSL
  material, locked to the Classic preset.
- Measured 2026-12-08, RTX 3070, Chrome ANGLE/OpenGL: `?match&map=world_1&renderer=webgl2` draws terrain, sky, bot and
  the canvas HUD at 120 fps with no console error (`work/t-556/wgl-match-1.png`). three.js warns that MSAA with a shared
  depth texture falls back to single-sample on WebGL 2.
- Host finding: with `--enable-features=Vulkan` this host's Chrome composites no WebGL canvas at all (a plain red
  `webgl2` canvas is missing from the screenshot too). A WebGL 2 browser session drops that flag.
- The test target is Chrome's WebGL 2; Safari's WebGL 2 was not run here (no macOS host).

## Questions

None open.

## Attempt log

Append one entry per attempt ([`../../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1 (docs): 2026-12-08, re-analyst

- **Tried:** amended `INV-PLATFORM-001` in `docs/invariants/platform.md`, added accepted `docs/adr/0066-webgl2-fallback-shell.md` superseding `0002`, wrote `docs/specs/game/engine/renderer-backends.md` (and indexed it), minimally updated stale WebGPU-only/file-path statements in active docs, `AGENTS.md`, and `.agents/skills/botzin-browser/SKILL.md`, and added `.changeset/webgl2-fallback-shell.md`.
- **Checks:** `pnpm --filter @botzin/doc-links start check` → PASS (10153 citations, 645 Covers entries, 0 broken); `pnpm exec prettier --check docs` → PASS.
- **Next:** ready for independent validation alongside the T-556 implementation.

### Attempt: e2e `--backend webgl2` harness and eight-group run (re-analyst, 2026-12-08)

- **Did:** `apps/game/e2e/browser.ts` takes `--backend webgl2` / `BOTZIN_BACKEND=webgl2` (`backendName`, `withBackend`): the real-GPU session drops `--enable-features=Vulkan`, every `open` URL gets `renderer=webgl2`, the ADAPTER line adds `backend=webgl2` (WebGPU output unchanged). The backend-label checks in `run.ts`, `match.ts`, `perf.ts` expect `backendName()`. `classic.ts` prints a SKIP for its WebGPU goldens on webgl2 (no other group in scope compares goldens).
- **Result (WebGL 2):** PASS dev:kit, dev:materials. FAIL dev:page (probe flipped, D2), dev:match, map-world_1, map-iceland, map-swamp, effects (MSAA console warning, D1; match also the seam list, which fails on WebGPU too). Frames of page and match inspected: correct. Classification and causes: `work/t-556/webgl2-defects.md`; logs `work/t-556/e2e-dev-*.log`.
- **WebGPU:** `--only dev:page` PASS (`work/t-556/e2e-dev-page-webgpu.log`).
- **Not done:** no app code fixed (D1, D2 left for the app owner).

### Attempt 1 (app): 2026-12-08, main loop (Claude Fable 5.2)

- **Did:** `apps/game/src/engine/backends/` (`backend.ts`, `create-renderer.ts`, `webgpu-shell.ts`, `webgl2-shell.ts`,
  `output-settings.ts`, `renderer-error.ts`, `read-pixels.ts`); the `?renderer=webgl2` page knob; the backend label
  derived from the renderer; the Classic lock in `packages/graphics-presets` (`classicOnly`, rule
  `webgl2-classic-only`); the Options notice with the look rows hidden and the benchmark off; the refusal text in both
  locales. The Codex worker briefed for the Classic lock returned BLOCKED without edits, so the main loop did it.
- **Fixed after the harness run:** D1, the pipeline asks for no MSAA samples on WebGL 2 (`pipeline.ts`); D2,
  `readTargetPixels` returns rows top first on both backends (frame probe, `readFrame`).
- **Checks:** `pnpm --filter @botzin/game test` 3534 + 187 pass, 0 fail (`work/t-556/unit-game.log`);
  `pnpm --filter @botzin/graphics-presets test` 33 pass; typecheck clean in both.
- **Not done:** Safari's WebGL 2 was not run (no macOS host). The WebGL 2 frame has no anti-aliasing. The
  `dev:match` seam-list FAIL (`skyBox`, `sunPosition`) also fails on WebGPU and is not this task's.

### Attempt 1 (app), continued: 2026-12-08, main loop

- **Found by viewing frames, not by the e2e groups (they passed):** on WebGL 2 the snow of iceland was missing, the
  rain of swamp drew two white quads, and an explosion drew no particles plus a stray white triangle
  (`work/t-556/shots/webgl2-iceland.png`, `webgl2-swamp.png`, first `fx-webgl2-explosion.png`).
- **Fixed:** `createFloatRecords` (`render-kit/effects/float-records.ts`) gives the particle layers, the smoke trails
  and the trajectory aid a float texture on WebGL 2; the precipitation's state buffers are instanced storage
  attributes. Frames after: `work/t-556/shots/webgl2-iceland-2.png`, `webgl2-swamp-2.png`,
  `fx-webgl2-explosion.png` against `webgpu-iceland-2.png`, `webgpu-swamp.png`, `fx-webgpu-explosion.png`.
- **Harness:** `e2e/materials.ts` expects no MSAA samples on WebGL 2.
- **Not this task's:** WebGPU `dev:map-world_1` fails "console empty" on a 2x2 BC7 texture (`debris_inviso`); the
  untouched main tree fails the same way (`work/t-556/main-webgpu-dev-map-world_1.log`).
- **Not checked:** the lobby scene, the menu avatar preview and the other maps were not viewed on WebGL 2.

### Attempt 1 (app), closing: 2026-12-08, main loop

- **Renamed:** the shell folder is `apps/game/src/engine/backends/` (was `engine/renderer/`), so the kit's import guard
  (`render-kit/effects/kit-imports.test.ts`) no longer reads it as the legacy `src/renderer/` folder.
- **Onboarding:** the first-run Classic or Modern screen is skipped on WebGL 2 (`MenuContainer.tsx`); the profile
  stays unchosen. Test in `login-screen.dom.test.tsx`.
- **e2e, one group per run, WebGL 2:** `dev:page`, `dev:map-world_1`, `dev:map-iceland`, `dev:map-swamp`,
  `dev:effects`, `dev:kit`, `dev:materials` exit 0; `dev:match` fails only the seam-list check, as on WebGPU
  (`work/t-556/final-*.log`, `final-webgpu-*.log`).

### Validation: 2026-12-08, re-architect (Claude Opus), PASS

- **Verdict:** PASS, with one should-fix and four notes.
- **Fixed after it:** the `?preset=modern` switch and the debug `setPreset` seam refuse Modern on WebGL 2
  (`scenes/match/world.ts`); the WebGL 2 shell disposes its renderer when `init` throws; the Options screen reads the
  menu's `classicOnly` signal.
- **Left:** `createFloatRecords` picks its path from the page's selected backend, not from the renderer it draws with;
  right for every renderer `createRenderer` makes, wrong for an injected one.
- **Runs after the fixes:** WebGPU `dev:kit` exit 0; WebGPU `dev:map-swamp` fails only on the `debris_inviso` BC7
  texture, as the untouched main tree does; `dev:match` fails only the seam list on both backends
  (`work/t-556/post-*.log`).
- **Not run:** Safari itself (no macOS host); the lobby scene on WebGL 2; an allocation profile.
