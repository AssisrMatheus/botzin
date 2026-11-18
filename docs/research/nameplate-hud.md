# The name and health plate (`GuiShapeNameHud`)

> **Status:** Partial. The rules are settled from the binary, the scripts and the font cache (T-109 attempts 1 and 2). The
> port draws the bar at `damageRect` 32 x 4 and the text at the bitmap font's metrics in fixed GUI pixels and matches
> `stop-6.png` (scaled to 800x600) in position exactly. The independent comparison of attempt 2 is still to be recorded;
> the remaining `HYPOTHESIS` items are marked below.

What the original draws over every bot (`Player (1)` and a small bar), where it puts it, when it hides it, and what the
port does. Addresses are in `work/bin/botzin.patch.exe`, the unpacked `botzin.gll` (`engine-version.md`); `script:` paths
are under `work/scripts/decompiled/`.

## Stock check

Botzin's `GuiShapeNameHud` is a modified stock control (`vendor/tge14/$HWNDPARENT/engine/game/fps/guiShapeNameHud.cc`).
It keeps the field names `verticalOffset` and `distanceFade` and the scan over the client connection's `ShapeBase`
objects, and differs in these ways (all from the decompiled `onRender` at `bin:0x4e61f0` and its helper at `bin:0x4e5ae0`):

| Stock                                                | Botzin                                                                                                                                               |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| fill and frame rectangle over the whole control      | none                                                                                                                                                 |
| `showYourself` absent: the control object is skipped | `showYourself` field at `+0xc8` (registered at `bin:0x4e522c`); `(shape != control && !showYourself) \|\| showYourself` draws the control object too |
| LOS ray hits terrain, interiors and shapes           | mask `DAT_008fd1dc` = 12 = `TerrainObjectType \| InteriorObjectType` (`bin:0x4e5c3a`): shapes do not hide a plate                                    |
| name in `mTextColor`, alpha = opacity                | text colour = `profile->fontColors[team + 5]`, a black drop shadow, then a health bar                                                                |
| no bar                                               | outline and fill rectangle from `damageFrameColor`, `damageFillColor`, `damageRect` (`bin:0x4e5410`)                                                 |
| none                                                 | `pushDisplayText` (damage and heal numbers, item text; `script:base/client/game.cs:59 "pushDisplayText"`), out of scope here                         |

## The script's values

`script:base/client/ui/playGui.gui:29 "GuiShapeNameHud"` instantiates `ShapeNameHud`: `verticalOffset = 0.6` (`script:base/client/ui/playGui.gui:39 "verticalOffset"`), `distanceFade = 0.01` (`:40 "distanceFade"`),
`showYourself = 1` (`:41 "showYourself"`), `damageFillColor = "0 1 0 1"` (`:42 "damageFillColor"`), `damageFrameColor = "1 0 0 1"` (`:43 "damageFrameColor"`), `damageRect = "32 4"` (`:44 "damageRect"`). The profile is
`GuiShapeNameProfile` (`script:base/client/ui/customProfiles.cs:476 "GuiShapeNameProfile"`): `fontColors["6"] = 255 0 0`,
`fontColors["7"] = 255 255 255`, `fontShadow = 1`, and no `fontType`, so it copies `GuiDefaultProfile` (`Arial`, size `14`,
`script:base/client/ui/defaultProfiles.cs:17 "fontType"`, `script:base/client/ui/defaultProfiles.cs:18 "fontSize"`; the copy is `GuiControlProfile::GuiControlProfile`, stock
`guiTypes.cc:115-170`).

The name is `%player.setShapeName(%this.nameBase @ " (" @ %i + 1 @ ")")` (`script:base/server/game.cs:719 "setShapeName"`;
see "Where the name comes from" below);
`%player.setTeamId(%this.team)` (`script:base/server/game.cs:721 "setTeamId"`); teams are 1 and 2 (`getBestTeam`, `script:base/server/gamelobby.cs:303 "getBestTeam"`).

## The rules, in order (per named shape)

Source: `bin:0x4e61f0` (the scan), `bin:0x4e5ae0` (one shape).

1. **Anchor.** The shape's render _eye_ transform for a player (`getRenderEyeTransform`, vtable `+0x17c`), its render
   transform otherwise. The port uses the animated `Eye` node of the bot (`docs/research/asset-formats.md:309-316`).
2. **Range.** `0 < distance <= visibleDistance` (`bin:0x4e5b2c`); `visibleDistance` is the client scene graph's
   (`[0x9b28ec + 0xa4]`), 500 on `world_1` (`script:base/data/missions/world_1.mis:29 "visibleDistance"`).
3. **View cone.** `dot(dirToShape, cameraForward) >= radians(fov) / 2 - 0.2` (`bin:0x4e5c02`; the double at `0x71c890` is
   0.2; `fov` is the horizontal FOV in degrees from `getControlCameraFov`). Stock has the same `radians / 2` (a bug that
   makes the cone wider than the screen), minus nothing. At 90 degrees the threshold is 0.585.
4. **Line of sight.** `castRay(cameraPos, eyePos, 12)` with the shape and its mount's collision off (`bin:0x4e5c44`).
5. **Opacity.** `fade = distanceFade * visibleDistance`; `d < fade ? 1 : 1 - (d - fade) / (visible - fade)`; times
   `shape[0x720]` (`bin:0x4e5c88`, 1.0 when no shape). `HYPOTHESIS`: that float is `ShapeBase`'s fade value (a spawning
   or dying shape); the port multiplies by the snapshot's `opacity`.
6. **Projection.** `pos.z += verticalOffset` (0.6), `GuiTSCtrl::project` (`bin:0x56d3e0`), then `(S32)` truncation of x
   and y (`bin:0x4e5d1e`, `__ftol`).
7. **Text** (`bin:0x4e5660`; font and sizes in "The font" below): `x -= strWidth / 2` (integer), `y -= fontHeight`; draw the string in black at that
   position, then in the team colour at `(x - 1, y - 1)`, with `dglDrawText(font, pos, text, NULL, 9)`.
   Colour: `bin:0x4e5d47` loads `profile + 0x78 + team * 4`, and the profile's `fontColors` field starts at `+0x64`
   (`bin:0x56df0d`, offset `0x64`, ten entries), so the entry is `fontColors[team + 5]`: team 1 is entry 6 (red), team 2
   is entry 7 (white). Teams with no entry set read an unset colour: `HYPOTHESIS`, white in the port.
8. **Bar** (`bin:0x4e5410`): both colours' alpha = opacity; frame rectangle `(x - W/2, y, W, H)` (`dglDrawRect`, which
   draws `W` columns and `H` rows, as measured: 32 x 4 at 800x600); fill rectangle `(x - W/2 + 1, y + 1, trunc((W - 2) * h), H - 2)`, at least 1 wide while
   `h > 0`, none at 0 (`dglDrawRectFill`); `h = 1 - damage / maxDamage` (`bin:0x4c2f00` is `shape[0x6e0] / datablock[0x78]`,
   so `h` is the share left). `W`, `H` are `damageRect`.

## GUI pixels: no scaling

The original draws the plate in fixed window pixels: nothing scales `damageRect` or the font with the resolution.

- `GuiCanvas::renderFrame` sets the canvas bounds to the window (`mBounds = RectI(0, 0, size.x, size.y)` from
  `Platform::getWindowSize()`, stock `vendor/tge14/$HWNDPARENT/engine/gui/core/guiCanvas.cc:1101`; 1011 in Marble Blast Gold). A control with
  `horizSizing`/`vertSizing = "relative"` (the plate control has both, `script:base/client/ui/playGui.gui:33-34`, with
  `extent = "800 600"`, `:35`) only has its own bounds rescaled; `GuiShapeNameHud::onRender` reads `damageRect` as it is
  (`bin:0x4e5410` reads `[esi+0xc0]` and `[esi+0xc4]`) and the text uses the profile's font at its own size, so both are
  whole pixels of the window at any resolution.
- Evidence it is unscaled: `work/t-028/game/base/prefs.cs:107,110` has `$pref::Video::fullScreen = "1"` and
  `$pref::Video::resolution = "800 600 "`, and `work/t-028/run/stop-6.png` (1024x768) is that 800x600 frame stretched by
  1.28. Scaled back to 800x600 the bar is exactly 32 x 4 (frame x 384..415, rows 250..253; fill 30 x 2 on rows 251..252)
  around the point (400, 250). Stretching the port's 800x600 frame by 1.28 reproduces `stop-6.png`'s bar to 1 % mean
  difference per channel (`work/t-109/v2/compare-800.txt`), so the 40 x 5 of attempt 1 was a capture artefact of that
  stretch, not a rule. The stretch itself was done outside the game (`HYPOTHESIS`: Proton's fullscreen mode emulation).
- The port therefore draws `damageRect` and the text in device pixels at every window size (`DAMAGE_RECT`, the `.gft` cell,
  `nameplate-rules.ts`): a larger window shows a smaller plate, as it did in the original.

## The font

`GuiShapeNameProfile` has no `fontType`, so it copies `GuiDefaultProfile`: `Arial`, size 14. The game loads a cached
bitmap font for it: `base/client/ui/cache/Arial_14.gft` (`$Gui::fontCacheDirectory = ExpandFilename("./cache")`,
`script:base/client/ui/defaultProfiles.cs:1`; the copy used by T-028's capture is
`work/t-028/game/base/client/ui/cache/Arial_14.gft`). It is a `GOldFont` file, version 1 (stock `gFont.cc:393-441`:
version, cell height, baseline, glyph count, one record of 9 bytes per glyph, PNG sheets, a 256-entry `S16` remap
table; `work/t-109/v2/gft.py` reads it). Arial_14 has cell height 14, baseline 11, 224 glyphs, one sheet.

| Glyph (P l a y e r space ( 1 )) | `xIncrement` (pixels) |
| ------------------------------- | --------------------- |
| 6 2 6 6 6 4 3 4 6 4             | string width 47       |

`Player (1)` is 47 pixels wide, its capital `P` 8 rows tall. At 800x600 the text box is therefore `x = 400 - 23 = 377`
(black copy) and `376` (colour copy), cap rows `y = 250 - 14 .. 250 - 15 + 8`; scaled by 1.28 this gives the
59 px ink and 10-row `P` that attempt 1 measured in `stop-6.png` and wrongly read as Arial at 13 px. In the downscaled
`stop-6.png` the text ink spans x 376..421, rows 238..247 against the port's 377..421, 238..247.

## What the original capture shows

`work/t-028/run/stop-6.png` (1024x768 stretch of an 800x600 frame, the original in pose 1, camera at Torque
(14.595, -328.421, 62.961), horizontal FOV 90), resampled to 800x600 with PIL's antialiased reducing resize (BOX,
BILINEAR and LANCZOS give the same geometry):

| Item        | Measured at 800x600                                                                                                                                                                                                                                                        | Derivation                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| anchor      | (400, 250)                                                                                                                                                                                                                                                                 | frame x 384..415, top row 250; `400 - 32/2 = 384`                                            |
| eye depth   | 4.8 m (`cameraMaxDist = 5`, `script:base/server/player.cs:586 "cameraMaxDist"`)                                                                                                                                                                                            | `250 = 300 - 0.6 * 400 / depth`                                                              |
| bar         | 32 x 4 red frame, 30 x 2 green fill on rows 251..252                                                                                                                                                                                                                       | `damageRect = "32 4"`, `damageFillColor`, `damageFrameColor` (`script:...playGui.gui:42-44`) |
| text        | ink x 376..421, rows 238..247                                                                                                                                                                                                                                              | Arial_14 metrics above                                                                       |
| bar colours | the frame and fill are pure `(255, 0, 0)` and `(0, 255, 0)` in the engine; the stretched capture mixes the 2-row fill with the frame rows, so only the area means are comparable: bar box mean `(133.7..156.3, 103.6..132.5, 3..8)` against the port's `(135.5, 119.5, 0)` | the 1.28 stretch blurs every 1 px edge                                                       |

At 1024x768 the stretched capture's fill centre pixel is `(0, 254, 0)` and its frame bottom row `(253, 2, 1)`, the port's
frame stretched the same way gives `(0, 255, 0)` and `(254, 3, 1)`.

Open points:

- **Glyph shapes.** The port draws the glyphs with the browser's `Arial` (or a metric-compatible face) at 11 px on the
  bitmap font's integer advances; the original blits the `.gft` sheet's hinted bitmaps, which are heavier. A loader for
  `.gft` sheets would remove the difference (not done; the text area mean is 7 % brighter in the port).
- **The `[shape + 0x720]` factor and the unscaled GUI at DPR above 1:** at a device pixel ratio above 1 the port keeps
  the plate at device pixels like the original at its resolution, so it is small on a high-DPI display.

## The port

`apps/game/src/scenes/match/hud/nameplate-rules.ts` holds the pure rules (this page's numbered list, with the constants and
their citations); `nameplate.ts` draws them; `nameplate.test.ts` pins them (placement of the pose-1 anchor at pixel
(512, 320) at 1024x768, the truncation, the 32 x 4 and 30 x 2 rectangles at (400, 250), the fill rule, fade, cone, range,
occlusion, the glyph layout and text origin). A plate is one texture on a unit quad whose corners the vertex stage sends
straight to clip space from whole device pixels (`rect = (pixel.x - pointX, pixel.y - pointY, width, height)`), with
nearest filtering, so it sits on the truncated anchor pixel and its 1 px lines stay hard; occlusion is a march over the
terrain's height field (`terrainBlocks`, `nameplate-rules.ts`), not a ray against the mesh. The `Bot n` debug label
remains only for `?debug&labels`.

Why not a camera-facing `Sprite`: with a sprite the GPU projects the plate's world position itself, and at 6 of 13 window
sizes tried (4:3 from 600x450 to 1600x1200) that landed the plate one pixel left and up of the CPU's truncated pixel,
because the pose-1 anchor sits 0.004 to 0.008 px above a pixel boundary (`work/t-109/v2/capture-dbg.ts`; the earlier
"0.18 px" was the same effect). Placing the quad in clip space removes the dependence: every size tried from 640x480
to 1600x1200 draws the frame at `anchor - (16, 0)` exactly.

Result at 800x600 in the T-028 pose-1 camera (`work/t-109/v2/p800.png`, `work/t-109/v2/compare-800.txt`): frame x
384..415, rows 250..253 and fill x 385..414, rows 251..252, identical to the original's; text ink x 377..421, rows
238..247 against 376..421, 238..247; text core mean `(235, 232, 219)` against `(223, 221, 207)` (BOX) or `(214, 212, 197)`
(LANCZOS); bar box mean within 2 to 8 % of the original for all three resamplings.

## Where the name comes from (T-114)

`%i` and `%this.nameBase` of `GameConnection::addPlayer` (`script:base/server/game.cs:648`):

- **`%i`** is the loop variable of `for (%i = 0; %i < $Game::MaxPlayersPerClient; %i++) if (!isObject(%this.players[%i]))`
  (`game.cs:657`, `$Game::MaxPlayersPerClient = 10`, `game.cs:1`): the first free slot, 0 for a client's first bot,
  so with `playersPerClient` 1 every bot is `(1)`. TorqueScript's `@` binds looser than `+` (the decompiler prints
  `%i + 1.0 @ ")"`), and a whole-valued sum prints without a decimal point.
- **`%this.nameBase`** is the client's name, set only by `GameConnection::setPlayerName`
  (`script:base/server/clientConnection.cs:199`, `%client.nameBase = %name` at `:225`; the other `nameBase` writers are
  the client-side mirror of `clientList.cs:69` and the `DroppedClients` copy at `game.cs:815`). It is called from
  `onMASEAvatarInfo` (`clientConnection.cs:89`) with field 2 of the account's avatar line. The avatar line is the MASE
  server's answer online and, offline, a line built from `%name`, the connect argument (`clientConnection.cs:50`, `:74`),
  which the client sends as `$Pref::Player::Name` (`script:base/main.cs:474`). The name is cleaned
  (`stripTrailingSpaces(strToPlayerName(%name))`, `strToPlayerName` an engine function not analysed), replaced by
  `Tanga(<guid>)` below 3 characters (`:211`), and made unique among the clients by the suffix `.1`, `.2`, ... (`:215` to
  `:222`, `isNameUnique` at `:228`).
- **The default** `$Pref::Player::Name = $Str::MsgPlayerName` (`script:base/client/defaults.cs:5`) and
  `MsgPlayerName=Player` (`lang/en-us.lng:247`, same in `pt-br.lng`; the T-028 capture's `prefs.cs:63` is
  `$Pref::Player::Name = "Player"`). So a first client with the default name has `nameBase` `Player` and its bot
  `Player (1)`, as `stop-6.png` shows, and a second client with the same default would be `Player.1`.

The port sets both in Rust: `ClientState.nameBase` in `start_match` (`packages/sim/src/setup.rs`, `DEFAULT_PLAYER_NAME`,
`unique_player_name`) and `BotState.name` in `add_player` (`packages/sim/src/respawn.rs`, `shape_name`). The snapshot
(layout v4, ADR 0011 refinement note T-114) carries it as `EntityView.name`, and `match-engine.ts` draws
`plateFields(entity).text` (`nameplate-rules.ts`); the renderer holds no name constant. Tests:
`packages/sim/src/tests/naming.rs` (two clients with two bots each, a freed slot, the snapshot),
`packages/snapshot` (layout and round trip), `nameplate.test.ts` (two bots, two names).

## Not covered

`pushDisplayText` and the damage and heal numbers (`displayProfile`, `displayOffset`, `displayDistance`, `displayDelay`);
real player names (a lobby supplies none yet; the port's clients all start as `Player`, see below); interiors in the line of sight (the port has no
interiors on `world_1`); the `[shape + 0x720]` factor beyond the fade-value `HYPOTHESIS`.

## GPU projection (T-341)

The plate's position is worked out on the GPU. Per frame the CPU writes, per plate, the eye's world position and the plate's own
opacity (0 when the bot is hidden, beyond the visible distance, behind the camera or behind terrain: the line of sight is the one
rule that needs the heightfield, so it stays on the CPU) into one `uniformArray` of `vec4`, plus the camera's view and projection
matrices, position, look direction and the view cone's threshold. The vertex stage computes the distance cut (`0 < d <= visible`),
the cone (`dot >= radians(fov) / 2 - 0.2`), the fade (`d < fade ? 1 : 1 - (d - fade) / (visible - fade)`), the projection of the eye raised
by `verticalOffset`, the depth-range test, the cut to a whole pixel of the 800x600 grid that starts at the Classic box's corner and the
quad corners (`point + offset * scale`, `offset` in authored pixels from the projected point). Bars and glyphs share that stage; text is
laid out into one geometry only when a plate is added, removed or renamed, and a health change rewrites that plate's cell of the bar atlas.
Single precision: `nameplate-rules.ts` `plateAnchorF32` mirrors the stage's arithmetic with `Math.fround`; over 3295 positions (five window
sizes, 60 cameras) it equals the f64 rule's grid cell in every case. The real GPU agrees: the Classic readback of the plate region is
0 differing pixels. A quad must keep the corners an old per-plate texture quad had, or the rasteriser's 1/256 pixel snapping moves the
bilinear weights of the bar's edge texels by 1 to 4 LSB (`docs/tasks/open/T-341-nameplates-gpu-projection.md`, Attempt 1).
