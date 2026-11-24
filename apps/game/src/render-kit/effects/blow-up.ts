// `ShapeBase::blowUp` on the client (T-183): what the original draws when a bot or an item turns `Destroyed`, and where.
//
// The binary's `blowUp` is `bin:0x4cf040` (read with Ghidra; it equals stock `vendor/tge14/$HWNDPARENT/engine/game/
// shapeBase.cc:1414`). It takes the centre of the object box plus the position (`+0x134 + 0x128` halves, `bin:0x4cf040`),
// asks `pointInWater(centre)` (`bin:0x4cea00`), and makes the datablock's `underwaterExplosion` (`+0x60`) when the point
// is in water and the datablock has one, else its `explosion` (`+0x58`), with the axis (0, 0, 1) (`damageDir`'s
// constructor value, `shapeBase.cc:680`, written back at the end of `blowUp`, `bin:0x4cf1fc`..). Debris comes only from a
// datablock `debrisShape` (`+0x54`), and no MVP datablock has one (`Bot01Shape`, `BoobyTrap`).
//
// Presentation only (INV-STRUCTURE-005, INV-PLATFORM-007): the explosion is drawn at the destroyed object's position
// interpolated at the frame's alpha, and every emitter, debris and shape then advances by frame time (the director, the
// debris and the particle layers all take the frame's milliseconds).

import { gameFileUrl } from '../../engine/assets/game-files.ts';
/** The `Explosion` and `underwaterExplosion` fields of a datablock that blows up (`ShapeBaseData`, `shapeBase.cc`). */
export type BlowUp = {
  readonly cite: string;
  /** Converted part model selected by PlayerData.debrisShapeName. */
  readonly debrisUrl?: string;
  readonly explosion: string;
  readonly underwaterExplosion: null | string;
};

/** Bot datablocks (by the entity's `defId`): `DefaultShape` sets `Explosion = BotG1Explosion`, `Bot01Shape` inherits it. */
export const BOT_BLOW_UPS: Readonly<Record<string, BlowUp>> = {
  Bot01Shape: {
    cite: 'script:base/server/player.cs:752 (`DefaultShape`: `Explosion = BotG1Explosion`; `Bot01Shape : DefaultShape`, :755); no `underwaterExplosion` in :581-870',
    explosion: 'BotG1Explosion',
    underwaterExplosion: null
  }
};

/** Reads each selected PlayerData once at match creation (script:base/server/player.cs:752-869). */
export const botBlowUps = (content: unknown, keys: readonly string[]) => {
  const rows = (
    content as null | {
      bots?: Record<
        string,
        {
          debrisShape?: string;
          explosion?: string;
          generation?: number;
        }
      >;
    }
  )?.bots;
  const entries: Record<string, BlowUp> = {};
  for (const key of keys) {
    const row = rows?.[key];
    if (!row) continue;
    const path =
      /^~\/data\/shapes\/(player\/[a-zA-Z0-9_]+\/debris)\.dts$/u.exec(
        row.debrisShape ?? ''
      )?.[1];
    entries[key] = {
      cite: 'script:base/server/player.cs:752-869',
      explosion:
        row.explosion ??
        (row.generation === 2 ? 'BotG2Explosion' : 'BotG1Explosion'),
      ...(path ? { debrisUrl: gameFileUrl(`${path}.ktx2.glb`) } : {}),
      underwaterExplosion: null
    };
  }
  return entries;
};

/** Item datablocks (by the item key the sim reports). */
export const ITEM_BLOW_UPS: Readonly<Record<string, BlowUp>> = {
  BoobyTrap: {
    cite: 'script:base/server/item.cs:175,181 (`BoobyTrap`: `Explosion = BoobyTrapExplosion`); no `underwaterExplosion`',
    explosion: 'BoobyTrapExplosion',
    underwaterExplosion: null
  }
};

/** The explosion `blowUp` makes: the underwater one when the centre is in water and the datablock has one (`shapeBase.cc:1425`). */
export const blowUpExplosion = (entry: BlowUp, inWater: boolean) =>
  inWater && entry.underwaterExplosion !== null
    ? entry.underwaterExplosion
    : entry.explosion;
