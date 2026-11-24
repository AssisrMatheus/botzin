//! The projectile seam: the rules call it, [`crate::flight::BallisticFlight`] (T-047) implements it
//! (`research/game-rules.md`, "Not recovered": charge curve and projectile flight are engine code).
//!
//! The turn rules own *when* a shot leaves (`WeaponImage::onFire`), *that the turn waits for the followed
//! projectile* and *what happens when it is removed* (`ProjectileData::onRemove`). The stepper owns *what
//! flies*: it spawns the projectiles of a shot, advances them one tick and reports which it removed.
//! A stepper holds no state of its own, so a rollback of [`MatchState`] is a rollback of everything.

use botzin_game_schema::common::SimMs;
#[cfg(test)]
use botzin_game_schema::state::ProjectileState;
use botzin_game_schema::state::{MatchState, MuzzleSample};

#[cfg(test)]
use crate::access::{alloc_entity_id, bot};
use crate::error::SimError;
use crate::tick::Ctx;

/// A shot that left the weapon image this tick: `WeaponImage::onFire` accepted it, took the ammo and wants
/// `projectiles` projectiles spawned, one every `shot_interval_ms`, the last one followed
/// (`script:base/server/weapon.cs:134 "%follow = %i == %nshots - 1.0 && !%this.disableEndTurn"`).
#[derive(Clone, Debug, PartialEq)]
pub struct Shot {
    /// The shooting bot's entity id.
    pub bot_id: u32,
    /// The shooting client.
    pub client_id: u8,
    /// The weapon key in `ContentPack.weapons`.
    pub weapon_id: String,
    /// How many projectiles to spawn (`min(ammo, numProjectiles)`, at least 1).
    pub projectiles: u8,
    /// The last projectile is the one the turn waits for (`!disableEndTurn`).
    pub follows: bool,
    /// Time between the projectiles of the volley.
    pub shot_interval_ms: u32,
    /// The charge when the trigger was released (`getImageLastPower`).
    pub last_power: f32,
    /// The muzzle sample retained from `onStartFire` (`script:base/server/weapon.cs:119 "%obj.muzzlePoint"`).
    pub muzzle_sample: Option<MuzzleSample>,
}

/// A projectile the stepper removed (exploded, expired or left the world).
#[derive(Clone, Debug, PartialEq)]
pub struct RemovedProjectile {
    /// Its entity id.
    pub id: u32,
    /// The turn was waiting for it.
    pub follow: bool,
    /// The weapon key, for `endTurnTime`.
    pub weapon_id: String,
    /// The shooter's client.
    pub owner_client: u8,
    /// The shooter's bot (`%obj.Player`).
    pub owner_bot: u32,
}

/// Spawns and advances projectiles. [`crate::flight::BallisticFlight`] is the ballistic model; `FixedFlight`
/// is the test double the turn-rule tests use.
pub trait ProjectileStep {
    /// Spawns the projectiles of `shot` into `state.projectiles`; the last has `follow` set. Use
    /// [`crate::access::alloc_entity_id`] for ids and `ctx` to emit events.
    ///
    /// # Errors
    ///
    /// A [`SimError`] when the state is inconsistent.
    fn fire(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        shot: &Shot,
        now: SimMs,
    ) -> Result<(), SimError>;

    /// Advances every projectile by one tick, applying damage through [`crate::damage::apply_damage`], and
    /// removes the ones that ended from `state.projectiles`, returning them.
    ///
    /// # Errors
    ///
    /// A [`SimError`] when the state is inconsistent.
    fn step(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        now: SimMs,
    ) -> Result<Vec<RemovedProjectile>, SimError>;
}

/// The T-045 test double: each shot spawns its projectiles at the shooter's position, and a projectile is removed
/// once `flight_ms` of simulation time has passed since it spawned. It deals no damage and moves nothing.
#[cfg(test)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FixedFlight {
    /// Simulation milliseconds from spawn to removal.
    pub flight_ms: u32,
}

#[cfg(test)]
impl ProjectileStep for FixedFlight {
    /// Spawns the volley at the shooter's position with no velocity.
    fn fire(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        shot: &Shot,
        now: SimMs,
    ) -> Result<(), SimError> {
        let position = bot(state, shot.bot_id).map_or([0.0; 3], |shooter| shooter.position);

        for index in 0..shot.projectiles {
            let id = alloc_entity_id(state);

            state.projectiles.push(ProjectileState {
                id,
                weapon_id: ctx.copy_text(&shot.weapon_id),
                owner_client: shot.client_id,
                owner_bot: shot.bot_id,
                position,
                velocity: [0.0; 3],
                spawned_at_ms: now,
                launch_position: None,
                pending_inheritance: false,
                guided_velocity: None,
                counter: 0,
                exploded_at_ms: None,
                follow: shot.follows && index + 1 == shot.projectiles,
            });
        }
        Ok(())
    }

    /// Removes every projectile whose flight time has run out.
    fn step(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        now: SimMs,
    ) -> Result<Vec<RemovedProjectile>, SimError> {
        let mut removed = ctx.take_removed();
        let mut index = 0;
        while index < state.projectiles.len() {
            let due = state.projectiles.get(index).is_some_and(|projectile| {
                now >= projectile.spawned_at_ms.saturating_add(self.flight_ms)
            });
            if due {
                let projectile = state.projectiles.remove(index);
                removed.push(RemovedProjectile {
                    id: projectile.id,
                    follow: projectile.follow,
                    weapon_id: projectile.weapon_id,
                    owner_client: projectile.owner_client,
                    owner_bot: projectile.owner_bot,
                });
            } else {
                index += 1;
            }
        }
        Ok(removed)
    }
}
