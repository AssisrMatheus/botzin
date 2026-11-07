//! Projectile rays against enabled player boxes (`bin:0x4a6360`).

use botzin_game_schema::common::Vec3;
use botzin_game_schema::state::BotState;

use crate::world::WorldHit;

/// Intersects the segment with a player's local box and returns the world-space ray hit.
/// The original normal is the normalized reverse ray, transformed back to world space
/// (`bin:0x4a64fb..0x4a658f`); the container chooses the closest hit (`bin:0x5fbff0`).
pub(crate) fn cast(bot: &BotState, size: Vec3, from: Vec3, to: Vec3) -> Option<WorldHit> {
    let (sin, cos) = crate::dmath::sin_cosf(bot.yaw);
    let local = |p: Vec3| {
        let x = p[0] - bot.position[0];
        let y = p[1] - bot.position[1];
        [
            cos * x + sin * y,
            -sin * x + cos * y,
            p[2] - bot.position[2],
        ]
    };
    let start = local(from);
    let end = local(to);
    let min = [-size[0] * 0.5, -size[1] * 0.5, 0.0];
    let max = [size[0] * 0.5, size[1] * 0.5, size[2]];
    let mut enter = 0.0_f32;
    let mut leave = 1.0_f32;
    for (((&a, &b), &lo), &hi) in start.iter().zip(&end).zip(&min).zip(&max) {
        let d = b - a;
        if d == 0.0 {
            if a < lo || a > hi {
                return None;
            }
        } else {
            let t1 = (lo - a) / d;
            let t2 = (hi - a) / d;
            enter = enter.max(t1.min(t2));
            leave = leave.min(t1.max(t2));
            if enter > leave {
                return None;
            }
        }
    }
    let reverse = [from[0] - to[0], from[1] - to[1], from[2] - to[2]];
    let length =
        (reverse[0] * reverse[0] + reverse[1] * reverse[1] + reverse[2] * reverse[2]).sqrt();
    let normal = if f64::from(length) > f64::from_bits(0x3f1a_36e2_eb1c_432d) {
        let inverse = 1.0 / length;
        reverse.map(|v| v * inverse)
    } else {
        reverse
    };
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the engine stores the interpolation result as f32"
    )]
    let mix = |a: f32, b: f32| {
        (f64::from(a) * f64::from(1.0 - enter) + f64::from(b) * f64::from(enter)) as f32
    };
    Some(WorldHit {
        t: enter,
        point: [
            mix(from[0], to[0]),
            mix(from[1], to[1]),
            mix(from[2], to[2]),
        ],
        normal,
    })
}
