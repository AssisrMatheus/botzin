// TypeScript form of the render snapshot, the same document `packages/game-schema` generates
// `schema/snapshot.schema.json` from (`RenderSnapshot`, schema v5). Numbers are f32 values held in doubles.

/** One client's line on the scoreboard. */
export type ClientScoreView = {
  /** Schema v5 tail, T-161: false once the client left the match (its list row goes). */
  readonly connected: boolean;
  readonly id: number;
  /** T-161: `isAdmin`, the `@` prefix of the player list's Name column. */
  readonly isAdmin: boolean;
  readonly kills: number;
  /** T-161: `nameBase`, the player list's Name column. */
  readonly name: string;
  /** T-161: `numPlayers`, the player list's Botz column (the client's bots that are not parked). */
  readonly numPlayers: number;
  /** T-161: `order`, the player list's sort key (place in `PlayingClients`, -1 for none). */
  readonly order: number;
  readonly score: number;
  readonly team: number;
};

/** A combat number or the original item pickup description. */
export type CombatFeedback =
  'boobyTrap' | 'damage' | 'doubleDamage' | 'heal' | 'healthPack';

/** How damage was dealt (`DamageKind` of the state schema, camelCase). */
export type DamageKind = 'direct' | 'environment' | 'impact' | 'radius';

/** Entity kinds the MVP draws. */
export type EntityKind = 'bot' | 'item' | 'projectile' | 'staticShape';

/** One entity's transforms at the previous and the latest tick. */
export type EntityView = {
  /** Schema v5: how far the action thread has blended in from the previous sequence, 0 to 1 (1: no transition). */
  readonly bodyBlend: number;
  /** Schema v5: the action thread's position in its sequence, 0 to 1. */
  readonly bodyPosition: number;
  /** Schema v5: the shape sequence index the bot's action thread plays (Bot01: `player.cs:2-26`), or null. */
  readonly bodySequence: null | number;
  /** Schema v5: the action thread's signed time scale. */
  readonly bodyTimeScale: number;
  readonly corrected: boolean;
  readonly curr: Pose;
  readonly defId: string;
  /** Enabled companion shapes, bit 0 repair and bit 1 shield. Older snapshots omit the mask. */
  readonly droneMask?: number;
  /** Schema v3: a bot's remaining health (`maxDamage - damage`); 0 for a projectile. */
  readonly health: number;
  readonly id: number;
  /** Schema v2: the state of the mounted weapon's image, or null. */
  readonly imageState: ImageStateName | null;
  readonly kind: EntityKind;
  readonly life: Life;
  /** Schema v3: the bot definition's `maxDamage`; 0 for a projectile. */
  readonly maxHealth: number;
  /** Schema v2: the mounted weapon's content key, or null. */
  readonly mountedWeapon: null | string;
  /** Schema v4: a bot's shape name, the text of its nameplate (`nameBase (slot + 1)`); empty for a projectile. */
  readonly name: string;
  readonly opacity: number;
  readonly prev: Pose;
  readonly team: null | number;
};

/** One effect or message, tagged with its tick. */
export type EventView = {
  readonly confirmed: boolean;
  readonly event: GameEvent;
  readonly id: number;
  readonly tick: number;
};

/** Effects and messages, tagged by `kind`. */
export type GameEvent =
  | {
      /**
       * `BoobyTrap::onPickup` destroyed the item (`item.cs:228`) and its `Explosion` played `BoobyTrapExplosionSound` (T-142).
       * `position` is where `ShapeBase::blowUp` makes it: the item's box centre moved to its position (T-183).
       */
      readonly itemId: number;
      readonly kind: 'boobyTrapExploded';
      readonly position: Vec3;
    }
  | {
      /**
       * The dead bot's `setDamageState("Destroyed")` ran (`player.cs:1361`): the client's `ShapeBase::blowUp` makes the
       * datablock's `Explosion` at `position`, the centre of the bot's object box (T-183).
       */
      readonly botId: number;
      readonly kind: 'destroyed';
      readonly position: Vec3;
    }
  | {
      /** `Player::playGrAnimation` ran for a living bot (`player.cs:1401`): `PlayerGR<number>` plays on it (T-179). */
      readonly botId: number;
      readonly kind: 'gestureStarted';
      /** The gesture, 1 to 10. */
      readonly number: number;
    }
  | {
      /** `Weapon::onUse` mounted a weapon that was not mounted (`weapon.cs:51-53`). */
      readonly botId: number;
      readonly kind: 'weaponEquipped';
      readonly weaponId: string;
    }
  | {
      /** A teleport emitter spawned at a world position (fxdata.cs:2469). */
      readonly kind: 'teleportEffect';
      readonly position: Vec3;
    }
  | {
      readonly amount: number;
      readonly botId: number;
      /** How it was dealt (`lastDmg[type]`'s sub-type: `radius` for an explosion; T-180). */
      readonly damageKind: DamageKind;
      readonly damageType: string;
      readonly kind: 'damaged';
    }
  | {
      readonly amount: number;
      readonly botId: number;
      readonly feedback: CombatFeedback;
      readonly kind: 'combatFeedback';
      readonly position: Vec3;
    }
  | {
      readonly botId: number;
      readonly killerClient: null | number;
      readonly kind: 'killed';
      /** The client that owned the bot (T-180), null when unknown. */
      readonly victimClient: null | number;
    }
  | {
      readonly botId: number;
      readonly kind: 'shotFired';
      readonly weaponId: string;
    }
  | {
      readonly botId: number;
      readonly kind: 'spawned';
      readonly position: Vec3;
    }
  | {
      readonly clientId: number;
      readonly kind: 'turnStarted';
      readonly turnNum: number;
      readonly turnTimeMs: number;
    }
  | { readonly kind: 'clockWarning' }
  | {
      readonly kind: 'explosion';
      /** The hit surface's normal, the explosion's axis (`Projectile::explode`'s `n`). */
      readonly normal: Vec3;
      readonly position: Vec3;
      readonly weaponId: string;
    }
  | { readonly kind: 'gameOver'; readonly winnerTeam: number }
  | { readonly kind: 'windChanged'; readonly speed: number };

/** Heads-up display values. */
export type HudView = {
  readonly ammo: null | number;
  readonly clients: readonly ClientScoreView[];
  readonly clockRemainingMs: null | number;
  readonly maxTrajectory: number;
  readonly phase: TurnPhase;
  readonly power: number;
  readonly roundLimit: number;
  readonly roundNum: number;
  readonly scoreLimit: number;
  readonly teamScores: readonly [number, number];
  /** The active bot's weapon tray in slot order (`Player::getInvString`, `script:base/server/player.cs:1460-1495`). */
  readonly tray: readonly TrayView[];
  readonly turnClient: null | number;
  readonly turnNum: number;
  readonly windDirection: Vec3;
  readonly windSpeed: number;
  readonly winnerTeam: null | number;
};

/** States of a weapon image's state machine. */
export type ImageStateName =
  | 'activate'
  | 'dryFire'
  | 'fire'
  | 'moving'
  | 'noAmmo'
  | 'power'
  | 'preactivate'
  | 'ready'
  | 'reload'
  | 'startFire';

/** Damage state of a bot. */
export type Life = 'alive' | 'dead' | 'destroyed' | 'parked';

/** Position and orientation. */
export type Pose = {
  readonly pitch: number;
  readonly position: Vec3;
  readonly yaw: number;
};

/** One frame's snapshot. */
export type RenderSnapshot = {
  readonly alpha: number;
  readonly camera: { readonly follow: null | number };
  readonly cancelledEvents: readonly number[];
  readonly confirmedTick: number;
  readonly entities: readonly EntityView[];
  readonly events: readonly EventView[];
  readonly hud: HudView;
  readonly schemaVersion: number;
  readonly simMs: number;
  readonly tick: number;
};

/** One tray of the weapon tray (`mounted item ammo`, `script:base/server/player.cs:1491`). */
export type TrayView = {
  /** The ammo of the weapon's ammo item (`player.cs:1471-1478`). */
  readonly ammo: number;
  /** The weapon's content key. */
  readonly item: string;
  /** The mounted (or pending) weapon (`player.cs:1480-1485`). */
  readonly mounted: boolean;
};

/** Turn phases. */
export type TurnPhase =
  | 'active'
  | 'ending'
  | 'flying'
  | 'over'
  | 'pending'
  | 'releasing'
  | 'starting';

/** A point or vector in Torque world units. */
export type Vec3 = readonly [number, number, number];
