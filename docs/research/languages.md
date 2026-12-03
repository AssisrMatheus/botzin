# The original's languages: where its English and Portuguese text lives

> **Status:** Built (T-405 attempts 2 and 3, 2026-11-19; the PT-BR build, T-423, 2026-11-20: [below](#the-pt-br-build-t-423)). Read-only analysis of copies under `work/` (REA with Hopper on
> `work/bin/botzin.patch.exe`; Ghidra was unavailable, see below); the original was not launched. Scope since attempt
> 3: the match UI only (owner, 2026-11-19).

Scope: the wording of the UI strings the port shows today (the messages in `packages/i18n/messages/`), not every
string of the original. The port's message table and its sources: `docs/specs/game/i18n.md#messages`.

## How the original picks a language

- `script:main.cs:6` sets `$CURLNG = "pt-br"`: Portuguese is the default. `-lang <code>` replaces it
  (`script:main.cs:51-55`), and `script:main.cs:186` runs `loadLanguage("lang/" @ $CURLNG @ ".lng")`. The installed
  game's `lang.bin` reads `en-us` (`originals/game/lang.bin`); `HYPOTHESIS` that the launcher passes it as `-lang`.
- A `.lng` file is INI text: `[info]` (`name`, `path`) and `[strings]` (`Key=text`), read into `$Str::<Key>`
  (`script:base/client/ui/playerList.gui` `text = "\($Str::MsgPlayerListMsg)"`; `bin:` string `$Str::MsgGameMsgAll` at
  file offset `0x40706d` of `work/bin/botzin.patch.exe`).
- `path=lang/<code>` names a folder of per-language images: `lang/<code>/base/client/ui/menu/...` mirrors
  `base/client/ui/menu/...`, so a GUI's `bitmap = "./menu/hud/top"` (`script:base/client/ui/playGui.gui`) can come in
  one copy per language (`HYPOTHESIS` for the lookup order; the folder layout is observed).

## What the copies hold

- **Two `.lng` files exist and their text is the same.** Every `.lng` under `work/` and `originals/` is one of two
  files (md5 `17c016cf…` = `en-us.lng`, 41 copies; `dd885e57…` = `pt-br.lng`, 31 copies). `pt-br.lng`
  (`vendor/Botzin!!!/Install/patch_install/lang/pt-br.lng`, copy `work/t-005/game/lang/pt-br.lng`) differs from
  `en-us.lng` only in `path=lang/pt-br`; its `[info] name` still reads `English (USA)`. The installed game ships only
  `en-us.lng` (`originals/game/lang/`). No other language file is in the Wine prefix, the patch or `work/`.
- **The per-language image folders are identical.** `diff -rq lang/en-us lang/pt-br` (`work/t-005/game/lang/`) prints
  nothing: 238 images, English in both.
- **The binary's Portuguese is a handful of literals.** `strings` (ASCII and UTF-16) over the unpacked engine
  `work/bin/botzin.patch.exe` and the static unpack `work/t-001/unpacked_static.bin` finds, among UI text:
  - `Fim de jogo` (offset `0x453f21`), the embedded `script:base/server/game.cs:1309` `centerPrintAll("Fim de jogo", …)`;
  - `Falha ao iniciar o jogo, saindo.` (offset `0x3247d0`, beside `Erro`): the engine's start-up failure alert, stock
    Torque's `"Failed to initialize game, shutting down."` translated
    (`vendor/tge14/$HWNDPARENT/engine/game/main.cc:421`);
  - GUI literals of menus the port does not have yet: `Nome do Jogador` (`0x3d84ba`, `InfoGui.gui:35`), `Nome`,
    `Nome do item a usar`, `Nome do Server`, `Arma`, `Conectando...`, `DIGITE A SENHA`, `Expulsar`, `Fechar`
    (`text = "…"` in `work/scripts/decompiled/base/client/ui/*.gui`).
- **`news.txt` is Portuguese** (`originals/game/news.txt`, v1.17 change log, Latin-1). It names a fix, "Localização dos
  textos que aparecem quando pega-se a caixa surpresa", which says localized strings existed, but holds none of the
  HUD's.
- **The installer** `Install/botzin_en-us.exe` (copy `work/t-405/installer/`) is Inno Setup 5.1.10 for `en-us`; no
  extractor is installed here, so its contents were not listed (`HYPOTHESIS`: English only, as its name says).

## How `loadLanguage` and `$Str::` work (attempt 3)

REA (Hopper, `work/bin/botzin.patch.exe`, sha256 `18a1eb2e…`; Ghidra 12.2 is installed and REA accepts only 12.1.x, so
Hopper was used and Ghidra's output is not cited). Addresses are virtual addresses in that image.

- `bin:0x70424e` registers the console function `loadLanguage` with handler `bin:0x440560`, which takes the file name.
- `bin:0x440560` opens the named file and reads it line by line (512-byte lines): it skips to `[info]`; there
  `path=<dir>` calls `bin:0x40f0e2` (sets the resource manager's language folder) and `name=<text>` sets
  `$LanguageName`; then it skips to `[strings]`, and each `Key=Value` line not starting with `;` becomes
  `Con::setVariable("$Str::" @ Key, Value)` (prefix `$Str::` at `bin:0x71d520`) after `bin:0x40c84c` processes the
  value. Nothing else: no built-in table, no fallback file, no resource, no decoding. A missing file sets nothing.
- `bin:0x45c8f1` (`ResManager::loadLanguage`, message at `bin:0x7200c0`) lists every file under the language folder
  and registers each as a resource under the path without the `lang/<code>/` prefix, so a language folder's image
  replaces the `base/` image of the same path.
- So every `$Str::` text, the HUD's included, comes from the one `.lng` file `-lang` names, and every per-language
  image from its `path=` folder. The server sends `Server_*` with the host's `$Str::` values
  (`script:base/server/clientConnection.cs:178`, `:181`, `script:base/server/gamelobby.cs:369`).

## Bounded searches that found no Portuguese match-UI text (attempt 3)

- **Images (owner lead).** Every image in 30 roots: the installed game, `Install/patch_install`, `originals/game`, the
  27 game copies under `work/t-*/game`, `work/lang` and `work/assets` (30,654 files, 1,742 relative paths; inventory
  `work/t-405/images.json`). No relative path has two different contents in any copy; no file is an image under
  another extension; no `_br`, `_pt` or `pt-br` name outside `lang/`; all 238 `lang/pt-br/` images equal their
  `lang/en-us/` twins. The match UI's images (`playGui.gui`, `chatHud.gui`, `playerList.gui`, the profiles in
  `customProfiles.cs` and the tray's `weapons/<item>_n|_d|_ch`, `playGui.cs:70`, `:87`) were viewed: only
  `menu/hud/top.png` and `bottom.png` carry text (table below); `hudfill.png`, `radar_base.png`, `powerbar.png`,
  `equilibrioprogress.png`, `singlecannon_n.png` and `_d.png` carry none.
- **Bytes.** Case-insensitive search for `equipe`, `vermelh`, `branco`, `rodada`, `prepare`, `todos`, `canhão` (Latin-1
  and UTF-8), `jogador`, `entrou`, `bem-vind`, `começou`, `iniciou`, `pontos`, `fim de jogo`, `vez de`, `turno` in every
  file of the game copy, `Install/`, `originals/scripts` (the embedded `.dso` files' string tables included),
  `work/t-001` and `work/unpacked`: only `Fim de jogo` (`game.cs.dso`), `Nome do Jogador` (`InfoGui.gui.dso`), a
  credits name and `news.txt`. The packed `botzin.gll`, `botzin.exe` and `botzin.gau` are compressed (entropy about
  7.9, unnamed sections); `botzin.patch.exe` is the unpacked `botzin.gll` (`engine-version.md`).
- **Server.** `vendor/Botzin.OpenMASE` holds no UI text or language file; the in-match server is the host's own game.
- **Updater and installer.** `botzin.gau` is packed (no readable strings). The Inno Setup uninstall log
  (`unins000.dat` in the installed game) lists the installed files: `lang/en-us/…`, `lang.bin`, no `pt-br`. `Install/`
  holds `botzin_en-us.exe` (Inno Setup 5.1.10, not extracted: `innoextract` is needed and is not on this host; 7-Zip
  cannot open it) and `patch_install/` (`botzin.patch.exe`, `base/hostServer.cs`, `base/joinServer.cs`,
  `lang/en-us.lng`, `lang/pt-br.lng`, 238 images in each `lang/` folder, `play-mase.bat`, an empty `console.log`).

## What a run would answer

A run of the original under `-lang pt-br` loads `lang/pt-br.lng`, which in every copy is the English text, so it would
show the same English HUD: a launch cannot yield wording the files do not hold. Only a different copy can: an
official Portuguese install, the updater's downloads from the game's server, or the `botzin_en-us.exe` payload once
extracted (`HYPOTHESIS`: English only, as its uninstall log suggests).

## What this meant for the port's messages (T-405, superseded by T-423)

Superseded: the PT-BR build ([below](#the-pt-br-build-t-423)) holds the Portuguese this section looked for.

No Portuguese wording for the port's current original-sourced messages (`MsgGameMsgAll`, `MsgGameMsgTeam`,
`Server_*`, `MsgGameGetReadyMsg`, `MsgGameRoundMsg`, `MsgGameRoundOfMsg`, `MsgPlayerListMsg`, `MsgPlayerName`,
`ItemDesc_SingleCannon`) is in any file we hold, and no English wording for `Fim de jogo`. The owner states that the
original had both (2026-11-19, T-405); the likeliest source is a real `pt-br.lng` and `lang/pt-br/` images that the
updater (`botzin.gau`) downloaded from the game's server (`HYPOTHESIS`; the community patch's `pt-br` is a stand-in).
Until such a file turns up, the `pt-BR` messages keep the files' wording and the gap is listed in the spec.

## Text baked into HUD images

For the design-system phase (T-409), not redrawn by T-405; English in both language folders:

| Image                                                    | Baked text                                          |
| -------------------------------------------------------- | --------------------------------------------------- |
| `lang/en-us/base/client/ui/menu/hud/top.png` (800x40)    | `red team`, `white team`, `team balance`, `s`       |
| `lang/en-us/base/client/ui/menu/hud/bottom.png` (800x72) | `CHAT`, `angle`, `direction`, the power scale 0-100 |

`lang/pt-br/…/hud/top.png` and `bottom.png` are the same bytes (md5 `95fa2df1…`, `daa81845…`).

## The PT-BR build (T-423)

The owner installed a Portuguese (Brazil) build at `vendor/Botzin!!! PT-BR/drive_c/Program Files (x86)/Green Land
Studios/BOTZIN/` (2026-11-20). Copy analysed: `work/t-423/game/` (1,314 files). Its language pack is stored under
`originals/game-pt-br/` (`lang/pt-br.lng`, `lang/pt-br/`, `lang.bin`, `version.bin`, `news.txt`; no executable,
[release asset staging](../specs/release/versions.md#static-release-staging)). The original was not launched.

### Which build it is

- **v1.16, one version before the English install.** `version.bin` reads `0x74` (116) against `0x75` (117) in
  `originals/game/version.bin`; `news.txt` opens `Versão 1.16 - 12/08/2006`. `lang.bin` reads `pt-br`.
- **Its own engine image.** `botzin.gll` (sha256 `6f974cc3…ddf8`) is not the English one (`f5390dd9…8de7`): UPX with the
  section names blanked (the `UPX!` header is intact at file offset `0x3e0`), stub at file `0x1605f0`
  (`pushad; mov esi,0x86f000; lea edi,[esi-0x46e000]`), NRV2D, call filter with marker `0x78` and `0xf182` calls, then
  `jmp 0x6aaf81` (file `0x1607a4`). `work/t-423/static_unpack_ptbr.py` (the T-001 decompressor with those three
  constants) decompresses it without running it: `0x5cd005` bytes for VA `0x401000`, `0x1601e9` of `0x160400` source
  bytes consumed up to the end marker, 61,826 calls converted. `work/t-423/botzin_ptbr_unpacked.exe` (sha256
  `4bc6733e…d8ce`) wraps that image in the packed file's headers (entry `0x6aaf81`, imports cleared) for REA; it is an
  analysis copy, never run.
- **The same language loader.** REA (Ghidra 12.2) on that copy: `loadLanguage` (string `0x71cca8`) is registered at
  `0x703dbe`; `FUN_004406d0` reads `[info]` (`path=`, `name=` into `$LanguageName`), then `[strings]`, and sets
  `"$Str::" @ Key` (prefix `0x71c630`) for each `Key=Value` line not starting with `;` (`ev_bf3146c5…05c6`), the
  English build's `bin:0x440560` rule. No built-in table: the Portuguese comes from `lang/pt-br.lng` alone.
- **Engine literals.** `strings` over the unpacked image (`work/t-423/strings_ptbr.txt`, offsets from VA `0x401000`):
  `Fim de jogo` at `+0x42ebec` (the embedded `game.cs` literal, as in v1.17), `Falha ao iniciar o jogo, saindo.` at
  `+0x3234e0`, `Nome do Jogador` at `+0x3cdf0a`. No English twin of `Fim de jogo`: `literal_game_over` stays Portuguese in
  both locales.

### `lang/pt-br.lng`: real Portuguese

`originals/game-pt-br/lang/pt-br.lng` (md5 `2dd4cbd7…`, Latin-1, CRLF, 446 lines; `[info] name=Portuguese (Brasil)`,
`path=lang/pt-br`) is a translation, unlike the patch's `pt-br.lng` above. The messages the port shows:

| Key                     | `pt-br.lng` line and text                   | `en-us.lng` line and text                   |
| ----------------------- | ------------------------------------------- | ------------------------------------------- |
| `ItemDesc_SingleCannon` | `:15` `CANHÃO SIMPLES`                      | `:15` `G1 SINGLE CANNON`                    |
| `MsgPlayerListMsg`      | `:208` `Nome                 Pontos   Botz` | `:239` `Name                 Points   Botz` |
| `MsgPlayerName`         | `:216` `Jogador`                            | `:247` `Player`                             |
| `MsgGameRoundMsg`       | `:218` `Rodada`                             | `:249` `Row`                                |
| `MsgGameRoundOfMsg`     | `:219` ` de`                                | `:250` ` of`                                |
| `MsgGameGetReadyMsg`    | `:220` `Prepare-se\n`                       | `:251` `Get Ready\n`                        |
| `MsgGameMsgTeam`        | `:252` `TIME:`                              | `:283` `TEAM:`                              |
| `MsgGameMsgAll`         | `:253` `TODOS:`                             | `:284` `ALL:`                               |
| `Server_Welcome`        | `:301` `\c2Bem-vindo %1.`                   | `:339` `\c2Welcome %1.`                     |
| `Server_PlayerJoin`     | `:302` `\c1%1 entrou na sala`               | `:340` `\c1%1 has joined the room`          |
| `Server_GameStarted`    | `:306` `\c2%1 Iniciou a Partida!`           | `:344` `\c2%1 Started The Game!`            |

`ItemDesc_SingleCannon` reads `CANHÃO SIMPLES` without the `G1` the v1.17 English file has (`HYPOTHESIS`: `G1` came
with v1.17's weapon generations, `dualcannong2` and the other `g2` tray images exist only in the English build).
The port takes the PT-BR file's text as it is.

### Text baked into the PT-BR HUD bars

Viewed at 2x and 8x (`work/t-423/view/`). The PT-BR bars carry Portuguese without diacritics (the bitmap font draws
none); the port's `hud_*` messages keep that wording exactly, as the spec rule for `hud_*` says.

| Image (`lang/pt-br/base/client/ui/menu/hud/`) | Size, md5               | Baked text                                                       |
| --------------------------------------------- | ----------------------- | ---------------------------------------------------------------- |
| `top.png`                                     | 800x40, `dedf42e3…`     | `time vermelho`, `time branco`, `equilibrio dos times`, `s`      |
| `bottom.png`                                  | 800x70 RGB, `78f84524…` | `CHAT`, `angulo`, `direcao`, the power scale 0-100 (digits only) |

**Same in both builds** (the list `messages.test.ts` `SAME_IN_BOTH_BUILDS` holds): `hud_chat` (`CHAT`),
`hud_clock_unit` (`s`), `hud_power_scale` (digits). Every other `hud_*`, `Msg*` and `Server_*` message differs.

### UI bitmaps that differ between the builds

Hash diff of every image under `base/client/ui/` and `lang/<code>/` (`lang/en-us/` matched to `lang/pt-br/`), English
from the `vendor/Botzin!!!` install: 219 identical, 223 differ, 57 English only, 7 PT-BR only. Full table with path,
sizes and md5 of each: `work/t-423/ui-bitmaps.tsv` (tree diff of the whole install: `work/t-423/tree-diff.txt`).

| Folder (`lang/<code>/base/client/ui/menu/` unless noted)                           | Differ | English only | PT-BR only |
| ---------------------------------------------------------------------------------- | ------ | ------------ | ---------- |
| `avatar/`                                                                          | 27     |              | 1          |
| `buddylist/`                                                                       | 24     | 3            |            |
| `common/`                                                                          | 24     |              |            |
| `common/popup/`                                                                    | 36     |              | 1          |
| `hud/`                                                                             | 2      |              |            |
| `lobby/`                                                                           | 28     |              | 2          |
| `login/`                                                                           | 13     | 4            |            |
| `main_menu/`                                                                       | 16     |              |            |
| `options/`                                                                         | 33     |              | 3          |
| `serverlist/`                                                                      | 18     |              |            |
| `base/client/ui/` (`botzinCheckLobby.png`; English only `botzinCheckLogin.png`)    | 1      | 1            |            |
| `base/client/ui/menu/common/popup/bg_loading.png`                                  | 1      |              |            |
| `base/client/ui/menu/common/info/`, `inventory/`                                   |        | 26           |            |
| `base/client/ui/weapons/` (v1.17 weapons: `*g2*`, `vulcangun`, `subflakcannon`, …) |        | 23           |            |

**What the port draws among them:** only `hud/top.png` and `hud/bottom.png`. The Classic HUD draws both bars whole
(`tooling/asset-pack/src/hud.rs` `HUD_IMAGES`, read from the `lang/en-us` copy), and `packages/design-system/src/atlases.json`
crops four icons from them (`stopwatch`, `score-separator` from `top.png`; `angle`, `direction` from `bottom.png`).
The PT-BR icons are the same drawings but not the same pixels at those rects (largest channel difference: stopwatch
64, score separator 12, angle and direction 141), and `bottom.png` is 2 px shorter, so the rects need measuring again
on the PT-BR bar. The 23 English-only `weapons/` images are v1.17 additions, not translations; the MVP tray's
`assaultrifle_*` and `singlecannon_*` are the same bytes in both builds. Showing the PT-BR bars on `/br/` needs
asset-pack and app work: T-425.
