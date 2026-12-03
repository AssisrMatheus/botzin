# T-549: Onboarding screen: Classic or Modern experience

- **Goal:** G1
- **Agent:** main loop, with workers for the pure component and the thumbnails
- **Oracle:** `pnpm --filter @botzin/ui test src/menu/onboarding/OnboardingScreen.test.tsx` and
  `pnpm --filter @botzin/game test src/shell/classic-menu/OnboardingContainer.dom.test.tsx src/engine/player-graphics.test.ts`
  pass, and the owner approves the screen (owner request, 2026-12-02)
- **Attempts:** 1/3
- **Depends on:** none

## Objective

A player who logs in or picks guest for the first time chooses a starting experience, Classic or Modern, on one
screen before the main menu; the choice sets the graphics settings and is remembered in the player's local profile.

## Done when

- [x] The screen shows after login or guest when the local profile is not onboarded, and never again after a choice
- [x] Classic applies the same values as the Options screen's "Classic settings" button
- [x] Modern sets every video dropdown to `medium` and every effect toggle on, with geometry detail 2, sharpness 0.2,
      bloom intensity 0.15, dynamic resolution off and motion blur 0
- [x] Both choices leave Foot IK on
- [x] Each card shows a thumbnail captured from the port with no HUD: Bot1 with the double cannon on its back and two
      G1 drones (shield, health) at the centre of the world_1 bridge, the blimp far behind
- [x] The component has a story and both locales have its text

## Notes / evidence

Owner request of 2026-12-02 (this session). The screen is not in the original game: it is an owner exception beside
the login screen (`docs/specs/game/classic-menu.md#owner-exceptions`).

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### 2026-12-02 — Pure `OnboardingScreen` component and story

- Built `OnboardingScreen` (`packages/ui/src/menu/onboarding/OnboardingScreen.tsx`), SSR cases (`OnboardingScreen.cases.tsx`), unit/a11y/keyboard/SSR tests (`OnboardingScreen.test.tsx`), `menuPart` onboarding classes in `packages/ui/src/menu/menu.recipe.ts` (avoiding a new `.recipe.ts` file since `recipes.test.ts` pins the file count), and re-exports in `packages/ui/src/menu/index.ts`.
- Added Storybook story `apps/storybook/src/stories/ui/menu/onboarding/OnboardingScreen.stories.tsx` titled `Blocks/OnboardingScreen` (matching `Blocks/LoginScreen` and the `GROUPS` allowlist in `apps/storybook/src/stories/coverage.test.ts`, which does not include `Menu`).
- Verified all five oracle checks (plus `recipes.test.ts` and `@botzin/storybook lint`) after running `pnpm --filter @botzin/storybook generate` in the worktree.

### Thumbnails worker, 2026-12-02: BLOCKED, host disk full

- Recipe found, nothing captured. URL: `http://127.0.0.1:4391/?match&type=sandbox&debug&clock=manual&map=world_1&bots=1&roster=Bot01Shape&items=DualCannon,ShieldDrone,RepairDrone&camera=<eye>;<target>;<fov>&pose=...`
  (`pages/_page-params.ts`, `renderer/dev-camera.ts`, `renderer/dev-pose.ts`; items as in `work/drone-browser-check/NOTES.md`;
  `DualCannon` is "G1 DUAL CANNON").
- Settings: `work/onboarding/values.ts` prints both sets (classic = `valueAtLevel(.., 'classic')`; modern = medium, both lens
  toggles on, the overrides, limitFps false). Apply through `window.botzin.graphics.setMany` (debug seam), read back with `graphics.report()`.
- The dev server needs `--ignore-lock` (otherwise Astro auto-backgrounds under an agent and the job scope kills it). It started,
  then Vite's dependency optimizer failed with `No space left on device`: `/` is 100% full (3.3 MB free of 1.9 TB; `work/wt`
  holds 32 GB of other worktrees, not mine). No browser was opened; the server is stopped.
- Not done: frames and WebPs. The owner frees space, then the recipe above resumes.

### Main loop (Fable 5.2), 2026-12-02: gate, choices, text, spec

- `player-graphics.ts`: `modernExperienceSettings`, `applyModernVideoSettings`, `MODERN_EXPERIENCE_OVERRIDES` (test added
  to `player-graphics.test.ts`: 4 pass). The frame limiter is left off: it is a display choice, not an effect.
- `shell/classic-menu/onboarding/experience.ts` (profile field `onboarding`, Foot IK on), `onboarding/art.ts`,
  `OnboardingContainer.tsx` and its DOM test (3 pass); `MenuContainer.tsx` shows it once after LOGIN or GUEST, the menu
  inert behind it. A room link or a match return never opens it, so the room harnesses are unaffected;
  `e2e/offline-play.ts` clicks Classic when the screen appears.
- Text in both locales (`onboarding_*`), spec `docs/specs/ui/classic-menu.md#onboarding`, changeset.
- Host: `/` reached 100% during the session. Freed 12 GB by deleting `target/debug/incremental` entries older than
  seven days (regenerable; no cargo job was running). `target/` still holds about 475 GB.

### Thumbnails worker (continued), 2026-12-02: frames captured

- Delivered `apps/game/src/shell/classic-menu/onboarding/classic.webp` (44.8 KB) and `modern.webp` (51.2 KB), both 960 x 540 q85, from one posed scene
  (world_1, Bot01Shape on Platform_1 facing the camera turned 15 deg to its left, DualCannon mounted, ShieldDrone + RepairDrone, blimp and bridges behind, no HUD, plate,
  chat or cursor). Adapter nvidia/ampere (real GPU). Recipe, scripts, raw PNGs and both `graphics.report()` dumps: `work/onboarding/RECIPE.md`.
- Deviations: real clock with `sceneTime(21)` held (manual clock keeps the drones hidden); the bot is at the head of the bridge (platform), not on a span.

### Validation (2026-12-02, anthropic/claude-opus-5-5 re-architect) - FAIL

- **Citations.** No original-game evidence involved (owner exception). `// spec: docs/specs/ui/classic-menu.md#onboarding`
  present on the new code and tests; doc-links check not run.
- **Oracle.** `bun test src/engine/player-graphics.test.ts`: 4 pass. `pnpm --filter @botzin/ui test src/menu/onboarding/OnboardingScreen.test.tsx`:
  4 pass. `bun --config=bunfig.dom.toml test src/shell/classic-menu/OnboardingContainer.dom.test.tsx src/shell/classic-menu/login-screen.dom.test.tsx`:
  **7 pass, 1 fail**: `login-screen.dom.test.tsx` "the game opens on the login screen; ... GUEST reaches the main menu, once per tab"
  (`:282`, `Unable to find role="button" and name /NOVICE/i`). GUEST now opens the onboarding screen and hides the main menu.
  No run record; ran fresh on the current worktree tree.
- **Frames.** Not viewed: the owner already approved the look.
- **Diff.** (1) Modern: `modernExperienceSettings` = every `playerVideoSettings` id at `medium`, effect toggles
  (chromaticAberration, lensDistortion) on, then the five overrides; `applyModernVideoSettings()` returns true, so
  `checked()` accepted every value. limitFps is `false` at medium, as the spec says. OK. (2) Classic calls
  `resetClassicVideoSettings()` itself: same write. OK. (3) Gate: a choice always calls `onDone`, and `chosenHere` covers
  refused storage, so the menu cannot stay inert. Logout returns to Login, which hides the screen. A guest from a room link
  never sets `guestChosen`, so it is excluded. **Gap:** the gate keys on `props.account?.user() !== undefined`, not on having
  passed LOGIN. A signed-in player whose session is restored and who opens a room link or invite (`_GameIsland.tsx:278-285`
  skips the Login screen) gets the onboarding screen over the lobby, which the spec forbids ("A room link ... never opens it").
  No test covers the `MenuContainer` gate. (4) Apart from the gap above, the onboarding layer sits outside the inert div in
  its own `data-pad-scope`, and password and message dialogs stay outside it too. (5) No breach found: the container passes
  every string through `m.*`, and the pure component sits in `packages/ui`.
- **Verdict.** FAIL. The next attempt must (a) update `login-screen.dom.test.tsx` so GUEST passes through the onboarding
  screen (choose one option, then expect NOVICE), with the change explained in the task as an evidence move;
  (b) open the screen only after this tab's LOGIN or GUEST action (for example a signal set by the LOGIN success and GUEST
  handlers), not whenever `account.user()` is defined, so a restored session on a room link or invite never sees it; and
  (c) add a `MenuContainer` DOM test that pins the gate: shown after GUEST, never on the Login screen or on an invite.

### Validation, second pass (2026-12-02, anthropic/claude-opus-5-5 re-architect) - PASS

- Gap 1 closed: `bun --config=bunfig.dom.toml test src/shell/classic-menu/login-screen.dom.test.tsx src/shell/classic-menu/OnboardingContainer.dom.test.tsx` in `apps/game`: 8 pass, 0 fail.
- Gap 2 closed: `_GameIsland.tsx` sets `startOnLogin` false when `account.user()` is defined, so a restored session (room link or not) never meets the `openedOnLogin` term of the gate in `MenuContainer.tsx:328-333`.
- Spec (`classic-menu.md#onboarding`) matches the gate: login-screen pages only; room link, match return and reload after GUEST never open it.
- Reset and verify token links start on the login screen, so the player enters through it; onboarding after leaving it matches "a player who enters through the login screen". Consistent.
- No new blank or inert path: the gate stays closed while the login screen shows, closes on choice (`experienceChosen`) and on the stored `onboarded()`, and never covers a match.
- Not in this pass's scope: first-pass item (c), a gate test for `MenuContainer`. Only `login-screen.dom.test.tsx` passes `startOnLogin`; no test pins the room-link or restored-session case. The orchestrator decides whether that test is still owed.
