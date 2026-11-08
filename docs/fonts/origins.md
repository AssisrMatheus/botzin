# Font origins

> **Status:** Partial

Where each font the original uses comes from. Researched 2026-11-08. Licences are those in each author's own archive,
kept in [`packages/fonts/`](../../packages/fonts/README.md) and quoted in [`sources.md`](sources.md); whether the port may ship glyphs from the original's
caches, or a TTF, is an owner question, not settled here.

The game ships no font files, only pre-rendered caches ([`hud.md`](hud.md#where-the-fonts-come-from)). Comparisons
render the downloaded TTF with Pillow next to the cache converted by `gft-convert`; images in `work/font-id/`.

## Identified

| Font (game name)       | Author and date                                                                       | How identified                                                                                                                                                                | Licence (author's file)                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Ozone                  | Andreas Nylin, dustBUST fonts, 2000 (name table: "Copyright by dustBUST Fonts 2000.") | **Confirmed:** `Ozone.ttf` at 24 px matches the `Ozone_24` cache glyph for glyph (`ttf-vs-cache.png`)                                                                         | Non-commercial use free; no renaming, editing or variations                                        |
| 04B_03                 | Yuji Oshimoto, 04 (www.04.jp.org), 1999-2003                                          | **Confirmed:** `04B_03__.TTF` at 8 px matches the `04B_03_8` cache exactly (`originals-vs-cache.png`)                                                                         | Freeware; commercial redistribution needs the author's permission                                  |
| FFF Galaxy Bold        | Fonts For Flash (fontsforflash.com), 2002                                             | **Same design:** `FFFGALAX.TTF` matches the `FFF_Galaxy_Bold_12` shapes; the cache is heavier, as Windows emboldens a font that has no bold file (`HYPOTHESIS` for the cause) | Commercial FFF licence: no redistribution or modification without written permission               |
| Pixel Ex New, Pixel EX | Pixel Ex: Swamp Design, 1999 (name table: "Swamp Design - http://surf.to/swamp")      | **Same design, digits changed:** the author's `PixelEx.ttf` against the `Pixel_Ex_New_10` and `_19` caches (next section)                                                     | None: the author's download page offered it freely with no terms                                   |
| DS-Digital             | Dusit Supasawat, DS-Font, 1998                                                        | Named by the scripts, but **not what the game draws** (next section)                                                                                                          | Shareware: $20 personal, $45 commercial                                                            |
| Arial, Impact          | Monotype for Microsoft                                                                | Standard faces; Arial 2.82 and Impact 2.35 from Microsoft's core fonts installers. Not compared                                                                               | Microsoft core fonts EULA (not read, `HYPOTHESIS`: free use, redistribution only as the installer) |
| Tahoma, Lucida Console | Microsoft Windows fonts                                                               | Standard faces; not compared                                                                                                                                                  | Licensed with Windows; no free download                                                            |

## Pixel Ex New

The game asks for "Pixel Ex New" (wind speed and unit); no font of that name exists online or among the author's
archived files. Its caches match Swamp Design's Pixel Ex (1999) in every glyph shape, with one difference: **all digits
have the same advance.** In `Pixel_Ex_New_19` every digit, `K`, `M` and `H` advance 23 px, `1` included (ink 5 px
wide, so it sits in a full cell); in `PixelEx.ttf` the `1` advances 290 units against 870 for the other digits
(`hmtx`, 1000 units per em). So "Pixel Ex New" is most likely Pixel Ex with tabular digits, made so the wind number
does not shift as it changes (`HYPOTHESIS` for who made it and why; the advances are measured). Render:
`work/font-id/pixelex-original.png`. For parity the port draws the cache, which already has the fixed digits.

## DS-Digital is Arial in the game

`DS-Digital_14.gft` is byte-identical to `Arial_14.gft` (`cmp` of the two files: no difference). The other DS-Digital
caches (9, 18, 26) also hold ordinary Arial-like glyphs, not the 7-segment shapes of `DS-DIGI.TTF`
(`work/font-id/ds-digital-substitute.png`, `ds18.png`). Torque builds a cache by asking Windows for the face by name;
Windows substitutes its default when the face is not installed, and the cache keeps the requested name. So the machine
that built the caches most likely lacked DS-Digital (`HYPOTHESIS` for the cause; the identical file is a fact). For
parity the port draws these caches as they are: the info screen's player stats (`InfoGui.gui`, see [`usage.md`](usage.md))
look like Arial in the original.

## The `.fnf` bitmap fonts

The two `.fnf` families are pictures, not font files: the glyphs were rendered once and saved as PNG sheets (layout in
[`../research/asset-formats.md`](../research/asset-formats.md#fnf-answer-to-q11-part-2)).

| File                                       | Rendered from                                                          | Glyphs                          |
| ------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------- |
| `Impact_Bold_Italic_80.fnf`, 9 sheets      | Impact, bold italic, 80 px, white (by its name; the shapes are Impact) | 127, chars 32 to 251            |
| `Pixel_EX_20.fnf`, `Pixel_EX_Green_20.fnf` | Pixel Ex, 20 px; white, and a green copy (by name and shape)           | 13: space, `+`, `-`, `0` to `9` |

The PNG sheets are dated 2006-08-14 in the install; who made them is unknown.

## Sources

- Ozone: [fontget.com](https://www.fontget.com/font/ozone/), [fonts4free.net](https://www.fonts4free.net/ozone-font.html),
  [ffonts.net](https://www.ffonts.net/Ozone.font), [fontpalace.com](https://www.fontpalace.com/font-details/Ozone/)
- Pixel Ex: [wfonts.com](https://www.wfonts.com/font/pixel-ex), [cooltext.com](https://cooltext.com/Download-Font-Pixel+Ex),
  [fontsgeek.com](https://fontsgeek.com/pixel-ex-font)
- 04B_03: [cufonfonts.com](https://www.cufonfonts.com/font/04b03), [FontSpace](https://www.fontspace.com/04b03-font-f721),
  [fontmeme.com](https://fontmeme.com/polices/police-04b03/),
  [Fedora legal list, 2015](https://lists.fedoraproject.org/pipermail/legal/2015-January/002559.html)
- FFF Galaxy: [cufonfonts.com](https://www.cufonfonts.com/font/fff-galaxy)
- DS-Digital: [cufonfonts.com](https://www.cufonfonts.com/font/ds-digital), [befonts.com](https://befonts.com/ds-digital-font.html),
  [fontsgeek.com](https://fontsgeek.com/ds-digital-font)
