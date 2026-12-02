# World-space combat feedback

> **Status:** Partial. The English build's server and draw rules are recovered. Visual agreement with the original and
> the PT-BR build's profile differences remain unmeasured.

## The server command

- `Armor::onDamage` accumulates a positive delta and schedules `Player::calcDamage` for 500 ms after the latest hit
  (`script:base/server/player.cs:1284-1303`). The callback receives the change in clamped damage level in six fractional
  places. `ShapeBase::setDamageLevel` calls it before the player's virtual update disables a fatally hit bot
  (`bin:0x4c29e0`, [damage level evidence](physics.md#damage-level-and-the-dead-threshold)).
- A repair applies a negative delta. The callback replaces that bot's accumulation and immediately calls
  `calcDamage`. A pending positive-damage timer still runs and can display zero (`player.cs:1304-1322`). Stock
  `ShapeBase::processTick` calls `onDamage` after removing the repair step from the level
  (`vendor/Torque-Marble-Blast-Gold/engine/game/shapeBase.cc:868-894`). The bot's configured repair rate is 100
  (`player.cs:603`).
- `calcDamage` floors the signed accumulator. A positive floor uses `- ` and profile 0. Every other value uses
  `+ ` and profile 1. The magnitude is absolute. It broadcasts the bot's transform at command time and zeros the
  accumulation (`player.cs:1317-1322`).
- Trap, double damage and health pickups broadcast the user's transform with profile 2
  (`script:base/server/item.cs:235,270,307`). Their English descriptions come from `lang/en-us.lng:43-45`.
  The HUD resolves all three descriptions through the page locale using the inventory catalog.
  The health pack announces the pickup immediately. Its repair amount is a separate message from the repair step.
- `clientCmdPushDisplay` forwards the text, position and type to `ShapeNameHud.pushDisplayText`
  (`script:base/client/game.cs:56-59`). These call sites and drawing routines use strings and bitmap glyphs for all
  three profiles.

## Profiles and motion

English `script:base/client/ui/playGui.gui:39-56` and `customProfiles.cs:481-494` give these values:

| Profile | Face                  | Offset |  Rise | Lifetime | Shadow              |
| ------- | --------------------- | -----: | ----: | -------: | ------------------- |
| Damage  | Pixel EX 20 FNF       | -20 px | 50 px |      4 s | —                   |
| Heal    | Pixel EX Green 20 FNF | -20 px | 50 px |      4 s | —                   |
| Item    | Impact 28 GFT         |  10 px | 60 px |      3 s | Black at +1 x, +1 y |

The source artifacts are the shipped scripts and RGBA number sheets, the original's
[bitmap font format](asset-formats.md#fnf-answer-to-q11-part-2), and REA/Ghidra 12.2 on
`work/bin/botzin.patch.exe` (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`).
The stock GUI has no display-text routine. See the [nameplate stock check](nameplate-hud.md#stock-check).

1. `bin:0x4e6740` reads the first three transform floats. `0x4e6660` appends one 28-byte record with the position,
   creation time, profile, delay and text. Client records are independent. Their anchors stay fixed and the vector
   grows as more are appended. `0x4e6347` removes expired records, and `0x4e6500` draws the remaining records after
   the nameplates.
2. `0x4e5ae0` applies the [nameplate range, view cone, line of sight and projection](nameplate-hud.md#the-rules-in-order-per-named-shape)
   to the fixed position with no shape opacity. The line-of-sight ray uses the position before the 0.6 m vertical
   offset. The distance fade uses the map's visible distance. The projected pixel is truncated.
3. `0x4e5770` divides the elapsed milliseconds by the profile lifetime. It draws the string at
   `x - floor(width / 2)`, `trunc(y - (fontHeight + offset + progress * rise))`. Alpha is the distance fade through
   80% of the lifetime, multiplied by `(1 - progress) / 0.2` from then to expiry (the constants are the doubles at
   `0x72c2c0` and `0x71c890`). The font colour is white modulation. The green is baked into the heal glyphs.
   The optional shadow is drawn first at one pixel down and right.

For a local visual comparison with the exact Impact face, use
`pnpm --filter @botzin/gft-convert start convert work/assets/client/ui/cache/Impact_28.gft --out work/converted/client/ui/cache`.
The local server reads the two FNF faces from `work/assets/client/ui/cache`. When any original face is unavailable
the port rasterizes a system font for that profile. The renderer's pooled batch has 128 simultaneous slots. It
projects and animates the slots on the GPU and refreshes line of sight through the world ray when the camera
position or a live anchor changes.
