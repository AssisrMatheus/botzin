# `.gft` bitmap fonts (T-115)

> **Status:** Built. Layout stock; converter and nameplate text done; the pose-1 comparison awaits an independent agent.

## Layout

`base/client/ui/cache/*.gft` is stock Torque's `GFont` persist format, file version 1 (`csm_fileVersion`). It is the
reader in `vendor/Torque-Marble-Blast-Gold/engine/dgl/gFont.cc:388-439` (`GFont::read`, `GFont::write` follows at 441).
Stock TGE 1.4 replaced it with `GNewFont` (`vendor/tge14/$HWNDPARENT/engine/dgl/gNewFont.cc`, a different file), so
Botzin is on the older reader, as `engine-version.md` already suggests. All fields little-endian:

| Offset               | Field                        | Size        | `Arial_14.gft`                                                                                                                      |
| -------------------- | ---------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 0x00                 | version                      | `u32`       | 1                                                                                                                                   |
| 0x04                 | `mFontHeight` (cell height)  | `u32`       | 14 (`0e 00 00 00`)                                                                                                                  |
| 0x08                 | `mBaseLine`                  | `u32`       | 11                                                                                                                                  |
| 0x0c                 | glyph count                  | `u32`       | 224                                                                                                                                 |
| 0x10                 | glyph records, 9 bytes each  | n x 9       | `i16` bitmapIndex (-1: not drawn), `u8` xOffset, `u8` yOffset, `u8` width, `u8` height, `i8` xOrigin, `i8` yOrigin, `i8` xIncrement |
| 0x10 + 9n = 0x7f0    | sheet count                  | `u32`       | 1                                                                                                                                   |
| next                 | each sheet: a whole PNG file | varies      | 256x64, 8-bit grey (PNG colour type 0), offset 0x7f4, 0x7f4 + 8 signature                                                           |
| after the last sheet | remap table                  | 256 x `i16` | character code to glyph record, -1 for none                                                                                         |

Nothing follows the remap table (the file is 6685 bytes: 16 + 2016 + 4 + sheet + 512). Evidence: hex dump of
`work/assets/client/ui/cache/Arial_14.gft` (record 0 at 0x10 is `00 00 7b 26 00 00 00 00 03`: sheet 0, x 123, y 38,
no ink, advance 3: the space). `tooling/gft-convert` reads the file strictly: it fails on a wrong version, a truncated
field, a malformed sheet or any trailing byte, and it accepts all 62 `.gft` files of `client/ui/cache` (Arial 10 to 36, Bold, Italic, DS-Digital, 04B_03; Arial_36 has two sheets). So every byte of those
files is accounted for by the stock layout.

The sheet is grey 8-bit with values mostly 0 and 255 plus antialiasing steps. Stock `GFont` hands the PNG to
`GBitmap::readPNG`; that a grey PNG becomes an alpha mask is `HYPOTHESIS` (the nameplate port draws grey as alpha; the
pose-1 comparison is its check).

## Drawing (stock `dglDrawText`)

`vendor/Torque-Marble-Blast-Gold/engine/dgl/dgl.cc:333-349`: a glyph with width and height draws its quad at
`x + xOrigin`, `y + baseline - yOrigin`, `width` x `height` texels read at `(xOffset, yOffset)`, then the pen advances
`xIncrement - xOrigin` (net `xIncrement` after the `xOrigin` shift); a glyph without ink advances `xIncrement`. The
sheets use nearest filtering (`gFont.cc:431`). Text width is the sum of `xIncrement` (`getStrWidth`).

## Converter

`tooling/gft-convert` (Rust, listed in `tooling/index.md`) writes `<stem>.png` (the sheet, byte for byte) and
`<stem>.json` (`height`, `baseline`, `sheets`, `remap`, `chars` as `[sheet, x, y, width, height, xOrigin, yOrigin,
xIncrement]`). Output goes under `work/converted/client/ui/cache` and is never committed (INV-ORIGINALS-002).

`gft-convert measure work/assets/client/ui/cache/Arial_14.gft "Player (1)"` prints `advance 47 px` and the `P` as
5 x 8 (8 rows, `yOrigin` 8), the values T-109 measured.

## In the port

`apps/game/src/renderer/gui-font.ts` loads the converted pair through the dev server (`/__dev/gui-font/Arial_14.*`),
lays text out with the remap and `xIncrement`, and tints the sheet per colour (grey to alpha) on a cached canvas.
`nameplate.ts` blits each glyph from that sheet onto the plate texture with smoothing off; the fitted browser font size
(`GUI_FONT.emPx = 11`) and the hand-copied advance table are gone: cell height and baseline come from the file.
The match engine owns the font and disposes it at teardown or on a failed boot.
