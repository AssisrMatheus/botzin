# Terrain damage: the original has none (T-143)

> **Answer: no.** An explosion in Botzin does not deform or otherwise change world_1's terrain, its `TSStatic`s, or any
> other static. The port needs no terrain or static damage. The only ground marks the original can draw are the
> decals below, and none belongs to SingleCannon.

Evidence paths: `script:` is `work/scripts/decompiled/base/`; `bin:` is `work/unpacked/botzin.patch.exe`; `tge:` is
`vendor/tge14/$HWNDPARENT/engine/` (stock 1.4, read only, no code copied).

## What an explosion does, from the scripts

- `SingleCannonProjectile` (`script:server/weapons/singlecannon.cs:84-114`) sets `directDamage`, `radiusDamage = 35`,
  `damageRadius = 20`, `radiusImpulse`, `Explosion`, `underwaterExplosion`, `Splash`. It sets no `decals` field.
  `SingleCannonExplosion` (`:15-60`) is shockwave shape, emitters, sub-explosions, debris, camera shake, impulse and
  light only.
- `radiusDamage()` (`script:server/radiusDamage.cs`) searches `initContainerRadiusSearch(..., $TypeMasks::ShapeBaseObjectType)`.
  A `TSStatic`, `InteriorInstance` or `TerrainBlock` is not a `ShapeBase`, so none is a target. Terrain and interiors appear
  only in the occlusion mask of `calcExplosionCoverage` (`:27`), a read. It then calls `%targetObject.Damage(...)` and
  `applyImpulse`.
- `ShapeBase::Damage` forwards to the datablock, and `ShapeBaseData::Damage` is an empty body
  (`script:server/shapeBase.cs:1-22, 49-50`). world_1 has two `StaticShape`s and 34 `TSStatic`s
  (`script:data/missions/world_1.mis`, `new` census); a hit does nothing to them. `Armor::Damage`
  (`script:server/player.cs:1235`) is the only real damage handler.
- Searches over every decompiled script (`grep -rniE "crater|setHeight|deform|terrain|decal|scorch"`): the only terrain
  uses are `$TypeMasks::TerrainObjectType` in raycast and container masks (`game.cs:620`, `radiusDamage.cs:27`,
  `weapons/decoyproducer.cs:210`), the `getTerrainLevel` spawn-point helper (`game.cs:606-640`, a ray cast), and the
  client's `$pref::sceneLighting::terrainGenerateLevel` metrics callback. No script calls `setHeightfieldScript`,
  `getTerrainHeight`, `makeTestTerrain`, or any `TerrainBlock` or `TSStatic` method that writes.
- The only `DecalData` datablocks are three footprints (`script:server/player.cs:541-551`) used by `PlayerData.DecalData`
  (`:631, 847, 862`). They are a visual mark under a walking bot, not an explosion effect.

## What the binary has

- `strings` over `bin:` finds `TerrainBlock`, `TerrainFile`, `TerrainConvex`, `DecalManager`, `DecalData` and the
  `getTerrainHeight`, `setHeightfieldScript`, `getHeightfieldScript` and `makeTestTerrain` console names
  (`..\engine\terrain\terrData.cc`, `..\engine\sim\decalManager.cc`). Those four console functions are stock
  (`tge:terrain/terrData.cc:1147, 1222, 1244`): the first sets nothing at run time, the next reads a height, and the last two edit
  a file's script string. None is called by a script (above).
- The editor classes that write heights in stock (`TerrainEditor`, `Terraformer`, `TerrainAction`, `tge:editor/terrainEditor.cc:605`
  `setHeight`) are absent: 0 matches for `TerrainEditor|Terraformer|TerrainAction` in `bin:` (consistent with
  `engine-version.md`, editor classes absent). So no run-time height write exists in the shipped game.
- Stock `Projectile::explode` writes no terrain: its client branch makes the `Explosion` and, when `decalCount > 0`, one
  `DecalManager::addDecal` from the datablock's `decals[]` (`tge:game/projectile.cc:697-709`). The binary carries the
  `ProjectileData::preload ... (decals)` string, so the decal path exists, but SingleCannon sets no decal (above), so nothing
  is drawn. A decal never alters the height field or collision. `HYPOTHESIS`: Botzin's `Projectile::explode` body equals stock
  here (`singlecannon-effects.md` read it as stock in layout and rule).

## Verdict and consequences

The terrain's height field and the statics are constant for a match. The sim's terrain and static collision data stay
read-only (as already built); no crater, no static removal, no GOLDEN change. `HYPOTHESIS` limit: other weapons are out
of MVP scope; I read only that no script of any weapon (`grep` over `script:server/weapons/`) mentions terrain edits.
