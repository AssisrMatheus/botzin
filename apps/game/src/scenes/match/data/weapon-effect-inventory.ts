// spec: docs/specs/game/engine/effects.md#kits-and-triggers
import { DEBRIS, EMITTERS, EXPLOSIONS, PARTICLES } from './datablocks.ts';
import {
  WEAPON_DEBRIS,
  WEAPON_EMITTERS,
  WEAPON_EXPLOSIONS,
  WEAPON_PARTICLES
} from './weapon-effect-blocks.ts';
import { namedBlock, WEAPON_PROJECTILES } from './weapon-presentation.ts';

export const MATCH_EXPLOSIONS = { ...EXPLOSIONS, ...WEAPON_EXPLOSIONS };
export const MATCH_EMITTERS = { ...EMITTERS, ...WEAPON_EMITTERS };
export const MATCH_PARTICLES = { ...PARTICLES, ...WEAPON_PARTICLES };
const debris = { ...DEBRIS, ...WEAPON_DEBRIS };

/** The particle and shape dependencies of the weapons available in this match, including sub-explosions and debris trails. */
export const weaponEffectInventory = (ids: readonly string[]) => {
  const emitters = new Set<string>(Object.keys(EMITTERS));
  const trails = new Set<string>();
  const explosions = new Set<string>();
  const bodies = new Set<string>();
  const shapes = new Set<string>();
  /** Visits each explosion definition once, including the explosion at a debris' final bounce. */
  const visit = (name: string) => {
    const block = namedBlock(MATCH_EXPLOSIONS, name)?.data;
    if (!block || explosions.has(name)) return;
    explosions.add(name);
    if (block.explosionShape) shapes.add(block.explosionShape);
    if (block.particleEmitter) emitters.add(block.particleEmitter);
    for (const emitter of block.emitters) emitters.add(emitter);
    for (const sub of block.subExplosions) visit(sub);
    if (!block.debris || bodies.has(block.debris)) return;
    bodies.add(block.debris);
    const body = namedBlock(debris, block.debris)?.data;
    if (!body) return;
    for (const emitter of body.emitters) emitters.add(emitter);
    visit(body.explosion);
  };
  // TeleportEffectData.Explosion, independently placed by spawnTeleportEffect (fxdata.cs:2464-2487).
  visit('RespawnTeleportExplosion');
  for (const id of ids) {
    // Both sub-flak onExplode scripts name their child datablock in new Projectile (subflakcannon.cs:277, lightsubflakcannon.cs:277).
    for (const projectile of [
      namedBlock(WEAPON_PROJECTILES, id),
      namedBlock(WEAPON_PROJECTILES, id + 'SubProjectile')
    ]) {
      if (!projectile) continue;
      for (const trail of [projectile.dry, projectile.wet]) {
        if (trail) {
          trails.add(trail);
          emitters.add(trail);
        }
      }
      visit(projectile.explosion);
      visit(projectile.underwaterExplosion);
    }
  }
  return { bodies, emitters, shapes, trails };
};
