# Registered bots and their assets

> **Status:** Recovered from the shipped English v1.17 scripts and shapes (T-486).

## Registration and match models

`scanItems()` registers ten bots. The item ID, label and shape directory below come from
`script:base/main.cs:672-679,681-682`. The match model comes from the corresponding `PlayerData.shapeFile` in
`script:base/server/player.cs` at the line shown. All ten paths end in `/player.dts`. The lobby uses the item's
shape directory to load `player_view.dts` and `player_view.dsq`, then selects `root`
(`script:base/client/gamelobby.cs:114-124`).

| Item | Display name | Class        | Shape directory under `data/shapes/player/` | PlayerData line | Constructor aliases | DSQs in match GLB | Skin         |
| ---- | ------------ | ------------ | ------------------------------------------- | --------------: | ------------------: | ----------------: | ------------ |
| 17   | G1 BABYBOY   | Bot01Shape   | bot01                                       |             756 |                  27 |                33 | player.png   |
| 18   | G1 SMARTY-M  | Bot02Shape   | bot02                                       |             760 |                  27 |                35 | player.png   |
| 19   | G1 BABYFAT   | Bot04Shape   | bot04                                       |             764 |                  27 |                33 | player.png   |
| 20   | G1 SATURN    | Bot05Shape   | bot05                                       |             768 |                  27 |                33 | player.png   |
| 21   | G1 LEGSPHERE | Bot06Shape   | bot06                                       |             772 |                  27 |                33 | player.png   |
| 22   | G1 SMARTY-F  | Bot11Shape   | bot11                                       |             784 |                  27 |                33 | player.png   |
| 23   | G1 DISCOBOY  | Bot10Shape   | bot10                                       |             780 |                  27 |                33 | player.png   |
| 24   | G1 THINSMART | Bot12Shape   | bot12                                       |             788 |                  27 |                33 | player.png   |
| 42   | G2 BOT-G201  | BotG201Shape | botg2_01                                    |             843 |                  25 |                27 | player.png   |
| 43   | G2 BOT-G202  | BotG202Shape | botg2_02                                    |             856 |                  25 |                26 | bot_g202.png |

The source of each alias is `script:base/data/shapes/player/<directory>/player.cs`, fields `sequence0` through
`sequence26` for G1 and `sequence24` for G2. The last two columns come from converting each corresponding
`player.dts` with its local DSQs and embedded material. The converter retains additional compatible DSQs from disk.
The constructor defines the match action list. For example, G2 omits the launcher poses and assigns its own names to
the gesture DSQs. Each body GLB records the DSQ filename and the original trigger state and normalized position in
`animations[].extras.dts`. The named `run`, `back`, `strafeL` and `strafeR` clips carry triggers on every model.
[Action selection](bot-animation.md).

The port also offers **Bot07Shape** as a G1 match choice at the owner's request. The shipped
`PlayerData` inherits `DefaultShape` and selects `player/bot07/player.dts`
(`script:base/server/player.cs:775-778`). Its constructor provides 27 animation aliases, including all four weapon
stances (`shot{rifle,backpack,pistol,launcher}{root,look}`), movement (`run`, `back`, `strafeL`, `strafeR`, `fall`,
`land`, `jump`, `standjump`), eight gestures (`gr01`–`gr08`) and `impact`
(`script:base/data/shapes/player/bot07/player.cs:1-30`). The unreferenced disk file
`originals/game/base/data/shapes/player/bot07/player_headside.dsq` carries internal sequence name `root` (0.20 s,
4 keyframes, rotating only `Bip01 Head`), so `dts-to-gltf` emits `TSShapeConstructor` sequences first in declaration
order (marking them `extras.dts.declared: true`) before additional compatible DSQs from disk, and `shape-source.ts`
prefers constructor-declared clips (or `player_<name>.dsq` on older GLBs) over colliding undeclared DSQs. The original
shop has no Bot07 registration. Its port row uses item 44, the label G1 BOT-07,
a payload capacity of 10 and 100 in each attribute, following the G1 starter’s item fields.
Use `?match&roster=Bot07Shape` for both clients or `?match&roster=Bot07Shape,Bot12Shape` for a mixed match.

## Effects and audio

`DefaultShape` supplies `BotG1Explosion` (`script:base/server/player.cs:752`). `DefaultG2Shape` supplies
`BotG2Explosion` and the G2 footfall profile (`:829-841`). Each G2 child selects its own `debris.dts`,
footprint and offset (`:842-869`). The imported bot carries `explosion` and, when assigned, `debrisShape`.

Each bot bundle contains ten Ogg files. The explosion is `bot_explosion.ogg`. The footstep is `footfall.ogg` for
G1 and `footfall_g2.ogg` for G2 (`script:base/server/player.cs:111-160`). The other eight files correspond to
gestures 01 through 08. `Player::playGrAnimation` composes the audio profile name from the generation and gesture
number (`:1401-1413`). G1 uses `gr1.ogg` through `gr8.ogg`. G2 uses `gr1`, `grg202`, `grg203`, `gr4`,
`grg205`, `gr6`, `grg207`, `grg208`, each with the `.ogg` extension (`:215-294`). The committed paths of
these sources are under `originals/game/base/data/sound/player/`. [Unassigned audio slots](sounds.md).

## Pack contract

The content pack keys `bots` by its original class. `shapePath` is the registered directory, for example
`player/botg2_02/`. The asset index keys its matching bundle by the last directory component, for example
`bots/botg2_02`. Each manifest lists one path in `roles.player`, one in `roles.preview`, and one in
`roles.debris` for bots whose datablock supplies a debris shape. These files also appear in `roles.shapes`.
`roles.audio` lists that bot's sound files. All eleven playable bot bundles depend on `effects/common`.

With the KTX pack built, the body and preview roles resolve to `data/shapes/<shapePath>player.ktx2.glb`
and `data/shapes/<shapePath>player_view.ktx2.glb`. Read paths from each manifest for versioned assets.
Every preview GLB has a `root` clip with `extras.dts.origin` equal to `player_view.dsq`. Selecting that origin
distinguishes the lobby sequence from similarly named body clips included by the converter. The G202 preview
has its own 21-node skeleton and accepts three of the 26 adjacent DSQs, including its intended lobby cycle.
[Rebuilding content and bundles](../../tooling/index.md#asset-pack).
