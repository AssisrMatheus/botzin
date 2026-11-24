// How many projectiles and field items the original can have in flight at once, read from the match's content, which holds
// the datablock values (INV-STRUCTURE-005: the driver's view pools take their size from here, no constant of the port).

import { gameFileUrl } from '../../../engine/assets/game-files.ts';

/** The peak of each kind of entity the driver's view pools are sized for. */
export type InFlightPeaks = {
  readonly items: number;
  readonly projectiles: number;
};

/** A property of an object of unknown shape, or `undefined`. */
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? Reflect.get(value, key)
    : undefined;

/**
 * The peaks of a match's content. Items: `fieldItems.maxItems`, the original's `$Game::MaxItems`
 * (`script:base/server/game.cs:6 "$Game::MaxItems = 4"`), which `respawnItems` never exceeds
 * (`game.cs:1540 "if ($Game::NumItems >= $Game::MaxItems)"`). Projectiles: the largest `numProjectiles` of the weapons'
 * images, the shots of one volley (`script:base/server/weapon.cs:111 "%nshots = %numAmmo > %this.numProjectiles ? ..."`);
 * the game is turn-based, one bot fires at a time. `HYPOTHESIS`: every shot of a volley is in flight together, and
 * a sub-projectile of a flak weapon (`subflakcannon.cs:257`) is not counted. A value the content lacks counts as 0,
 * and a pool that grows past its size logs it.
 */
// spec: docs/specs/game/scenes/match.md#the-driver
export const inFlightPeaks = (content: unknown): InFlightPeaks => {
  const maxItems = field(field(content, 'fieldItems'), 'maxItems');
  const weapons = field(content, 'weapons');
  let projectiles = 0;

  if (typeof weapons === 'object' && weapons !== null) {
    for (const weapon of Object.values(weapons)) {
      const shots = field(field(weapon, 'image'), 'numProjectiles');

      if (typeof shots === 'number' && shots > projectiles) {
        projectiles = shots;
      }
    }
  }

  return {
    items: typeof maxItems === 'number' ? maxItems : 0,
    projectiles
  };
};

/** Projectile keys for which GameConnection::controlObject gives the firing client the Move (game.cs:1051). */
export const controlledProjectileKeys = (
  content: unknown
): ReadonlySet<string> => {
  const weapons = field(content, 'weapons');
  const keys = new Set<string>();
  if (typeof weapons === 'object' && weapons !== null) {
    for (const [key, weapon] of Object.entries(weapons)) {
      if (field(field(weapon, 'projectile'), 'isControllable') === true)
        keys.add(key);
    }
  }
  return keys;
};

/** Shapes placed by equipment. The image script names the deployed StaticShapeData's original shapeFile. */
export const deployedShapeUrls = (
  content: unknown
): ReadonlyMap<string, string> => {
  const urls = new Map<string, string>();
  const weapons = field(content, 'weapons');
  if (typeof weapons === 'object' && weapons !== null) {
    for (const [id, weapon] of Object.entries(weapons)) {
      const shape = field(weapon, 'deployedShape');
      const match =
        typeof shape === 'string'
          ? /^~\/data\/shapes\/(weapons\/\w+\/\w+)\.dts$/iu.exec(shape)
          : undefined;
      if (match?.[1] !== undefined)
        urls.set(id, gameFileUrl(`${match[1]}.ktx2.glb`));
    }
  }
  return urls;
};
