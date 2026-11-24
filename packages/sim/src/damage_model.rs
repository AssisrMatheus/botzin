//! Reference calculations for explosion damage in Botzin (T-038).
//!
//! Every function is a pure calculation over plain data. The rules, their evidence and what is still a
//! `HYPOTHESIS` are in `docs/research/physics.md` ("Explosion and damage"); the script side is
//! `script:base/server/radiusDamage.cs` and `script:base/server/player.cs` (`Armor::Damage`), the engine side
//! `containerSearchCurrRadiusDist` (`bin:0x5fed60`), `calcExplosionCoverage` (`bin:0x4ed6c0`),
//! `ShapeBase::applyDamage` (`bin:0x4c2ec0`), `ShapeBase::setDamageLevel` (`bin:0x4c29e0`), `Player::updateDamageLevel`
//! (`bin:0x4a16e0`), `Player::reset` (`bin:0x4a2ec0`) and `Player::applyImpulse` (`bin:0x4a1f30`).
//!
//! The geometry follows the original's `f32` operation order, but x87 intermediates are not reproduced, so a
//! result can differ from the original in the last `f32` bit. Script numbers are `f64` in the original VM and reach
//! the engine as `"%g"` strings (six significant digits); [`script_number`] models that.

use std::fmt::Write as _;

/// A stack buffer for the bounded scientific representation of an f64.
struct NumberBuffer {
    /// ASCII text produced by the formatter.
    bytes: [u8; 32],
    /// Number of bytes written.
    len: usize,
}

impl std::fmt::Write for NumberBuffer {
    fn write_str(&mut self, text: &str) -> std::fmt::Result {
        let end = self.len.checked_add(text.len()).ok_or(std::fmt::Error)?;
        self.bytes
            .get_mut(self.len..end)
            .ok_or(std::fmt::Error)?
            .copy_from_slice(text.as_bytes());
        self.len = end;
        Ok(())
    }
}

/// A point or vector in world units.
pub type Vec3 = [f32; 3];

/// Narrows a script number to the `f32` an engine function reads from its string argument.
#[expect(
    clippy::cast_possible_truncation,
    reason = "a script number is an f64 in the VM and an f32 once an engine function parses its argument"
)]
const fn narrow(value: f64) -> f32 {
    value as f32
}

/// The value a script number has after one trip through a `"%g"` string (six significant digits), as when the
/// VM passes it as a call argument. Evidence: the amounts handed to `applyDamage` in both golden traces equal
/// `%g`-rounded values bit for bit and differ from the unrounded `f64` ones (`docs/research/physics.md`).
/// The `getWorldBoxCenter` handler (`bin:0x5fbaa0`, registered at `bin:0x713089`) calls
/// `bin:0x5fa3b0`, which formats its centre with `%g %g %g` at `bin:0x5fa418` (format `bin:0x724b60`).
#[must_use]
pub fn script_number(value: f64) -> f64 {
    if value == 0.0 || !value.is_finite() {
        return value;
    }

    let mut buffer = NumberBuffer {
        bytes: [0; 32],
        len: 0,
    };
    if write!(&mut buffer, "{value:.5e}").is_err() {
        return value;
    }
    buffer
        .bytes
        .get(..buffer.len)
        .and_then(|bytes| std::str::from_utf8(bytes).ok())
        .and_then(|text| text.parse().ok())
        .unwrap_or(value)
}

/// [`script_number`] for a value the engine produced as an `f32`.
pub(crate) fn script_f32(value: f32) -> f32 {
    narrow(script_number(f64::from(value)))
}

/// Euclidean length, summed in double precision (the x87 sum is wider than `f32`) and rounded to `f32` before
/// the square root, as `bin:0x5fed60` stores the squared length before calling the square root.
fn length(vector: Vec3) -> f32 {
    let [x, y, z] = vector.map(f64::from);

    narrow(x * x + y * y + z * z).sqrt()
}

/// `m_matF_x_box3F_C` (`bin:0x5a7350`; stock `math/mMath_C.cc:662`): the axis-aligned box of a box transformed by an
/// affine matrix `matrix` (row-major, translation in the fourth column). Each output axis starts at its translation
/// and, for the three matrix columns in order, adds the smaller of `m * min` and `m * max` to the new minimum and the
/// larger to the new maximum (`bin:0x5a73e5` to `0x5a7476`: `fcom`, then `min += small`, `max += large`, one `f32` store
/// per step; equal products take the second arm, which changes nothing).
fn matrix_times_box(matrix: &[[f32; 4]; 3], min: Vec3, max: Vec3) -> (Vec3, Vec3) {
    let mut new_min = [0.0_f32; 3];
    let mut new_max = [0.0_f32; 3];

    for ((row, low), high) in matrix.iter().zip(&mut new_min).zip(&mut new_max) {
        let [m0, m1, m2, translation] = *row;

        *low = translation;
        *high = translation;
        for (entry, (&lo, &hi)) in [m0, m1, m2].into_iter().zip(min.iter().zip(&max)) {
            let (from_min, from_max) = (entry * lo, entry * hi);
            let (small, large) = if from_max <= from_min {
                (from_max, from_min)
            } else {
                (from_min, from_max)
            };

            *low += small;
            *high += large;
        }
    }
    (new_min, new_max)
}

/// An object's world bounding box, `SceneObject::getWorldBox` (`min` at object `+0x140`, `max` at `+0x14c`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WorldBox {
    /// Minimum corner.
    pub min: Vec3,
    /// Maximum corner.
    pub max: Vec3,
}

impl WorldBox {
    /// The box of a `Player` at `position` with datablock `boundingBox` `bounding_box`, **with no yaw**: x and y
    /// centred, z from the position up (`mObjBox` from `boxSize`; stock `player.cc:982-987`, and the fit of all
    /// recorded damage, which fixes the centre height and the shortest side to `0.656` for `Bot01Shape`).
    /// A yawed player's box is `HYPOTHESIS` (the axis-aligned box of the rotated one).
    #[must_use]
    pub fn player(position: Vec3, bounding_box: Vec3) -> Self {
        let [px, py, pz] = position;
        let [bx, by, bz] = bounding_box;
        let (half_x, half_y) = (bx * 0.5, by * 0.5);

        Self {
            min: [px - half_x, py - half_y, pz],
            max: [px + half_x, py + half_y, pz + bz],
        }
    }

    /// The box of a `Player` at `position` turned to heading `yaw` (T-086 (c)): what Botzin writes to the world box
    /// (`+0x140` min, `+0x14c` max) when a player is placed.
    ///
    /// The writer chain, all in `botzin.patch.exe`: `Player::setTransform` (player vtable `0x7270ec` slot `+0x74` =
    /// `bin:0x727160` -> thunk `0x40c5e5` -> `bin:0x4a5d90`) reads the matrix's second column and translation and calls
    /// `Player::setPosition` (`bin:0x4a5ab0`), which builds a z rotation with `MatrixF::set(EulerF(0, 0, yaw))` and calls
    /// `SceneObject::setTransform` (`bin:0x601050`: copies the matrix to `mObjToWorld` `+0x9c` and `mWorldToObj` `+0xdc`).
    /// That calls `SceneObject::resetWorldBox` (thunk `bin:0x40d030` -> `bin:0x5face0`): it copies `mObjBox` (`+0x128`) to
    /// `+0x140`, multiplies both corners by `mObjScale` (`+0x11c`, one) and calls the function pointer `ds:0x9019f0`
    /// (`m_matF_x_box3F`, installed at `bin:0x5a7cfe` as `bin:0x5a7350`) on `mObjToWorld`. All of it is stock
    /// (`vendor/tge14/.../sim/sceneObject.cc:594`, `math/mMath_C.cc:662`); `matrix_times_box` is a line-by-line port of
    /// `bin:0x5a7350`. The consumers read the same fields (`containerSearchCurrRadiusDist` `bin:0x5fed60`, the search
    /// filter `bin:0x600cb0`, `getWorldBoxCenter` `bin:0x5fbaa0`). The matrix entries are `(F32) cos` and `(F32) sin`
    /// of the yaw taken in double precision, as the engine's `mCos`/`mSin` do. At yaw 0 the result is bit-identical to
    /// [`WorldBox::player`]. The box is centred in x and y, so the centre does not move.
    #[must_use]
    pub fn player_yawed(position: Vec3, bounding_box: Vec3, yaw: f32) -> Self {
        let angle = f64::from(yaw);
        let (sin, cos) = (
            narrow(crate::dmath::sin(angle)),
            narrow(crate::dmath::cos(angle)),
        );
        let [px, py, pz] = position;
        let [bx, by, bz] = bounding_box;
        let (half_x, half_y) = (bx * 0.5, by * 0.5);
        let matrix = [
            [cos, -sin, 0.0, px],
            [sin, cos, 0.0, py],
            [0.0, 0.0, 1.0, pz],
        ];
        let (min, max) = matrix_times_box(&matrix, [-half_x, -half_y, 0.0], [half_x, half_y, bz]);

        Self { min, max }
    }

    /// The box centre, `(min + max) * 0.5` per axis (`bin:0x5fed8d`).
    #[must_use]
    pub fn center(&self) -> Vec3 {
        let [min_x, min_y, min_z] = self.min;
        let [max_x, max_y, max_z] = self.max;

        [
            f32::midpoint(max_x, min_x),
            f32::midpoint(max_y, min_y),
            f32::midpoint(max_z, min_z),
        ]
    }

    /// The side lengths, `max - min` per axis.
    #[must_use]
    pub fn lengths(&self) -> Vec3 {
        let [min_x, min_y, min_z] = self.min;
        let [max_x, max_y, max_z] = self.max;

        [max_x - min_x, max_y - min_y, max_z - min_z]
    }

    /// `containerSearchCurrRadiusDist` (`bin:0x5fed60`): the distance from `reference` to the box centre minus the
    /// shortest side, never below zero.
    #[must_use]
    pub fn radius_dist(&self, reference: Vec3) -> f32 {
        let [cx, cy, cz] = self.center();
        let [rx, ry, rz] = reference;
        let [len_x, len_y, len_z] = self.lengths();
        let mut shortest = len_x;
        if len_y < shortest {
            shortest = len_y;
        }
        if len_z < shortest {
            shortest = len_z;
        }
        let dist = length([cx - rx, cy - ry, cz - rz]) - shortest;

        if dist < 0.0 { 0.0 } else { dist }
    }

    /// The radius filter of `Container::initRadiusSearch` (`bin:0x600cb0`): the squared distance from `reference`
    /// to the nearest point of the box is below `radius * radius`.
    #[must_use]
    pub fn within_search_radius(&self, reference: Vec3, radius: f32) -> bool {
        /// Squared gap between `point` and the interval `[low, high]`.
        fn gap(point: f32, low: f32, high: f32) -> f32 {
            if point < low {
                (point - low) * (point - low)
            } else if point > high {
                (point - high) * (point - high)
            } else {
                0.0
            }
        }
        let [px, py, pz] = reference;
        let [min_x, min_y, min_z] = self.min;
        let [max_x, max_y, max_z] = self.max;
        let sum = gap(px, min_x, max_x) + gap(py, min_y, max_y) + gap(pz, min_z, max_z);

        sum < radius * radius
    }
}

/// The objects `initContainerRadiusSearch` returns, in the order `containerSearchNext` yields them: those whose
/// box passes [`WorldBox::within_search_radius`], sorted by the distance from their box centre to `reference`
/// (`cmpSearchPointers`, `bin:0x5fd7d0`). Entries are indices into `boxes`.
#[must_use]
pub fn search_order(reference: Vec3, radius: f32, boxes: &[WorldBox]) -> Vec<usize> {
    let mut found = Vec::new();
    search_order_into(reference, radius, boxes, &mut found);
    found
}

/// Writes the same stable search order into reusable caller storage.
fn search_order_into(reference: Vec3, radius: f32, boxes: &[WorldBox], found: &mut Vec<usize>) {
    let centre_distance = |index: usize| {
        boxes.get(index).map_or(0.0, |candidate| {
            let [cx, cy, cz] = candidate.center();
            let [rx, ry, rz] = reference;
            length([cx - rx, cy - ry, cz - rz])
        })
    };
    found.clear();
    found.extend((0..boxes.len()).filter(|&index| {
        boxes
            .get(index)
            .is_some_and(|candidate| candidate.within_search_radius(reference, radius))
    }));
    found.sort_unstable_by(|a, b| {
        centre_distance(*a)
            .total_cmp(&centre_distance(*b))
            .then(a.cmp(b))
    });
}

/// `calcExplosionCoverage` (`bin:0x4ed6c0`): `1.0` when `target_center` is visible from `explosion`, else `0.0`.
///
/// `cast(from, to)` is the container ray cast with the script's mask (interiors, terrain, static shapes and
/// vehicles; the target's own collision disabled) and returns whether it hit anything. The test: a clear
/// straight cast is full coverage; if it hits, the explosion is tried one unit up (constant `1.0` at
/// `bin:0x71c5b0`, casts at `bin:0x4ed800`, `bin:0x4ed843` and `bin:0x4ed886`): a hit on the way up, or from there to the centre, is no coverage.
pub fn explosion_coverage<F>(explosion: Vec3, target_center: Vec3, mut cast: F) -> f32
where
    F: FnMut(Vec3, Vec3) -> bool,
{
    if !cast(explosion, target_center) {
        return 1.0;
    }
    let [ex, ey, ez] = explosion;
    let up = [ex, ey, ez + 1.0];
    if cast(explosion, up) || cast(up, target_center) {
        return 0.0;
    }

    1.0
}

/// The falloff factor of `radiusDamage`: `1` below one unit, else `1 - (dist - 1) / radius` (script numbers, `f64`;
/// `script:base/server/radiusDamage.cs:40`). Negative for `dist > radius + 1`, which [`armour_step`] then ignores.
#[must_use]
pub fn dist_scale(dist: f64, radius: f64) -> f64 {
    if dist < 1.0 {
        1.0
    } else {
        1.0 - (dist - 1.0) / radius
    }
}

/// The datablock values and position of one explosion, as the script sees them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Explosion {
    /// `%position`, the dispatched impact point (hit point plus `0.1` along the normal).
    pub position: Vec3,
    /// `damageRadius`.
    pub radius: f64,
    /// `radiusDamage`.
    pub damage: f64,
    /// `radiusImpulse`; zero skips the push.
    pub impulse: f64,
}

/// What `radiusDamage` does to one object.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit {
    /// Index into the boxes given to [`radius_damage`].
    pub index: usize,
    /// `%dist`, the unrounded result of `containerSearchCurrRadiusDist`.
    pub dist: f64,
    /// `%distScale`.
    pub dist_scale: f64,
    /// The damage argument of `Damage(...)`: `%damage * %coverage * %distScale` as a `"%g"` string.
    pub damage_argument: f64,
    /// The impulse vector given to `applyImpulse`, when `radiusImpulse` is nonzero.
    pub impulse: Option<Vec3>,
}

/// `radiusDamage` (`script:base/server/radiusDamage.cs`) over the search results: for each object in
/// [`search_order`] with nonzero coverage, the damage argument and the impulse. `coverage(index)` is
/// [`explosion_coverage`] for that object.
#[must_use]
pub fn radius_damage<F>(explosion: &Explosion, boxes: &[WorldBox], mut coverage: F) -> Vec<Hit>
where
    F: FnMut(usize) -> f32,
{
    let mut hits = Vec::new();
    let mut order = Vec::new();
    radius_damage_into(explosion, boxes, &mut coverage, &mut order, &mut hits);
    hits
}

/// Computes explosion hits into caller-owned buffers.
pub(crate) fn radius_damage_into<F>(
    explosion: &Explosion,
    boxes: &[WorldBox],
    mut coverage: F,
    order: &mut Vec<usize>,
    hits: &mut Vec<Hit>,
) where
    F: FnMut(usize) -> f32,
{
    let radius = narrow(explosion.radius);
    hits.clear();
    search_order_into(explosion.position, radius, boxes, order);

    for &index in order.iter() {
        let Some(found) = boxes.get(index) else {
            continue;
        };
        let covered = coverage(index);
        if covered == 0.0 {
            continue;
        }
        let dist = f64::from(found.radius_dist(explosion.position));
        let scale = dist_scale(dist, explosion.radius);
        let damage_argument = script_number(explosion.damage * f64::from(covered) * scale);
        let impulse = (explosion.impulse != 0.0).then(|| {
            impulse_vector(
                found.center(),
                explosion.position,
                script_number(explosion.impulse * scale),
            )
        });
        hits.push(Hit {
            index,
            dist,
            dist_scale: scale,
            damage_argument,
            impulse,
        });
    }
}

/// `VectorScale(VectorNormalize(VectorSub(center, position)), amount)` as the script computes it, each console
/// function returning a `"%g"` string. The centre is formatted before subtraction (`bin:0x5fa418`, `bin:0x724b60`;
/// `script:base/server/radiusDamage.cs:48`); golden-3 validates the resulting impulse.
#[must_use]
pub fn impulse_vector(center: Vec3, position: Vec3, amount: f64) -> Vec3 {
    let [cx, cy, cz] = center.map(script_f32);
    let [px, py, pz] = position;
    let difference = [cx - px, cy - py, cz - pz].map(script_f32);
    let size = length(difference);
    let scale = narrow(amount);

    difference.map(|part| script_f32(script_f32(part / size) * scale))
}

/// `Player::applyImpulse` (`bin:0x4a1f30`): the new velocity is the old one plus the impulse divided by the
/// mass (`+0x684`); `Player::setVelocity` (`bin:0x4a1ef0`) stores it. Nothing clamps it.
#[must_use]
pub fn velocity_after_impulse(velocity: Vec3, impulse: Vec3, mass: f32) -> Vec3 {
    let [vx, vy, vz] = velocity;
    let [ix, iy, iz] = impulse;

    [vx + ix / mass, vy + iy / mass, vz + iz / mass]
}

/// The modifiers `Armor::Damage` applies.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Armour {
    /// The source is a projectile with an owner that has a client: `Some(owner.client.STMod)` (and then the
    /// owner's `DoubleDamage` applies); `None` skips both.
    pub source_st_mod: Option<f64>,
    /// The owner holds a `DoubleDamage` item.
    pub double_damage: bool,
    /// The target client's `HTMod` (`HT / 100`).
    pub target_ht_mod: f64,
    /// What the target's shield drone takes off the hit (`script:base/server/player.cs:1256-1266`), from its content
    /// [`botzin_game_schema::content::DroneEffect::Shield`]; 0 when the target's client has none enabled.
    pub shield: f64,
    /// The target is a decoy.
    pub decoy: bool,
}

impl Armour {
    /// Bots with `ST = HT = 100` and no items: every modifier is the identity.
    pub const NEUTRAL: Self = Self {
        source_st_mod: Some(1.0),
        double_damage: false,
        target_ht_mod: 1.0,
        shield: 0.0,
        decoy: false,
    };
}

/// `Armor::Damage` (`script:base/server/player.cs:1236-1279`): the number given to `applyDamage`, or `None` when
/// the hit is ignored (the target is `Dead`, or `damage` is zero or less). The result is the `f32` `applyDamage`
/// parses from the `"%g"` string the script passes.
#[must_use]
pub fn armour_step(damage: f64, target_dead: bool, armour: Armour) -> Option<f32> {
    if target_dead || damage <= 0.0 {
        return None;
    }
    let mut amount = damage;
    if let Some(st_mod) = armour.source_st_mod {
        if armour.double_damage {
            amount *= 2.0;
        }
        amount *= st_mod;
    }
    amount /= armour.target_ht_mod;
    if armour.shield > 0.0 {
        amount = (amount - armour.shield).max(0.0);
    }
    if armour.decoy {
        amount = 100.0;
    }

    Some(narrow(script_number(amount)))
}

/// A shape's damage state (`ShapeBase::mDamageState`, object `+0x6f4`): the script's `getState()` is `"Dead"` for
/// every state but `Enabled` (stock `Player::getStateName`).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DamageState {
    /// Alive.
    Enabled,
    /// Dead; the `Armor::onDisabled` script ran.
    Disabled,
}

/// A shape's damage level and state.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Health {
    /// `ShapeBase::mDamage` (object `+0x6e0`), `0..=maxDamage`.
    pub level: f32,
    /// The damage state.
    pub state: DamageState,
}

impl Health {
    /// A fresh, undamaged shape.
    pub const FULL: Self = Self {
        level: 0.0,
        state: DamageState::Enabled,
    };

    /// Whether the script's `getState()` is `"Dead"`.
    #[must_use]
    pub fn is_dead(&self) -> bool {
        self.state != DamageState::Enabled
    }

    /// Hit points left: `maxDamage - level` (`HYPOTHESIS` for the name; the engine keeps only the level).
    #[must_use]
    pub fn hit_points(&self, max_damage: f32) -> f32 {
        max_damage - self.level
    }
}

/// The result of [`set_damage_level`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DamageOutcome {
    /// The shape after the call.
    pub health: Health,
    /// The change handed to the `onDamage` script (`"%f"` of `level - before`), `None` when the level did not
    /// change or the shape is invincible.
    pub on_damage: Option<f32>,
    /// The `onDisabled` script ran during this call.
    pub became_disabled: bool,
}

/// `ShapeBase::setDamageLevel` (`bin:0x4c29e0`, server side): nothing happens when the datablock is invincible
/// (`+0x308`); otherwise the level becomes `damage` clamped to `[0, max_damage]` (upper bound first, as the code
/// compares), and when it changed `onDamage` runs **before** `Player::updateDamageLevel` (`bin:0x4a16e0`), which
/// disables an enabled player whose level has reached `max_damage`. Stock TGE runs them in the other order.
#[must_use]
pub fn set_damage_level(
    health: Health,
    damage: f32,
    max_damage: f32,
    invincible: bool,
) -> DamageOutcome {
    if invincible {
        return DamageOutcome {
            health,
            on_damage: None,
            became_disabled: false,
        };
    }
    let capped = if max_damage < damage {
        max_damage
    } else {
        damage
    };
    let level = if capped <= 0.0 { 0.0 } else { capped };
    if level.total_cmp(&health.level).is_eq() {
        return DamageOutcome {
            health,
            on_damage: None,
            became_disabled: false,
        };
    }
    let disable = health.state == DamageState::Enabled && max_damage <= level;
    let state = if disable {
        DamageState::Disabled
    } else {
        health.state
    };

    DamageOutcome {
        health: Health { level, state },
        on_damage: Some(level - health.level),
        became_disabled: disable,
    }
}

/// `ShapeBase::applyDamage` (`bin:0x4c2ec0`): an amount above zero is added to the level through
/// [`set_damage_level`]; zero or less does nothing.
#[must_use]
pub fn apply_damage(
    health: Health,
    amount: f32,
    max_damage: f32,
    invincible: bool,
) -> DamageOutcome {
    if amount > 0.0 {
        set_damage_level(health, amount + health.level, max_damage, invincible)
    } else {
        DamageOutcome {
            health,
            on_damage: None,
            became_disabled: false,
        }
    }
}

/// `Player::reset` (`bin:0x4a2ec0`), the damage part: `setDamageLevel(0.0)` then `setDamageState(Enabled)`. The
/// function also writes `0.0` to `+0x69c` and `0` to the byte `+0x8e0` (purpose unknown); it does not touch the
/// velocity, the weapon image or the inventory (`docs/research/physics.md`).
#[must_use]
pub fn reset(health: Health, max_damage: f32, invincible: bool) -> Health {
    let cleared = set_damage_level(health, 0.0, max_damage, invincible).health;

    Health {
        level: cleared.level,
        state: DamageState::Enabled,
    }
}

#[cfg(test)]
/// Unit tests for the pure rules; the recorded-hit replay is in `tests/golden.rs`.
mod tests {
    use super::{
        Armour, DamageState, Explosion, Health, WorldBox, apply_damage, armour_step, dist_scale,
        explosion_coverage, matrix_times_box, narrow, radius_damage, reset, script_number,
        velocity_after_impulse,
    };

    /// A `Bot01Shape` box (`script:base/server/player.cs:757`).
    const BOT01: [f32; 3] = [0.935, 0.656, 1.532];

    /// `%g` keeps six significant digits.
    #[test]
    fn script_number_rounds_to_six_digits() {
        assert_eq!(script_number(32.527_858_734_130_86), 32.5279);
        assert_eq!(script_number(100.0), 100.0);
        assert_eq!(script_number(0.000_123_456_789), 0.000_123_457);
    }

    /// Full damage inside one unit, linear to zero at `radius + 1`.
    #[test]
    fn falloff_is_flat_then_linear() {
        assert_eq!(dist_scale(0.5, 20.0), 1.0);
        assert_eq!(dist_scale(1.0, 20.0), 1.0);
        assert!((dist_scale(11.0, 20.0) - 0.5).abs() < 1e-12);
        assert!((dist_scale(21.0, 20.0)).abs() < 1e-12);
        assert!(dist_scale(22.0, 20.0) < 0.0);
    }

    /// The radius distance is the centre distance minus the shortest side, clamped at zero.
    #[test]
    fn radius_dist_subtracts_the_shortest_side() {
        let found = WorldBox::player([0.0, 0.0, 0.0], BOT01);
        let centre = found.center();

        assert!((found.radius_dist([centre[0] + 3.0, centre[1], centre[2]]) - 2.344).abs() < 1e-5);
        assert_eq!(found.radius_dist(centre), 0.0);
    }

    /// T-086 (c): at yaw 0 the yawed box is bit-identical to the unyawed one, at a quarter turn the x and y extents swap,
    /// and at 45 degrees both grow to `(half_x + half_y) / sqrt(2)`; the centre never moves.
    #[test]
    fn a_yawed_box_is_the_axis_aligned_box_of_the_rotated_one() {
        let position = [-139.85, -271.33, 74.7];
        let plain = WorldBox::player(position, BOT01);

        assert_eq!(WorldBox::player_yawed(position, BOT01, 0.0), plain);
        let quarter = WorldBox::player_yawed(position, BOT01, std::f32::consts::FRAC_PI_2);
        let [lx, ly, lz] = quarter.lengths();

        assert!(
            (lx - BOT01[1]).abs() < 1e-4
                && (ly - BOT01[0]).abs() < 1e-4
                && (lz - BOT01[2]).abs() < 1e-4
        );
        let eighth = WorldBox::player_yawed(position, BOT01, std::f32::consts::FRAC_PI_4);
        let side = (BOT01[0] + BOT01[1]) * std::f32::consts::FRAC_1_SQRT_2;
        let [ex, ey, _] = eighth.lengths();

        assert!(
            (ex - side).abs() < 1e-4 && (ey - side).abs() < 1e-4,
            "{ex} {ey} {side}"
        );
        for found in [quarter, eighth] {
            let [cx, cy, _] = found.center();

            assert!((cx - position[0]).abs() < 1e-4 && (cy - position[1]).abs() < 1e-4);
        }
    }

    /// T-086 (c): [`matrix_times_box`] (`bin:0x5a7350`) on a turned box equals the terms the decompiled loop adds, in its
    /// order and rounding, for many yaws: the minimum is `((position - |cos| * half_x) - |sin| * half_y)` and the
    /// maximum the matching sums, the z extent is untouched.
    #[test]
    fn matrix_times_box_adds_the_smaller_and_larger_products_in_column_order() {
        let position = [-139.85_f32, -271.33, 74.7];
        let [half_x, half_y] = [BOT01[0] * 0.5, BOT01[1] * 0.5];

        for step in 0..2000_u16 {
            let yaw = f32::from(step) * 0.003_141_6 - 3.0;
            let angle = f64::from(yaw);
            let (sin, cos) = (
                narrow(crate::dmath::sin(angle)),
                narrow(crate::dmath::cos(angle)),
            );
            let found = WorldBox::player_yawed(position, BOT01, yaw);
            let min_x = (position[0] - cos.abs() * half_x) - sin.abs() * half_y;
            let max_x = (position[0] + cos.abs() * half_x) + sin.abs() * half_y;
            let min_y = (position[1] - sin.abs() * half_x) - cos.abs() * half_y;
            let max_y = (position[1] + sin.abs() * half_x) + cos.abs() * half_y;

            assert_eq!(found.min[0].to_bits(), min_x.to_bits(), "min x at {yaw}");
            assert_eq!(found.max[0].to_bits(), max_x.to_bits(), "max x at {yaw}");
            assert_eq!(found.min[1].to_bits(), min_y.to_bits(), "min y at {yaw}");
            assert_eq!(found.max[1].to_bits(), max_y.to_bits(), "max y at {yaw}");
            assert_eq!(found.min[2], position[2]);
            assert_eq!(found.max[2], position[2] + BOT01[2]);
        }
    }

    /// T-086 (c): a general affine matrix: the new corners are the extremes of the transformed box, one entry at a time
    /// (a scale of two along x and a flip of y swap which product is smaller).
    #[test]
    fn matrix_times_box_handles_a_flip_and_a_scale() {
        let matrix = [
            [2.0, 0.0, 0.0, 1.0],
            [0.0, -1.0, 0.0, 10.0],
            [0.0, 0.0, 1.0, 100.0],
        ];
        let (min, max) = matrix_times_box(&matrix, [-1.0, -2.0, 0.0], [3.0, 4.0, 5.0]);

        assert_eq!(min, [-1.0, 6.0, 100.0]);
        assert_eq!(max, [7.0, 12.0, 105.0]);
    }

    /// T-086 (c): the yaw changes what `radiusDamage` sees: at 45 degrees the shortest side is 1.125 instead of 0.656, so
    /// `%dist` (centre distance minus the shortest side) shrinks by 0.469 and the damage grows.
    #[test]
    fn yaw_changes_the_explosion_distance() {
        let blast = Explosion {
            position: [10.0, 0.0, 0.766],
            radius: 20.0,
            damage: 35.0,
            impulse: 1440.0,
        };
        let hit = |yaw: f32| {
            let boxes = [WorldBox::player_yawed([0.0, 0.0, 0.0], BOT01, yaw)];

            radius_damage(&blast, &boxes, |_| 1.0)
        };
        let straight = hit(0.0);
        let turned = hit(std::f32::consts::FRAC_PI_4);
        let (Some(a), Some(b)) = (straight.first(), turned.first()) else {
            panic!("the bot is inside the radius");
        };

        assert!((a.dist - (10.0 - 0.656_f64)).abs() < 1e-3, "{}", a.dist);
        assert!(
            (a.dist - b.dist - 0.469).abs() < 2e-3,
            "{} {}",
            a.dist,
            b.dist
        );
        assert!(b.damage_argument > a.damage_argument);
    }

    /// Armour: dead and non-positive hits are ignored; the modifiers apply in script order.
    #[test]
    fn armour_step_follows_the_script() {
        assert_eq!(armour_step(30.0, true, Armour::NEUTRAL), None);
        assert_eq!(armour_step(0.0, false, Armour::NEUTRAL), None);
        assert_eq!(armour_step(-1.0, false, Armour::NEUTRAL), None);
        assert_eq!(armour_step(30.0, false, Armour::NEUTRAL), Some(30.0));
        let boosted = Armour {
            double_damage: true,
            source_st_mod: Some(1.1),
            target_ht_mod: 2.0,
            shield: 2.0,
            ..Armour::NEUTRAL
        };
        assert_eq!(armour_step(10.0, false, boosted), Some(9.0));
        // `%damage -= 4.0` then `if (%damage < 0.0) %damage = 0` (`player.cs:1264-1266`): a shield larger than the hit
        // leaves 0, which `applyDamage` still receives.
        let shielded = Armour {
            shield: 4.0,
            ..Armour::NEUTRAL
        };
        assert_eq!(armour_step(3.0, false, shielded), Some(0.0));
        assert_eq!(armour_step(10.0, false, shielded), Some(6.0));
        let decoy = Armour {
            decoy: true,
            ..Armour::NEUTRAL
        };
        assert_eq!(armour_step(1.0, false, decoy), Some(100.0));
    }

    /// The level adds, clamps at the maximum and disables there; a reset revives.
    #[test]
    fn damage_adds_clamps_and_disables() {
        let hit = apply_damage(Health::FULL, 60.0, 100.0, false);
        assert_eq!(hit.health.level, 60.0);
        assert_eq!(hit.on_damage, Some(60.0));
        assert!(!hit.became_disabled);

        let kill = apply_damage(hit.health, 60.0, 100.0, false);
        assert_eq!(kill.health.level, 100.0);
        assert_eq!(kill.on_damage, Some(40.0));
        assert_eq!(kill.health.state, DamageState::Disabled);
        assert!(kill.health.is_dead());
        assert!(kill.became_disabled);

        let again = apply_damage(kill.health, 5.0, 100.0, false);
        assert_eq!(again.on_damage, None);
        assert!(!again.became_disabled);

        assert_eq!(reset(kill.health, 100.0, false), Health::FULL);
        assert_eq!(
            apply_damage(Health::FULL, 5.0, 100.0, true).health,
            Health::FULL
        );
        assert_eq!(
            apply_damage(Health::FULL, 0.0, 100.0, false).on_damage,
            None
        );
    }

    /// Coverage: a clear cast is `1`; blocked casts need a clear way up and over.
    #[test]
    fn coverage_tries_one_unit_up() {
        let from = [0.0, 0.0, 0.0];
        let to = [5.0, 0.0, 0.0];

        assert_eq!(explosion_coverage(from, to, |_, _| false), 1.0);
        assert_eq!(explosion_coverage(from, to, |_, _| true), 0.0);
        // Blocked straight on only: the casts are straight, up, then raised point to centre.
        let mut calls = 0;
        assert_eq!(
            explosion_coverage(from, to, |_, _| {
                calls += 1;
                calls == 1
            }),
            1.0
        );
        // Blocked straight on and on the way up.
        let mut calls = 0;
        assert_eq!(
            explosion_coverage(from, to, |_, _| {
                calls += 1;
                calls <= 2
            }),
            0.0
        );
        // Blocked straight on and from the raised point to the centre.
        let mut calls = 0;
        assert_eq!(
            explosion_coverage(from, to, |_, _| {
                calls += 1;
                calls != 2
            }),
            0.0
        );
    }

    /// The impulse changes velocity by `impulse / mass`.
    #[test]
    fn impulse_divides_by_mass() {
        assert_eq!(
            velocity_after_impulse([1.0, 0.0, -1.0], [80.0, -160.0, 0.0], 80.0),
            [2.0, -2.0, -1.0]
        );
    }
}
