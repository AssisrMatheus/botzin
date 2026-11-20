# T-423: Portuguese wording and bitmaps from the original's PT-BR build

- **Goal:** G2
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/i18n test` PASS with a new test that fails when a `hud_*`, `Msg*` or `Server_*`
  message of `pt-BR.json` equals its `en.json` text without an entry in a cited "same in both builds" list; every
  changed message traces to a cited string of the PT-BR build in `docs/research/`
- **Attempts:** 1/3
- **Depends on:** T-405 (done)

## Objective

Give `/br/` the original game's own Portuguese: the strings of the PT-BR build for every message that came from the
original, and its text-bearing UI bitmaps as the reference for the Portuguese look.

## Done when

- [x] The PT-BR build's strings recovered from a copy under `work/` (scripts, `.dso`, `lang`, `lang.bin`, and
      `botzin.gll` through REA), with the source of each (file, offset or script path) in a research note
- [x] Every `hud_*`, `Msg*` and `Server_*` message in `packages/i18n/messages/pt-BR.json` carries the original's
      Portuguese; a message the PT-BR build leaves in English is listed with its evidence
- [x] Inventory of UI bitmaps that differ between the English and PT-BR builds (path, size, hash, whether the port
      draws it); for the ones the port draws, the `/br/` page shows the PT-BR bitmap, or a follow-up task is filed
      with the exact list when that needs pack or atlas work outside this task's paths
- [x] Oracle passes

## Notes / evidence

- Owner, 2026-11-20: the PT-BR version is installed at
  `vendor/Botzin!!! PT-BR/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/`; use REA for the game strings and
  the UI bitmaps in that directory as the reference for the Portuguese version.
- `vendor/` is read-only; analyse copies under `work/t-423/` (INV-ORIGINALS-001). Original assets may be committed
  only under `originals/` through Git LFS, never executables (INV-ORIGINALS-005).
- Write paths: `packages/i18n/`, `docs/research/`, `originals/` (PT-BR assets only), `work/t-423/`.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1 (2026-11-20, re-architect)

- **Approach:** copied the PT-BR install to `work/t-423/game/`; read `lang/pt-br.lng`; unpacked `botzin.gll` statically
  (T-001's decompressor with this build's three constants, `work/t-423/static_unpack_ptbr.py`) and opened a PE wrap of
  the image in REA (Ghidra 12.2; `rea doctor` healthy); hash-diffed the two installs; viewed the PT-BR HUD bars.
- **Findings:** the PT-BR build is v1.16 (`version.bin` 116) and its `pt-br.lng` is a real translation (`name=Portuguese
(Brasil)`); same `loadLanguage` reader (`FUN_004406d0`, `ev_bf3146c5…05c6`), no built-in table; `Fim de jogo` is its
  only game-over text too. HUD bars: `time vermelho`, `time branco`, `equilibrio dos times`, `angulo`, `direcao` (no
  diacritics in the bitmap); `CHAT`, `s` and the 0-100 digits are the same in both builds. 223 UI bitmaps differ; the
  port draws only `hud/top.png` and `bottom.png` (Classic HUD, atlas icon crops). All cited in
  `docs/research/languages.md#the-pt-br-build-t-423`.
- **Changes:** `packages/i18n/messages/pt-BR.json` (11 `.lng` messages, 5 `hud_*`); `packages/i18n/src/messages.test.ts`
  (the T-405 test pinning English in both locales replaced by this task's oracle, plus a test that every
  `Msg*`/`Server_*`/`ItemDesc_*` pt-BR message equals `originals/game-pt-br/lang/pt-br.lng`, skipped only when the LFS
  file is absent); `originals/game-pt-br/` (242 files: `lang/`, `lang.bin`, `version.bin`, `news.txt`) and its
  `originals/README.md` row; `docs/research/languages.md`, `docs/research/index.md`; follow-up
  `docs/tasks/open/T-425-pt-br-hud-bars-on-br.md` (bars per locale need asset-pack and `apps/game`).
- **Checks:** `pnpm --filter @botzin/i18n test` 4 pass 0 fail (lng test ran, not skipped); mutations `MsgGameMsgAll`
  back to `ALL:` (2 fail) and `hud_angle` back to `angle` (1 fail), restored; i18n lint and typecheck clean.
  `pnpm --filter @botzin/doc-links start check`: FAIL, 1 broken, `docs/specs/game/shell.md:688` covers
  `apps/game/src/pages/_game-mount.ts`, deleted by the T-418 worker's uncommitted edits, not this task; this task's
  citation `docs/research/languages.md#the-pt-br-build-t-423` resolves (`refs`).
- **Outside my write paths, for the orchestrator:** `packages/ui/src/hud/score/Score.test.tsx:42` expects `white team`
  under `pt-BR` and now fails (1 of 215); the expectation becomes `time branco`. `docs/specs/game/i18n.md` `#messages`
  and `#without-an-original-portuguese-source` still say pt-BR carries the English; they need the T-423 sources
  (`originals/game-pt-br/lang/pt-br.lng` lines, the PT-BR bars) in the same commit.
- **Result:** Oracle PASS.
- **Follow-up (coordinator, same attempt):** `packages/ui/src/hud/score/Score.test.tsx` now expects `time branco` under
  `pt-BR` (cites T-423 and the PT-BR `top.png`); `pnpm --filter @botzin/ui test src/hud/score/Score.test.tsx` 6 pass,
  whole `@botzin/ui` 215 pass 0 fail. Search for the 16 old English values near `pt-BR` in `packages/ui`,
  `apps/storybook` and `apps/game`: no other test, case or story pins them under `pt-BR` (`ScaleControlExample` uses
  `port_debug_hud_*`, `PureHud.test.tsx` `port_status_*`); no story baseline renders `pt-BR`
  (`work/storybook/baselines/nvidia-ampere/` holds base-locale frames only), so none will differ. No T-418 file touched.
  `docs/specs/game/i18n.md` `#messages` rewritten to the PT-BR build's sources and `### Without an original Portuguese
source` replaced by `### Same in both builds` and `### Ours, with no original source`; T-418's hunk in
  `#the-page-locale-in-the-browser` left as it was; `## Covers` already lists `packages/i18n/`. `pnpm --filter
@botzin/doc-links start check`: PASS, 4798 citations, 0 broken. `pnpm --filter @botzin/i18n test` 4 pass 0 fail.

### Validation (2026-11-20, Opus re-architect) - FAIL

- **Citations.** All 11 `.lng` messages match `vendor/Botzin!!! PT-BR/.../lang/pt-br.lng` at the cited lines (each key
  once; `originals/game-pt-br/lang/pt-br.lng` cmp-identical). Viewed PT-BR `hud/top.png` (md5 `dedf42e3`) and
  `bottom.png` (`78f84524`) at 2x (`work/t-423/val/`): `time vermelho`, `time branco`, `equilibrio dos times`, `angulo`,
  `direcao`, `CHAT`, `s`, digits; the bitmap has no diacritics. `pnpm --filter @botzin/doc-links start check`:
  `PASS doc-links check: 4798 citations in 1163 files, 224 Covers entries, 0 broken`.
- **Oracle.** `pnpm --filter @botzin/i18n test` 4 pass 0 fail. Mutating `MsgPlayerName` and `hud_red_team` in place:
  2 fail; restored byte-exact. The replaced T-405 test is legitimate (this `Oracle:` line was committed in 7180a91
  before the attempt; the evidence moved). Weakness: `hud_*` labels are only checked to differ from `en`, so a typo
  passes.
- **Frames.** None compared; the HUD bitmaps above viewed.
- **Diff.** `lang.bin` (`pt-br`, 5 ASCII bytes) and `version.bin` (uint32 116) are data, not executables; all 242
  files LFS. Gap: 12 files under `originals/game-pt-br/lang/pt-br/` are byte-identical to files `originals/game/`
  already holds (popup `b05_d/h/n`, `bg_kick`; buddylist `on`, `off`; lobby `b02_d/h/i/n`, `inv01_d/h`), and the README
  does not say why. T-425 is actionable.
- **Verdict.** FAIL: add a line to `originals/README.md` saying the `lang/pt-br/` tree is copied whole and naming the
  12 English-identical files (or remove them). Details: `work/t-423/validator.md`.
- **Validator FAIL fix (same attempt):** kept `originals/game-pt-br/lang/pt-br/` whole (the overlay folder T-425 reads)
  and named in `originals/README.md` the 12 files byte-identical to English copies, each with where its twin is;
  `messages.test.ts` now pins the five PT-BR `hud_*` labels exactly (`PT_BR_HUD_LABELS`, each citing `top.png` or
  `bottom.png` of the PT-BR build). `pnpm --filter @botzin/i18n test` 5 pass 0 fail (mutation `direcao` to `direçao`:
  1 fail, restored); `pnpm --filter @botzin/doc-links start check` PASS, 4800 citations, 0 broken.

### Validation, second pass (2026-11-20, Opus re-architect) - PASS

- **Gap closed.** `originals/README.md` `game-pt-br/` row now names the 12 English-identical files, matching my list
  (10 same-path under `lang/en-us/`, `inv01_d/h` = `game/base/.../lobby/inv01_d.png`), and gives the reason: the
  `lang/pt-br/` tree is kept whole because the game overlays it on `base/`. Sound: they are assets, not executables
  (INV-ORIGINALS-005), stored through LFS (identical content is one object), and the README now states the source of
  every file.
- **Weakness closed.** `messages.test.ts` `PT_BR_HUD_LABELS` pins `angulo`, `direcao`, `time vermelho`,
  `equilibrio dos times`, `time branco`: the five bitmap texts I viewed in `top.png`/`bottom.png`. `pnpm --filter
@botzin/i18n test` 5 pass 0 fail; mutating `hud_red_team` to `time vermelh` fails that test (1 fail), restored
  byte-exact. `doc-links check`: `PASS doc-links check: 4800 citations in 1163 files, 224 Covers entries, 0 broken`.
- **Verdict.** PASS.
