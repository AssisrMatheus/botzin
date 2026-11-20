# T-405: Paraglide JS localization (en, pt-BR) and Astro i18n routing

- **Goal:** G1
- **Agent:** re-architect (Opus, phase worker of T-403)
- **Oracle:** `pnpm --filter @botzin/game build` and `pnpm --filter @botzin/game typecheck` exit 0, and the redirect
  rule's unit tests pass (`bun test src/pages/_locale.test.ts` in `apps/game`), plus `bun test` in `packages/i18n`
  and `pnpm --filter @botzin/doc-links start check`. Strong for the redirect rule (pure function, every branch pinned);
  the browser behaviour (redirect, `before-hydration` locale) is a `HYPOTHESIS` until T-412/T-415 run a browser.
- **Attempts:** 3/3
- **Depends on:** T-404

## Objective

Messages for every string the shell HUD shows, in English and Brazilian Portuguese, in a source-only package the app
compiles with Paraglide JS; the game served at `/en/` and `/br/`; `/` sends the visitor to their language and remembers
the choice.

## Done when

- [x] `packages/i18n` holds the inlang project and `en`/`pt-BR` messages for the shell HUD's strings, each original
      one cited (`docs/specs/game/i18n.md#messages`)
- [x] `apps/game` compiles them through Vite and a `generate` task; `build` and `typecheck` exit 0
- [x] `/en/` and `/br/` build with `<html lang="en">` / `<html lang="pt-BR">` and a localized visible string
      (`<noscript>`); `/` redirects by the rule, query and fragment kept
- [x] The redirect rule's unit tests pass
- [x] ADR 0033 (proposed) and the spec `docs/specs/game/i18n.md` with `## Covers`; doc-links check passes

## Notes / evidence

- **Write paths:** `packages/i18n/`, `apps/game/{i18n.mjs,astro.config.mjs,package.json,turbo.json}`,
  `apps/game/src/pages/`, `apps/game/e2e/page-url.ts` and the harness URL lines that use it, `.gitignore`
  (`**/__generated__/`), `pnpm-lock.yaml`, `docs/adr/0033-…`, `docs/specs/game/{i18n,index,shell}.md`,
  `docs/glossary.md`.
- **The original's language packs.** `vendor/Botzin!!!/Install/patch_install/lang/pt-br.lng` (copy:
  `work/t-005/game/lang/pt-br.lng`) differs from `en-us.lng` only in `path=lang/pt-br` (`diff`), and `diff -rq
en-us pt-br` (the image folders) prints nothing. The installed game ships only `en-us.lng` (`originals/game/lang/`;
  `lang.bin` = `en-us`). The original's only Portuguese text: `script:base/server/game.cs:1309` (`"Fim de jogo"`) and
  `script:base/client/ui/InfoGui.gui:35` (`"Nome do Jogador"`, not a HUD string). So the original's messages carry the
  same wording in both locales; the message sources are tabled in the spec.
- **Strings seeded.** Original: `MsgGameMsgAll`, `MsgGameMsgTeam`, `Server_Welcome`, `Server_PlayerJoin`,
  `Server_GameStarted`, `MsgGameGetReadyMsg`, `MsgGameRoundMsg`, `MsgGameRoundOfMsg`, `MsgPlayerListMsg`,
  `MsgPlayerName`, `ItemDesc_SingleCannon`, `literal_game_over`. Ours (`port_*`, both languages ours): status overlays,
  accessible names, the debug panels' labels and buttons, the page title, noscript and language names.
  `apps/game/src/scenes/match/hud/` draws no text of its own beyond names and digits.
- **Why `<base href>`:** the engine resolves `client.json` against `document.baseURI` (`engine/engine.ts:66`); on
  `/client/<v>/en/` it would have read `/client/<v>/en/client.json` (404) and a release would not draw.
- **e2e:** every harness page URL now comes from `e2e/page-url.ts` (`GAME_PAGE = 'en/'`, `gamePageUrl(port)`);
  `versions.ts` expects `/client/<v>/en/` paths, reached after the reload passes through `/client/<v>/`'s redirect,
  which follows the `en` choice the first page stored. Docs that show `http://…:4321/?match…`
  (`docs/architecture/scenarios.md`, the `botzin-browser` skill) still work through the redirect; T-414 may update
  them.
- **Dev check (not an oracle):** `astro dev` on port 4391: `/`, `/en/`, `/br/`, `/br/?match&map=iceland`,
  `/client.json` 200, `/pt-BR/` 404; `/br/` served `<html lang="pt-BR">`, `<base href="/">`, the Portuguese
  `<noscript>` and a `before-hydration-url`.

## Questions

- **2026-11-19, for the owner:** the original's `pt-br.lng` is its English file (above), so "the same terms" gives a
  Brazilian player an English HUD (`ALL:`, `Get Ready`, `Row 1 of 3`, `G1 SINGLE CANNON`), and `Fim de jogo` in
  Portuguese for everyone. Keep that parity, or translate the original's strings for `pt-BR` (and `Fim de jogo` for
  `en`), labelled as ours?
- **2026-11-19:** the `/` choice is remembered as the last `/[lang]/` page opened, including a page reached by the
  redirect itself. If the owner wants only an explicit choice remembered (a language switch), that switch comes with
  the UI components (T-410/T-413) and writes the same key.

- **Owner answer, 2026-11-19 (to the pt-BR question):** equivalents exist for both English and Portuguese, for certain.
  Strings also live in the original binary and in image files, not only in the `.lng` files. Find the Portuguese (and
  English) wording there. For now cover only the UI elements the port has, not every UI element of the original.

- **Owner answer, 2026-11-19 (no Portuguese source found in the held files):** the owner has no Portuguese files; the
  wording "should be reverse engineered from the original game". Our own translations are not approved.

- **Owner, 2026-11-19 (Portuguese wording):** left pending for now. The architecture must be complete so that it works
  the moment the wording arrives: every UI string goes through a message in `packages/i18n`, `pt-BR` has an entry for
  every key (the English wording until then), `/br` builds and runs, and text baked into bitmaps is replaced by
  localized text or per-locale assets, never hard-coded. Supplying Portuguese is then an edit of `pt-BR.json` (and
  per-locale images, if any) and nothing else.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1 (2026-11-19, re-architect/Opus)

- **Did:** read Paraglide 3.2.2 (README, `docs/monorepo.md`, `static-site-generation.md`, `strategy.md`,
  `configuration.md`, `examples/astro`), Astro 7 i18n routing and integration docs, and
  `../odinlite-game/packages/localization`; created `packages/i18n` and the app's compile path; split the game page
  into `src/pages/[locale]/index.astro` with `/` as the redirect page; wrote ADR 0033 and the spec.
- **Result:** `pnpm build` exit 0, pages `/en/index.html`, `/br/index.html`, `/index.html` (`work/t-405/build2.log`);
  `tsc --noEmit` exit 0; `bun test src/pages` 39 pass (13 in `_locale.test.ts`); `packages/i18n` `bun test` 3 pass,
  `tsc` and lint clean; lint clean on the edited `apps/game` files; `doc-links check` PASS (4063 citations, 0 broken).
- **Files:** as in Notes, "Write paths".
- **Not run:** e2e, Classic, MVP (owner: deferred to T-412/T-415).
- **Status:** READY FOR VALIDATION (one owner question open, not blocking).
- **Stop-hook fix (same attempt):** the turbo `typecheck` failed with TS6053 (per-message `.d.ts` missing): the dev
  check's Vite plugin had rewritten the output folder in its development default layout (`virtual-modules`). Pinned
  `outputStructure: 'message-modules'` (dev log then reads "Compilation complete (message-modules)"). The `test` task
  then failed `endpoints.test.ts`, which scans `src/` for URLs and found Paraglide's doc links in the generated
  files, so the output moved out of `src/` to `apps/game/__generated__/paraglide/`. After both, the hook's Turbo `typecheck` and `test` run over `@botzin/i18n`, `@botzin/game` and their dependents: 9/9 successful; `pnpm build` exit 0 (3 pages,
  `work/t-405/build3.log`); lint clean; doc-links PASS.

### Attempt 2 (2026-11-19, re-architect/Opus): the original's Portuguese, after the owner's answer

- **Did:** searched, without launching the original: `strings` (ASCII and UTF-16) over `work/bin/botzin.patch.exe`
  and `work/t-001/unpacked_static.bin`; the md5 of every `.lng` under `work/` and `originals/`; the Wine prefix and the
  patch folder for other language files; the decompiled scripts' GUI `text =` literals and the language loader
  (`main.cs:6`, `:51-55`, `:186`); `diff` and md5 of the `lang/en-us` and `lang/pt-br` image folders; viewed the HUD
  images `menu/hud/top.png` and `bottom.png`; identified the installer as Inno Setup 5.1.10 (no extractor here).
- **Result:** no Portuguese wording for any original-sourced message the port has, and no English for `Fim de jogo`:
  the only `pt-br.lng` is the English file, the `pt-br` images are the same bytes, and the binary's Portuguese is
  `Fim de jogo`, a start-up alert and menu labels the port lacks. Messages unchanged (`packages/i18n` `bun test` 3
  pass). Findings: `docs/research/languages.md` (new, indexed); the spec's
  `#without-an-original-portuguese-source` lists every message without an original Portuguese source, each labelled.
  Baked HUD text (`red team`, `white team`, `team balance`, `CHAT`, `angle`, `direction`) noted there for T-409.
  `doc-links check`: my files clean; its 8 broken links (`shell.md#solid`, `ADR 0034`) are in the Solid port's
  in-progress `apps/game` files, not this task's.
- **Files:** `docs/research/languages.md`, `docs/research/index.md`, `docs/specs/game/i18n.md`, this file.
- **Status:** NEEDS OWNER. A real Portuguese source (the server-downloaded `pt-br.lng` and `lang/pt-br/` images, or
  another install) is needed to replace the English `pt-BR` wording; otherwise the owner approves ours.

### Attempt 3 (2026-11-19, re-architect/Opus): reverse-engineering the Portuguese source, match UI only

- **Did:** images first (owner): inventoried every image in 30 roots (installed game, `Install/patch_install`,
  `originals/game`, 27 `work/t-*/game` copies, `work/lang`, `work/assets`; `work/t-405/images.json`) by relative path
  and md5, and viewed the match UI's images. Then REA (Hopper; Ghidra refused: 12.2 installed, REA accepts 12.1.x) on
  `work/bin/botzin.patch.exe`: `loadLanguage` (`bin:0x70424e` registers it, handler `bin:0x440560`) and
  `ResManager::loadLanguage` (`bin:0x45c8f1`). Byte search for Portuguese words (Latin-1 and UTF-8) over the game copy,
  `Install/`, the embedded `.dso` files and the unpacked images; OpenMASE; `botzin.gau` and `botzin.exe` (packed); the
  Inno uninstall log; listed every file under `Install/`.
- **Result:** the mechanism is a single file: `loadLanguage` reads `[info]` (`path`, `name`) and `[strings]` into
  `$Str::<Key>`, with no built-in table, fallback or packed payload; the language folder's images override `base/`
  ones. No copy holds a Portuguese `.lng`; no match-UI image differs between languages or copies, and only
  `menu/hud/top.png` and `bottom.png` carry text (English). No Portuguese wording found for any message; messages
  unchanged (`packages/i18n` `bun test` 3 pass). A run under `-lang pt-br` would load the English `pt-br.lng`, so a
  launch would not answer it. `botzin_en-us.exe` (Inno Setup 5.1.10) stays unextracted: `innoextract` is needed and
  not on this host. Findings: `docs/research/languages.md` (two new sections), spec updated.
- **Files:** `docs/research/languages.md`, `docs/specs/game/i18n.md`, this file, `work/t-405/images.json`,
  `work/t-405/installer/` (copy of the installer).
- **Status:** NEEDS OWNER (3/3 attempts): a copy that holds the Portuguese text (an official Portuguese install or
  updater download, or permission to install `innoextract` to open `botzin_en-us.exe`), or a decision on the
  `pt-BR` wording.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (build, typecheck, `_locale.test.ts`, `packages/i18n` tests, doc-links; attempt logs above); the shell strings the validator found hard-coded are messages since the follow-up pass (`shell/PureHud.tsx` overlays, `Game.tsx`, `PureClassicHud.tsx`, `ChatContainer.tsx`, `center-print.ts`, `chat-rules.ts`; `PureHud.test.tsx`). **Not resolved, moved to the owner list:** the Portuguese wording of the original's messages (T-403 "Still open for the owner" item 1, handoff `docs/handoff/2026-11-20-ui-refactor-2.md` "Needs the owner"); `pt-BR` carries the English until a source or the owner's wording arrives; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
