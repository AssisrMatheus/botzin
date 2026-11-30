//! Weapon roles, derived from the datablock's values and never from a name (owner, 2026-11-30; spec "Choosing a
//! weapon and where to shoot"): what a tray weapon is for, how it lands and whether the CPU can predict it. A new
//! weapon with the same fields is classified with no code change.

use botzin_game_schema::content::{Engineering, WeaponDef};

/// What a weapon is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    /// It damages: a projectile with direct or radius damage and no engineering callback.
    Damage,
    /// It moves the shooter to where it lands (`Engineering::Teleport`).
    Teleport,
    /// It places a wall where it lands (`Engineering::Wall`, a deployed shape).
    Wall,
    /// It leaves a decoy (`Engineering::Decoy`).
    Decoy,
    /// Nothing the CPU uses (no damage, no engineering callback).
    Inert,
}

/// How a damaging weapon hurts.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Harm {
    /// Damage to a bot hit directly.
    pub direct: f32,
    /// Radius damage at the centre of the blast.
    pub splash: f32,
    /// The blast's radius, units.
    pub radius: f32,
    /// The blast's impulse at its centre.
    pub impulse: f32,
}

/// A weapon's role and the values the CPU reads from its datablock.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WeaponRole {
    /// What it is for.
    pub role: Role,
    /// How it hurts (zero for engineering weapons, whose projectiles explode with an empty callback,
    /// `crate::engineering::impact`).
    pub harm: Harm,
    /// Not ballistic: guided or direct fire. [`crate::trajectory::predict_shot`] cannot trace it, so the CPU never
    /// aims it (spec "When the game gains a feature", 3).
    pub guided: bool,
    /// The trigger charges the shot (`powerRate > 0`); an uncharged weapon always fires at full power.
    pub charged: bool,
    /// The collision faces of the shape it deploys (0: it deploys nothing).
    pub deployed_faces: usize,
    /// Firing it does not end the turn (`disableEndTurn`).
    pub keeps_turn: bool,
}

impl WeaponRole {
    /// Whether the CPU can aim it with a reach table: a ballistic projectile it can trace.
    #[must_use]
    pub const fn traceable(&self) -> bool {
        !self.guided && matches!(self.role, Role::Damage | Role::Teleport | Role::Wall)
    }

    /// The most damage one shot deals to a bot it hits directly (direct plus the full splash).
    #[must_use]
    pub fn max_damage(&self) -> f32 {
        self.harm.direct + self.harm.splash
    }
}

/// The role of `weapon`, from its datablock values.
// spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
#[must_use]
pub fn classify(weapon: &WeaponDef) -> WeaponRole {
    let projectile = &weapon.projectile;
    let role = match weapon.engineering {
        Some(Engineering::Teleport) => Role::Teleport,
        Some(Engineering::Wall) => Role::Wall,
        Some(Engineering::Decoy) => Role::Decoy,
        None if projectile.direct_damage > 0.0 || projectile.radius_damage > 0.0 => Role::Damage,
        None => Role::Inert,
    };
    let harm = if role == Role::Damage {
        Harm {
            direct: projectile.direct_damage,
            splash: projectile.radius_damage,
            radius: projectile.damage_radius,
            impulse: projectile.radius_impulse,
        }
    } else {
        Harm::default()
    };

    WeaponRole {
        role,
        harm,
        guided: role != Role::Decoy && !projectile.is_ballistic,
        charged: weapon.image.power_rate > 0.0,
        deployed_faces: weapon.deployed_faces.len(),
        keeps_turn: weapon.disable_end_turn,
    }
}
