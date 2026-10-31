# Engine version (2026-10-30)

> **Status:** Partial

Botzin 1.17 is built on **Torque Game Engine, pre-1.4 (1.2/1.3 era)** with Synapse Gaming's Lighting Pack added.
It is older than TGE 1.4, so the `HYPOTHESIS` of TGE 1.4.x/1.5.x in `binary-survey.md` was wrong. **1.3** rather
than 1.2 stays a `HYPOTHESIS`: it rests on one class, and no TGE 1.3 source or change list is public (searched
2026-10-30, see "1.2 versus 1.3: settled as far as evidence allows"). No decision depends on that sub-label
(ADR 0014). Q1 is closed with this answer.

## The readable binary

`vendor/Botzin!!!/Install/patch_install/botzin.patch.exe` (6,373,376 bytes, sha256 `18a1eb2e…e46b`) is an
**unpacked `botzin.gll`**. It ships with the 2026 community patch installer next to `hostServer.cs` and
`joinServer.cs`. Evidence:

- Same PE timestamp as `botzin.gll`: `Sat Mar 17 14:35:31 2007`, linker 8.0 (`objdump -p`).
- Same section names (`GLP0` VMA `0x401000`, `GLP1` VMA `0x8a8000`), but the code disassembles and has 40,409
  strings of 5+ characters.
- The compile stamp `Mar 17 2007 at 14:08:28` sits at file offset `0x32aaac` (VA `0x72b6ac`), returned by
  `getCompileTimeString` at VA `0x4e2610`.

This copy is used for all the evidence below. An analysis copy is at `work/bin/botzin.patch.exe`. It changes
T-001: an unpacked image already exists, though its import table and OEP have not been checked in Ghidra yet.

## The version number is Botzin's, not Torque's

`getVersionString` (VA `0x4e25c0`) formats the global at `0x941cbc` as `"%5.2f"` divided by `100.0` (double at
`0x72b6a0`). A static initializer at VA `0x70a740` copies its value from `0x785000`, which holds `0x75` = 117,
followed by the string `Sat Mar 17 1…`. So the version number is Botzin 1.17, matching `version.bin`. The engine
release is not stamped, so it has to be identified from the code.

## Older than TGE 1.4

Compared against the stock TGE 1.4 SDK in `vendor/tge14` (`TORQUE_GAME_ENGINE 1400`). Lists are in
`work/engine-version/`.

| Evidence                                                                                                               | TGE 1.4                                                      | Botzin                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Assert source paths (`..\engine\…\*.cc`, 146 distinct)                                                                 | GUI split into `gui/controls/`, `gui/core/`, `gui/editor/` … | Flat: `engine/gui/guiTextCtrl.cc`, `guiPopUpCtrl.cc`, `guiMLTextCtrl.cc` … |
| Font cache                                                                                                             | `.uft` (`engine/game/main.cc:133`, `gNewFont.cc`)            | `%s/%s_%d.gft`; 62 `.gft` files in `base/client/ui/cache`                  |
| Unicode console functions `utf8len`, `populateFontCacheRange`, `exportCachedFont`, `dumpFontCacheStatus`               | Present                                                      | Absent                                                                     |
| Classes `GuiTabBookCtrl`, `GuiStackControl`, `GuiPaneControl`, `GuiTheoraCtrl`, `LangTable`, `SimChunk`, `InteriorMap` | Present                                                      | Absent                                                                     |
| Lighting                                                                                                               | Built in (`lightingSystem/`)                                 | Add-on: `engine/synapseGaming/contentPacks/lightingPack/sgTSStatic.cc`     |

Editor classes (`WorldEditor`, `TerrainEditor`) are absent too, but they exist in every TGE release, so Green Land
Studios stripped them. That alone proves nothing about the version.

## Matches a TGE 1.2/1.3-era tree

Compared against `vendor/Torque-Marble-Blast-Gold`, a Marble Blast Gold reconstruction on a TGE 1.2 base
(`engine/game/version.cc`: `csgVersionNumber = 1200`):

- 138 of Botzin's 146 source paths exist there. The other 8 are Botzin's own (`game/actor.cc`, `game/movie.cc`,
  `game/fps/guiWindHud.cc`, `game/net/stcpObject.cc`), community resources (`game/rigidShape.cc`,
  `gui/guiObjectView.cc`) or the Synapse Lighting Pack (2 files).
- Every TGE 1.4 console function found in Botzin is also in this tree. One TGE 1.4 console class found in Botzin
  is not: `GuiBitmapButtonTextCtrl`.

`HYPOTHESIS`: TGE 1.3 rather than 1.2, because Botzin has `GuiBitmapButtonTextCtrl`, which the 1.2 tree lacks, and
because the Synapse Lighting Pack targeted TGE 1.3. Confirm against a stock TGE 1.3 tree, or rule out that the MBG
reconstruction dropped that class.

## 1.2 versus 1.3: settled as far as evidence allows (2026-10-30, re-architect)

**Older than 1.4, now with a GarageGames citation.** TDN's "Torque 1.4 What's New"
([mirror](https://bl.kenko.dev/Websites/tdn.garagegames.com/wiki/Torque/1.4/WhatsNew.html)) lists Unicode (UTF-8)
support and Ogg Theora playback through `GuiTheoraCtrl` as new in 1.4. Botzin has neither: no `utf8len` or font-cache
console functions, `.gft` not `.uft` caches, and no `GuiTheoraCtrl` (table above).

**String literals favour the 1.2 tree.** Method: every C/C++ string literal of 12+ characters under each tree's
`engine/` that occurs in only one of the two trees, tested for exact presence in `strings -n 8` of
`work/bin/botzin.patch.exe`. This was a one-off check, with nothing written to the repo.

| Literals only in                               | Count | Found in Botzin                                                                                                                                                                                                                      |
| ---------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vendor/Torque-Marble-Blast-Gold/engine` (1.2) | 417   | **65**, e.g. `>>> Advanced script error report.  Line %d.`, `GuiInspector: Attempt to toggle non-group field expansion!`, `useFieldGrouping`, `OpenGLDevice::setScreenMode -- can't go smaller than 640x480!`, `*DataPtr` type names |
| `vendor/tge14/$HWNDPARENT/engine` (1.4)        | 741   | **7**, all generic class or profile names (`AudioEmitter`, `InteriorInstance`, `ParticleEmitterNode`, `PhysicalZone`, `Precipitation`, `TerrainBlock`, `tooltipprofile`)                                                             |

So where 1.2 and 1.4 wording differ, Botzin almost always has the 1.2 wording. This fits 1.2, or a 1.3 that kept
1.2's wording. It cannot separate the two.

**Why 1.2 versus 1.3 cannot be settled.** The one 1.3-side indicator is still `GuiBitmapButtonTextCtrl`: present in
Botzin and stock 1.4 (`gui/controls/guiBitmapButtonCtrl.h:58`), absent from the 1.2 tree. That could be a 1.3
addition, a community resource, or a class the MBG reconstruction dropped. Settling it needs a dated 1.2 → 1.3 change
list, and none could be found (2026-10-30):

- `engine/engine.changelog.txt` is byte-identical in both reference trees (4,116 bytes; its only section is
  `changelog_1_2`, "Changes in Torque HEAD"). The TGE documentation mirror
  ([Torque3D-GameEngine/TorqueGameEngine-Documentation](https://github.com/Torque3D-GameEngine/TorqueGameEngine-Documentation),
  `Engine/Reference/changelog.html`) has the same text.
- The changelist URL it cites, `garagegames.com/docs/torque.sdk/changelist/`, has only a 2002-08-02 Wayback
  snapshot (the `wayback/available` API returns the same for target dates in 2003, 2004 and 2005). The 2005 TGE
  product page (Wayback, `pg/product/view.php?id=1`) names no version.
- The TDN mirror has 1.4, 1.5, 1.5.1 and 1.5.2 notes; `Torque/1.3/WhatsNew.html` and similar paths return 404.
- GitHub repository and code search finds no TGE 1.3 tree (`csgVersionNumber = 1300`, `TORQUE_GAME_ENGINE 1300`: no
  hits). The 2005 archive at `git.skylar.tech/skylord123/TorqueGameEngine2005`, described as "TGE v1.2", is stock
  1.4 (`engine/core/torqueConfig.h:26`, `TORQUE_GAME_ENGINE 1400`; `gui/controls/`, `GuiTheoraCtrl`, `i18n/`). It was
  read in a temporary directory and deleted. Nothing was kept.
- The owner has no SDK (Q1, owner, 2026-10-30).

The Synapse Lighting Pack does not date the base either: TLK existed by May 2005 for TGE 1.3/1.4-era games
(GarageGames press release via [Game Developer](https://www.gamedeveloper.com/press-release/warzone-explodes-out-of-the-garage))
and became part of TGE 1.5. Botzin's add-on layout (`engine/synapseGaming/contentPacks/lightingPack/`) shows only
that it is pre-1.5.

**Result.** Q1 is answered: pre-1.4, 1.2/1.3 era, with 1.3 as a `HYPOTHESIS`. T-002 stays open, deferred, in case a 1.3
change list turns up (for example a later Wayback capture). No port decision waits on it (ADR 0014).

## Open-source Torque: the closest available version (Q1, owner 2026-10-30)

No TGE 1.x release was ever open-sourced. Wikipedia's [Torque (game engine)](<https://en.wikipedia.org/wiki/Torque_(game_engine)>)
documents only Torque 3D and Torque 2D as MIT releases. Every TGE 1.x tree on GitHub carries no licence.

| Version                                                        | Licence and date                                                                                                                                    | Relation to Botzin's engine                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **[Torque 3D](https://github.com/TorqueGameEngines/Torque3D)** | MIT since 1.2, 2012-09-20; `LICENSE.md` "Copyright (c) 2012-2016 GarageGames, LLC"; latest tag v4.0.3 (2023-02-07), `development` pushed 2026-09-26 | **The closest open-source version.** TGE → TGEA (Torque Shader Engine, "an expanded version of Torque Game Engine") → Torque 3D. It keeps TGE's console, SimObject, networking and DTS/DIF/TER lineage, but it has a GFX layer, a rewritten lighting system, an asset system and many changed classes. `HYPOTHESIS`: low-level stock code (math, BitStream, collision primitives) is close to TGE 1.2/1.3, while `Player` and `ShapeBase` have drifted |
| [Torque 2D](https://github.com/TorqueGameEngines/Torque2D)     | MIT since 2.0, 2013-02-05                                                                                                                           | 2D only (from Torque Game Builder and iTorque2D). Shares the console and TorqueScript lineage. No 3D engine                                                                                                                                                                                                                                                                                                                                            |

Use (ADR 0014, Proposed): Torque 3D is the only Torque C++ that may be compiled into the port, one named piece at a
time, behind a Rust seam, pinned to a tag, and only after that piece's trace oracle against Botzin passes.

## WebAssembly ports of Torque (Q3, 2026-10-30)

| Port                                                                                                                                                                                                                     | Licence | State                                                                                                                                                                                                        | Fit for Botzin                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Torque 2D, in tree: `engine/source/platformEmscripten/`, `platform/platformNet_Emscripten.cpp`                                                                                                                           | MIT     | In the `TorqueGameEngines/Torque2D` default branch. The [Web Deployment Guide](https://github.com/TorqueGameEngines/Torque2D/wiki/Web-Deployment-Guide) builds `Torque2D.html/.js/.data`, WebGL              | Low. 2D engine. It is a reference for stubbing a Torque platform layer (alerts, audio, CPU info, net, FS) under Emscripten |
| James Urquhart's Torque2D Emscripten port ([2013](https://cuppadev.co.uk/2013/12/16/torque2d-in-a-web-browser.html), [source 2014](https://cuppadev.co.uk/2014/01/23/torque2d-emscripten-port-sourcecode-released.html)) | MIT     | Historical; asm.js era. "Nearly everything works (excluding networking)". Upstreamed into the row above                                                                                                      | Same as above                                                                                                              |
| Torque 3D                                                                                                                                                                                                                | MIT     | No Emscripten or WASM platform in the tree (only assimp's bundled draco `emscripten` files). GitHub search for `torque3d emscripten`, `torque wasm`, `torque webassembly`, `tge emscripten`: no repositories | None to start from                                                                                                         |
| TGE 1.x                                                                                                                                                                                                                  | —       | None found                                                                                                                                                                                                   | —                                                                                                                          |

Answer: no WASM port of a 3D Torque exists. A Torque 3D piece starts from its source, with Torque 2D's Emscripten
platform as the pattern for stubs. Non-Torque browser work around TorqueScript exists (for example
`RandomityGuy/hxTorqueScript`, no licence), but ADR 0011 runs no TorqueScript in the tick.

## Source trees

No stock TGE 1.3 source is public that we could find (GitHub repository and code search, 2026-10-30). The two
closest trees are cloned under `vendor/` ([`../architecture/vendor.md`](../architecture/vendor.md)):

| Path                               | Base            | Use                                                                                                                                   |
| ---------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `vendor/Torque-Marble-Blast-Gold/` | TGE 1.2, edited | Closest layout and API to Botzin. Marble Blast code mixed in, so check a function against `tge14` too                                 |
| `vendor/tge14/$HWNDPARENT/`        | Stock TGE 1.4   | Unmodified SDK install. The GUI tree, fonts and lighting differ from Botzin; other stock code is probably close to 1.3 (`HYPOTHESIS`) |

**Licence:** TGE 1.x was commercial GarageGames SDK code, and neither upload carries a licence. Only Torque 3D
(from 1.2, 2012) is MIT. Treat both trees as read-only references for "is this stock Torque?", and copy nothing
from them into our workspaces.

## Next

- T-002 (deferred): run its discriminator probe only if a dated 1.2 → 1.3 change list is found.
- Q2 is answered by ADR 0014 (Proposed). It needs the independent review in T-022.
- T-001: load `work/bin/botzin.patch.exe` in Ghidra via REA and check its imports and entry point.
