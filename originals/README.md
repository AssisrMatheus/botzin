# Original game files

Assets and scripts of **Botzin!!!** v1.17 (Green Land Studios, 2007), used under the owners' permission to
reverse-engineer the game. Git LFS stores the original files and the prepared release archive.
The source archive lives in this private repository. The playable browser release may distribute the runtime assets it uses ([release asset staging](../docs/specs/release/versions.md#static-release-staging)).

| Path | Source |
| --- | --- |
| `game/` | The install, `vendor/Botzin!!!/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/`: `base/`, `lang/`, `lang.bin`, `version.bin`, `news.txt` |
| `game/botzin.ico` | The 32×32 browser favicon extracted from the `MAINICON` resource in the v1.17 `botzin.exe` (icon ID 1). |
| `game-pt-br/` | The Portuguese (Brazil) install, v1.16 (`version.bin` 116), `vendor/Botzin!!! PT-BR/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/`: its language pack only (`lang/pt-br.lng`, `lang/pt-br/`, `lang.bin`, `version.bin`, `news.txt`; T-423, `docs/research/languages.md`). `lang/pt-br/` is copied whole, as the game overlays it on `base/`, so 12 files are byte-identical to English copies here: `menu/buddylist/on.png`, `off.png`, `menu/common/popup/b05_n.png`, `bg_kick.png`, `menu/lobby/b02_i.png`, `b02_n.png` (same paths under `game/lang/en-us/base/client/ui/`), `menu/common/popup/b05_d.png`, `b05_h.png` (= `game/lang/en-us/.../popup/b05_d.png`), `menu/lobby/b02_d.png`, `b02_h.png` (= `game/lang/en-us/.../lobby/b02_d.png`), `menu/lobby/inv01_d.png`, `inv01_h.png` (= `game/base/client/ui/menu/lobby/inv01_d.png`) |
| `release/browser-inputs.tar.zst` | Prepared browser build inputs for deployment runners. The archive contains converted game assets, derived simulation documents and the local assets index. The workflow builds WASM from source. |
| `scripts/embedded/` | The 160 compiled scripts (`.dso`) extracted from the unpacked game image (`docs/research/scripts.md`), from `work/scripts/embedded/` |
| `scripts/decompiled/` | Those scripts decompiled to TorqueScript by `tooling/dso-decompile`, from `work/scripts/decompiled/` |
| `scripts/patch/` | The patch's scripts, from `work/scripts/patch/` |

Not here, and never committed: `botzin.exe`, `botzin.gll` (the packed engine), `botzin.gau` (the updater),
`DefOpenAL32.dll`, `wrap_oal.dll`, the uninstaller, the installers and `botzin.patch.exe`.

Tools and docs still read the copies under `vendor/` and `work/`; this folder is a backup for other machines. To use
it on a fresh clone, install `git-lfs`, run `git lfs install --local --skip-repo` in the clone (husky owns the hooks;
`.husky/pre-push`, `post-checkout`, `post-commit` and `post-merge` call Git LFS), then `git lfs pull`.
