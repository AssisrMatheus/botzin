# T-537: Foot IK as a player setting in Options

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** the Options tests pass (`pnpm --filter @botzin/ui test` for the changed component, the game's settings tests), and `bun apps/game/e2e/foot-ground.ts --both-feet --only swamp-steep-1` passes `foot-ground-both` with the setting on and prints the drop's gaps with it off, the setting read from the stored settings and not from a lever
- **Attempts:** 1/3
- **Depends on:** T-535, T-536

## Objective

Players turn foot IK on and off in Options (owner, 2026-12-01: "IK is a lever & settings on options to
enable/disable"); the lever stays for development.

## Done when

- [x] Options shows a "Foot IK" on/off setting in both languages, stored with the other graphics settings, default on, applied without a reload
- [x] Off means mode `drop` (the body still rests on the ground, no leg solve); on means `ik`. The `groundDrop` lever (`off`, `drop`, `ik`) still overrides it in development and debug builds and is absent from production (INV-LEVERS-002)
- [x] The setting exists in a production build (it is a setting, not a lever) and follows the settings rules of the Options screen in both menus (Classic options and the modern shell) where graphics settings appear
- [x] Component story and tests per `docs/best-practices/ui.md` (INV-UI-001); specs updated

## Notes / evidence

## Questions

- 2026-12-01 (orchestrator's reading, to confirm): "off" keeps the no-IK ground drop instead of going back to the
  original's floating feet; the lever's `off` remains for comparisons.

## Attempt log

### 2026-12-01, attempt 1 (re-analyst, Claude)

- **Template followed.** The lobby drawer's Shadows switch (`engine/player-settings.ts` → `LobbySettingsDrawer` →
  `Lobby.tsx` `configure`); Classic Options rows come from `shell/classic-menu/option-levers.ts`. `footIk` (default
  true) joins `PlayerSettings`; `writePlayerSettings` now notifies `onPlayerSettingsChange` listeners.
- **Rows.** Lobby drawer: a Foot IK switch after Post-processing (`onFootIkChange`, also on `LobbyOverlay`). Classic:
  Video tab, More settings, group Animation, row `player.footIk` (boolean), written through `writePlayerSettings`, not a
  lever. Strings `port_lobby_settings_foot_ik`, `menu_video_foot_ik`, `menu_section_animation` in en and pt-BR.
- **Mode.** `ground-drop-params.ts`: `setFootIkSetting(on)` writes `groundDropParams.mode` = `ik` or `drop`; the
  `groundDrop.mode` lever is bound through `groundDropModeCell`, so a lever write (console, `?levers=`) overrides the
  setting until reload. `scenes/match/foot-ik-setting.ts` applies the stored value at match start and follows changes;
  its stop is folded into the rig's scope entry (`scene.compose.test.ts` pins one entry). The debug seam's
  `groundDrop(id)` now carries `mode`.
- **Harness (additive).** `--setting footIk=<on|off>` merges `footIk` into the stored settings JSON (device key and any
  profile `settings` key) on the page origin before the match opens; prints `SETTING ...`.
- **Checks.** `player-settings.test.ts`, `ground-drop-params.test.ts`, `option-levers.test.ts`,
  `LobbySettingsDrawer.test.tsx` (Foot IK switch), the lobby tests, `scene.test.ts`, `scene.compose.test.ts`: pass. All
  non-DOM game tests pass (3255); the game's DOM run fails only `PadMenuContainer.dom.test.tsx` (bun `spyOn` on an
  accessor, untouched by this task). Typecheck game, ui, storybook clean; lint clean on every changed file.
- **Oracle.** `work/t-531/option/on.log`: `SETTING footIk=on`, DROP `"mode":"ik"`, `PASS foot-ground-both` worst
  0.010 m. `work/t-531/option/off.log`: `SETTING footIk=off`, DROP `"mode":"drop"`, `PASS foot-ground` (gap 0.010 m;
  `foot-ground-both` FAIL 0.124 m, expected without the leg solve). Adapter nvidia/ampere both runs.
- **Frames (viewed).** `work/t-531/option/lobby-drawer-foot-ik.png` (Storybook `Lobby/LobbySettingsDrawer` FootIkOff:
  the modern `Lobby.tsx` is not mounted on any route today) and `work/t-531/option/classic-options-foot-ik.png`
  (live `/en/`, guest, Options → More settings: Animation / Foot IK, checked by default).
- **Note.** When the harness stores settings, the match also applies the stored lobby graphics defaults
  (`readSavedPlayerSettings` is no longer undefined); the measured gaps were unchanged.
- Specs: `animation.md` "Foot IK setting", `classic-menu.md` "Options access", `quality-tiers.md` "Player
  preferences", `scene-levers.md` rules (setting plus lever override).

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

- **Oracle.** `work/t-531/option/on.log`: `SETTING footIk=on`, mode `ik`, `PASS foot-ground-both` 0.010;
  `option/off.log`: `SETTING footIk=off`, mode `drop`, `PASS foot-ground` 0.010, `foot-ground-both` 0.124 (drop's gap).
- **INV-LEVERS-002.** `groundDrop` is bound only in `bindMatchLevers`, called from `scene.ts:1613` when
  `context.debug?.levers` exists (the existing debug binder, `debug/levers.ts`); production keeps only the pure schema
  and `groundDropParams`. `setFootIkSetting` is in every build and `followFootIkSetting` reads stored settings. Built
  output not inspected (suites running); judged from the guard, as every other match group.
- **Frames.** `option/classic-options-foot-ik.png` (Video, Animation group, Foot IK checked) and `option/lobby-drawer-foot-ik.png` (Storybook FootIkOff story, switch off) viewed.
- **Verdict.** PASS.
