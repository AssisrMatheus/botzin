# Vendor

> **Status:** Built

`vendor/` holds external material we reference but don't own: the original game, cloned repositories, engine
sources and tool add-ons. The whole folder is git-ignored, and each cloned repository keeps its own `.git`.

## Contents

| Path                                      | What                                                                                                                                                                                                                                                                                                                           | Licence                                                                                  | Use                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `vendor/Botzin!!!/`                       | Wine prefix with the original Botzin 1.17 install, under `drive_c/Program Files (x86)/Green Land Studios/BOTZIN/`                                                                                                                                                                                                              | Proprietary, Green Land Studios. Used with the owners' permission                        | Reference and analysis. See `invariants/originals.md`                                                                    |
| `vendor/Botzin.OpenMASE/`                 | Clone of https://github.com/iagoMAO/Botzin.OpenMASE: a Go server emulator for Botzin's meta-server (login, avatar/shop, buddy list, broadcasts, master-server list) for client versions 1.03 and 1.17                                                                                                                          | GPL-3.0                                                                                  | Protocol reference, and a local server so the original client can log in. See `research/openmase.md`                     |
| `vendor/Torque-Marble-Blast-Gold/`        | Clone of https://github.com/HumanGamer/Torque-Marble-Blast-Gold: Torque Game Engine source on a TGE 1.2 base, edited to recreate Marble Blast Gold. Closest public tree to Botzin's engine (TGE 1.3 `HYPOTHESIS`)                                                                                                              | None stated. TGE 1.x was commercial GarageGames code                                     | Read-only reference for "is this stock Torque?". Copy nothing. See `research/engine-version.md`                          |
| `vendor/tge14/`                           | Clone of https://github.com/Elletra/tge14: the unmodified TGE 1.4 SDK install, sources under `$HWNDPARENT/`                                                                                                                                                                                                                    | None stated. TGE 1.x was commercial GarageGames code                                     | Read-only reference for stock engine code. Copy nothing. See `research/engine-version.md`                                |
| `vendor/Torque Engine DTS Unwrap parser/` | Ultimate Unwrap3D v3.50.78 DTS plugin: `dts_filter_64.dlx` (x86-64 Windows DLL, closed source), `dts_readme.txt`, export dialog screenshots. Imports DTS v22–28 and DSQ (skinned and rigid animation, bones, materials, UVs, LODs, collision meshes); exports DTS v24. Added by the owner, 2026-10-30; source URL not recorded | None stated; closed-source freeware. The readme says "recommended for personal use only" | Format reference for DTS/DSQ (T-004, T-009). May be reverse-engineered statically, on a copy under `work/`. Copy nothing |

## Rules

- **Nothing under `vendor/` is edited.** Update a clone with `git -C vendor/<repo> pull`. Patches we need live in our
  own workspaces.
- **Every addition gets a row above**, with its source URL and licence.
- **Licence before code.** Reading a vendored repository to learn a protocol or a format is fine. Copying or
  translating its code into our workspaces requires a licence check first. GPL-3.0 code such as OpenMASE would make
  the combined work GPL; record the decision in an ADR before doing it.
- **Lint, format and the editor ignore `vendor/`.**
