# T-554: Positional audio player setting

- **Goal:** G5
- **Agent:** re-analyst (two workers: UI and game), re-architect validator
- **Oracle:** `pnpm --filter @botzin/ui test src/lobby` and, in `apps/game`, the tests beside the edited files
  (`player-settings.test.ts`, `option-levers.test.ts`, `OnboardingContainer.dom.test.tsx`,
  `render-kit/audio/sound-player.test.ts`, `scenes/match/audio.test.ts`), each with new cases that pin the rules below
- **Attempts:** 1/3
- **Depends on:** none

## Objective

A player switch, **Positional audio** (owner, 2026-12-04), that today changes only the blimp's engine loop: off plays
it as the original does, on fades it with distance.

## Done when

- [x] `positionalAudio: boolean` is stored in the player settings (`engine/player-settings.ts`) beside `footIk`. A
      stored profile without the field reads off when its `onboarding` record says `classic`, else on.
- [x] Off (the original): the blimp loop keeps today's graph and gate, the `inverse` panner with reference 50 and
      maximum 100 and gain 0 at or beyond the maximum. On: the loop's gain falls smoothly from full at the reference
      distance to 0 at the maximum distance (the PannerNode `linear` model with the datablock's own distances), with no
      step at the maximum. No other sound changes in either state.
- [x] A stored change applies to a running match without a reload (`onPlayerSettingsChange`), and stops following with
      the scene.
- [x] Both menus write it, as Foot IK does: the lobby settings drawer (a switch) and Classic Options, More settings
      (an Audio group; `option-levers.ts` row `player.positionalAudio`). Strings in English and Portuguese.
- [x] A dev/debug lever overrides the setting until reload, as `groundDrop.mode` overrides Foot IK; a production build
      has no lever (INV-LEVERS-002).
- [x] Onboarding: Classic stores it off, Modern stores it on.
- [x] The story of the drawer shows the switch; specs updated (`engine/audio.md`, `shell.md` Audio, `classic-menu.md`
      Onboarding and Options access, `quality-tiers.md` player preferences) and a changeset added.

## Notes / evidence

- The template is Foot IK (T-537): `docs/specs/game/engine/animation.md#foot-ik-setting`.
- The blimp's distances: `AudioActorHalfLooping3d`, `apps/game/src/scenes/match/data/audio-table.ts:75`.
- Message keys agreed between the two workers: `port_lobby_settings_positional_audio`, `menu_audio_positional_audio`,
  `menu_section_audio`. Drawer prop `onPositionalAudioChange`, value field `positionalAudio`.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt (UI half) — re-analyst, Sonnet 5.5

- Added the Positional audio switch (audio section) to `LobbySettingsDrawer`, `positionalAudio` to `LobbySettingsValue`, `onPositionalAudioChange` through `LobbyOverlay`; three messages in en and pt-BR, `port_lobby_settings_positional_audio` registered in `lib/messages.ts`; cases, tests (toggle calls the callback) and a `PositionalAudioOff` story.
- `pnpm --filter @botzin/ui test src/lobby`: 32 pass. `pnpm --filter @botzin/storybook test`: 475 pass (after `pnpm --filter @botzin/storybook generate`; the worktree lacked the git-ignored paraglide output). Baselines not re-blessed. `apps/game` untouched.

### Attempt 1: re-analyst (Sonnet 5.5), game half

- Done: `positionalAudio` in `player-settings.ts` (default from the `onboarding` record); `DistanceModel` and a per-loop
  holder in `sound-player.ts` (panner written only on change); `render-kit/audio/audio-params.ts` (setting, `audio.positional`
  lever, followers) bound in `match-params.ts`; `scenes/match/audio.ts` follows it for `SFX_Dirigible` only and unsubscribes
  on dispose; `option-levers.ts` row `player.positionalAudio` (Audio group, Video tab); onboarding Classic off / Modern on;
  `Lobby.tsx` passes `onPositionalAudioChange`; specs and changeset.
- Checks: `bun test` in `apps/game` on `player-settings`, `option-levers`, `render-kit/audio/`, `scenes/match/audio`,
  `match-params` pass; `OnboardingContainer.dom.test.tsx` 3 pass; `pnpm typecheck` in `apps/game` clean. Other failures in a
  wider run need a DOM or `work/scripts/decompiled` and are unrelated.
- Left for the UI worker: the drawer component, its story and the unticked Done-when line 4 and 7 (drawer part).

### Validation — re-architect (Opus 5.5), 2026-12-04: FAIL

- Checks: `pnpm --filter @botzin/ui test src/lobby` 32 pass; `apps/game` bun on the six named files 86 + 3 (dom) pass;
  `pnpm --filter @botzin/game typecheck` clean; `pnpm --filter @botzin/doc-links start check` PASS (0 broken).
- **Lint FAIL** (`perfectionist`, all fixable): `apps/game` `engine/player-settings.ts:18,33,91`,
  `engine/player-settings.test.ts:47`, `render-kit/audio/sound-player.ts:54,72`, `scenes/match/audio.ts:56`,
  `scenes/match/match-params.ts:14`, `scenes/match/match-params.test.ts:20`; `packages/ui`
  `lobby/overlay/LobbyOverlay.tsx:84`.
- Behaviour from the diff: off keeps `inverse`, ref 50, max 100 and the max-distance gate (unchanged `aim` defaults and
  `update` gate); on is `linear` with rolloff 1, so gain is 0 at 100 and the gate adds no step. Live change writes the
  panner once (`shownModel` guard, no allocation in `update`); default from the onboarding record and onboarding
  Classic off / Modern on hold; lever bound only through `context.debug?.levers` (absent in production).
- Mutations (each undone, files compared byte-equal): default-from-onboarding, onboarding choice, live panner write,
  per-tick rewrite, initial model, aim default, Options row: each fails a test. **Not pinned:** removing
  `stopSettings()`/`stopPositional()` from `dispose` (`scenes/match/audio.ts:583-584`) passes every test (the
  post-dispose check reads a disposed player's panner); giving `blimpModel` to every tracked loop
  (`scenes/match/audio.ts:344`, bot loops included) passes every test (no test that a non-blimp tracked loop stays
  `inverse` with the setting on).
- Done-when lines 4 and 7 are still unticked although the drawer, story, specs and changeset exist; changeset is well
  formed (`@botzin/game`, `@botzin/ui` minor; `@botzin/i18n` gets the workflow's automatic patch).

### Fix after validation: 2026-12-04, main loop (Fable)

- **Tried:** the validator's three gaps. `eslint --fix` on the ten `perfectionist` errors; a follower count on the
  resolved value and on the stored settings (`positionalAudioFollowers`, `playerSettingsFollowers`) with a test that a
  disposed scene leaves none; a test that a tracked loop of another profile keeps `inverse` with the setting on.
- **Oracle:** `bun test src/scenes/match/audio.test.ts src/render-kit/audio src/engine/player-settings.test.ts` → 71
  pass. Each of the validator's mutations (drop `stopSettings()`, drop `stopPositional()`, give `blimpModel` to every
  tracked loop) now fails a test; the file was restored byte-equal after each. Lint and typecheck of the edited files
  are clean.
- **Learned:** other tests in `audio.test.ts` never dispose their match, so a check through the resolved value sees
  their followers; counting followers before and after is the check that holds.

### Follow-up: 2026-12-04, main loop (Fable)

- **Tried:** the closing e2e run showed the harness profile (onboarding record `e2e`, no stored settings) would read
  on, so the audio check's `inverse` filter (`e2e/audio.ts`) could not match the blimp loop. The default is now: on
  with no onboarding record or a Modern one, off for any other record. This replaces the first Done-when line's rule.
- **Oracle:** `bun test src/engine/player-settings.test.ts src/scenes/match/audio.test.ts
src/shell/classic-menu/option-levers.test.ts` → 48 pass.
- **Learned:** that e2e check (`{"blimp":0}`) already failed before T-554 in the closing runs of 2026-11-28 and
  2026-11-30, so it does not yet confirm the fix in a browser.
