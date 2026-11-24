# Invariants: original game files

> **Status:** Built

## INV-ORIGINALS-001: The original install is never modified

> **Status:** Active · **Decided:** 2026-10-30, project setup session

Nothing under `vendor/Botzin!!!/` is changed by tooling or agents. Analysis works on copies under `work/`. The
Wine prefix's own runtime state (registry, caches) changing while the game runs is expected.

## INV-ORIGINALS-002: Original game files are never committed or redistributed

> **Status:** Retired 2026-11-14, replaced by INV-ORIGINALS-005 (owner: original assets may be stored in the private
> repository through Git LFS) · **Decided:** 2026-10-30, project setup session

The original binaries and assets belong to Green Land Studios. They are used under the owners' permission to
reverse-engineer the game, and that permission does not cover redistribution. They stay out of git and out of
any published build unless the owners grant that separately.

## INV-ORIGINALS-003: Original and dumped binaries only run inside Wine

> **Status:** Retired 2026-10-30, replaced by INV-ORIGINALS-004 (owner: on Windows, originals run directly) · **Decided:** 2026-10-30, project setup session

The original executables, and any binary unpacked or dumped from them, run only inside the Wine prefix. They
never run natively on the host.

## INV-ORIGINALS-004: Original and dumped binaries run directly on Windows, and only inside Wine elsewhere

> **Status:** Active · **Decided:** 2026-10-30, owner rule (replaces INV-ORIGINALS-003)

- On a Windows host, the original executables, and any binary unpacked or dumped from them, run directly.
- On any other host (Linux, macOS), they run only inside the Wine prefix, never natively and never through a tool
  that launches them outside Wine.
- Wine is a development aid for running what has not been ported yet. The finished app never needs Wine or any
  original binary.
- Owner preference (2026-10-30): on Linux, run them with Proton through Lutris (`umu-run` with a GE-Proton or
  UMU-Proton build) where it works, and plain Wine only where Proton does not. Proton is Wine-based, so a Proton
  prefix counts as "the Wine prefix" in this rule.

## INV-ORIGINALS-005: Original game assets live only in the private repository, through Git LFS, and are never redistributed

> **Status:** Retired 2026-11-24, replaced by INV-ORIGINALS-006 · **Decided:** 2026-11-14, owner rule (replaces INV-ORIGINALS-002)

- The original game's assets and scripts may be committed under `originals/`, stored through Git LFS, to the
  private repository `AssisrMatheus/botzin` only. They cover shapes and sequences, interiors, terrains, missions,
  textures and images, sounds, fonts, GUI and language files, and the compiled (`.dso`) and decompiled scripts.
- Original executables and packed or dumped binaries are never committed: `botzin.exe`, `botzin.gll` (the packed
  engine), `botzin.gau` (the updater), the installers, `botzin.patch.exe`, the uninstaller and the DLLs.
- Scratch output under `work/` stays git-ignored, converted assets included.
- The originals belong to Green Land Studios and are used under the owners' permission to reverse-engineer the game.
  Nothing original, raw or converted, goes into a public repository or any published build unless the owners grant
  that separately.
- The copies in git are not the install: INV-ORIGINALS-001 still holds for `vendor/Botzin!!!/`.

## INV-ORIGINALS-006: The playable game and its runtime content may be published

> **Status:** Active · **Decided:** 2026-11-24, owner rule (replaces INV-ORIGINALS-005)

- The project may build and publish the browser game, host it on a CDN and serve its required original and converted
  runtime assets to real players, including downloads for offline play.
- Source assets and scripts stay in the private repository under `originals/` through Git LFS. Release packaging
  selects the files the browser uses. Scratch output under `work/` stays git-ignored.
- The original Windows executables, DLLs, installers and packed or dumped binaries stay outside git and deployment.
  INV-ORIGINALS-001 continues to protect the original install.
