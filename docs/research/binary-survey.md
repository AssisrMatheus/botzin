# Binary and asset survey (2026-10-30)

> **Status:** Partial

First pass over the install directory. All paths are relative to
`vendor/Botzin!!!/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/`.

## Executables

| File                              | Size      | What it is                                                                                                                                           | Evidence                                                                                                                     |
| --------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `botzin.gll`                      | 1,489,408 | **The game engine.** PE32 EXE (not a DLL; characteristics `0x103`, relocations stripped). Linker 8.0 (MSVC 2005). Built 2007-03-17 14:35:31. Packed. | `objdump -p`: Time/Date, MajorLinkerVersion 8. Section names `GLP0` (VSize `0x4a7000`) and `GLP1`, entropy ≈ 7.92 bits/byte. |
| `botzin.exe`                      | 489,984   | Launcher, written in Delphi. Lutris starts `botzin.gll` directly instead. Packed.                                                                    | String `Software\Borland\Delphi\RTL`; unnamed sections; entropy ≈ 7.91.                                                      |
| `botzin.gau`                      | 166,912   | Updater, written in Delphi. Packed.                                                                                                                  | Delphi RTL string; Delphi's fake 1992 timestamp; imports `comctl32` and `version`.                                           |
| `DefOpenAL32.dll`, `wrap_oal.dll` |           | OpenAL runtime (audio)                                                                                                                               | Names                                                                                                                        |

`botzin.gll` imports: `KERNEL32`, `ADVAPI32`, `AVIFIL32`, `GDI32`, `MSVFW32`, `USER32`, `WINMM`, `WSOCK32`.

- `WSOCK32` is consistent with Torque's UDP networking.
- There is no static `opengl32`/`d3d` import. Torque loads OpenGL at runtime, so this is expected. `HYPOTHESIS` until confirmed after unpacking.
- `AVIFIL32` and `MSVFW32` suggest video playback or recording.

**Engine version:** the first `HYPOTHESIS` here (TGE 1.4.x/1.5.x) was wrong. The engine is older than TGE 1.4: TGE 1.3 (`HYPOTHESIS` against 1.2) with the Synapse Lighting Pack. Evidence comes from an unpacked copy of `botzin.gll` shipped with the community patch; see `engine-version.md`.

## Scripts

There are no `.cs`, `.cs.dso` or `.mis` files on disk. `data/missions/` contains only `deadcolony.png`. TorqueScript and missions are therefore embedded in `botzin.gll` (or another packed resource) or were downloaded from the server at runtime. Task T-003.

## Asset inventory (`base/`)

| Ext     | Count | Format                                       | Notes                                                                                                          |
| ------- | ----- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| png     | 820   | Textures and UI                              | Includes stock Torque GUI art (`torqueCheck.png`, `osxWindow.png`)                                             |
| dsq     | 352   | Torque animation sequences                   |                                                                                                                |
| dts     | 121   | Torque shapes                                | Players in `data/shapes/player/{bot12,botg2_01,...}`; `player_view.dts` for first person                       |
| ogg     | 88    | Audio                                        |                                                                                                                |
| gft     | 62    | Font cache                                   | `client/ui/cache`                                                                                              |
| jpg/JPG | 51    | Textures                                     |                                                                                                                |
| mv      | 11    | Unknown binary, `data/movies/dirigible*.mv`  | Header `01000000 02000000 9c010000 ...`. `HYPOTHESIS`: recorded camera path or animation for scripted flyovers |
| dml     | 10    | Sky material lists                           |                                                                                                                |
| ter     | 9     | Terrain heightmaps                           |                                                                                                                |
| dif     | 7     | Interiors                                    | `spacemap.dif`, buildings, pier, platform                                                                      |
| ifl     | 3     | Animated textures                            |                                                                                                                |
| fnf     | 3     | Bitmap fonts (text glyph table + PNG sheets) | `research/asset-formats.md` (`.fnf`)                                                                           |
| wav     | 5     | Audio                                        |                                                                                                                |

Other files:

- `news.txt`: v1.17 changelog in Portuguese (Latin-1). It is a source for game terms; see `glossary.md`.
- `version.bin`: 4 bytes, `75 00 00 00` = 117, i.e. v1.17.
- `lang.bin`: `en-us`.
- `lang/en-us.lng`: string table.

## Gameplay hints from `news.txt` (v1.17)

- Login, lobby, shop/avatar screens and an updater. This is an **online** game with central servers.
- Wind changes every 2–5 minutes of a match.
- Weapons include a guided missile. Items include shields and surprise boxes. Drones exist.
- Items have generations ("indicação da geração vem antes do nome do item").
- The fix "Fim dos Zumbis" relates to the energy bar showing remaining energy, so players have energy/health.
