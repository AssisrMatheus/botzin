# @botzin/fonts

> **Status:** Partial

Font files, no code. Sources, SHA-256 sums, licence quotes and how each was matched against the original's font
caches: [`docs/fonts/sources.md`](../../docs/fonts/sources.md). What uses each font: [`docs/fonts/usage.md`](../../docs/fonts/usage.md).

| Folder          | Holds                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `original/`     | The fonts the original game names, as their authors or Microsoft distributed them: each author's archive next to its unpacked files and licence text, and Microsoft's redistributable installers |
| `alternatives/` | SIL OFL 1.1 alternatives (variable where one exists), each with its licence file                                                                                                                 |

Rules:

- The port draws the original's own glyph caches, not these files: the HUD's digits come from the original's `.gft`
  glyphs, converted into one glyph atlas by `asset-pack atlas` and shipped in the released `ui/atlases` bundle (owner,
  2026-11-20: "we do ship the original glyphs, converted into an atlas with all the glyphs"; ADR 0042, T-424). Nothing
  imports these files yet; using one in the app is a decision for the task that does it.
- These are third-party fonts, not original game files, so [release asset staging](../../docs/specs/release/versions.md#static-release-staging) does not cover them; their own licences
  do. Several forbid modification or redistribution outside the original archive (Ozone, FFF Galaxy, DS-Digital,
  Microsoft fonts). Keep each archive and licence file with its font, never edit a font file, and check the licence
  before this repository is published or a build ships a font.
- Import a file by path, for example `@botzin/fonts/alternatives/doto/Doto[ROND,wght].ttf`.
