# The original's languages: where its English and Portuguese text lives

> **Status:** Built (T-405 attempt 2, 2026-11-19). Read-only search of the copies under `work/`; the original was not
> launched.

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

## What this means for the port's messages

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
