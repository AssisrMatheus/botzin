//! T-516 fixture writer: two rollback sessions over the T-066 simulated link at about 300 ms round trip with jitter,
//! on a flat collision slab so the bots walk. Peer 0 records, at every 60 fps frame, the remote bot's `prev` and
//! `curr` poses, the tick and the blend fraction it would draw. The game's correction smoothing test replays the file
//! (`apps/game/src/scenes/match/correction-smoothing.test.ts`). Regenerate with
//! `cargo test -p botzin-sim --lib correction_fixture -- --ignored`.

use std::fmt::Write as _;

use botzin_game_schema::common::Vec3;
use botzin_game_schema::state::MatchState;

use super::message::{decode_message, encode_message};
use super::tests::{TICK_MS, Wire, fixture, sample};
use super::{Env, NetSession, Stall, StepOutcome};
use crate::world::{CollisionFace, WorldHit, WorldQuery};

/// Where the fixture is written, from the crate's directory.
const OUT: &str = "../../apps/game/src/scenes/match/correction-smoothing.fixture.txt";
/// Ticks the recording covers.
const TICKS: u32 = 600;

/// An infinite horizontal collision slab at a height, so the movement code moves the bots.
struct Slab(f32);

impl WorldQuery for Slab {
    /// Visits two triangles covering the query box at the slab's height.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(CollisionFace<'_>),
    ) -> Option<()> {
        let ground = self.0;
        let (x0, y0, x1, y1) = (min[0] - 10.0, min[1] - 10.0, max[0] + 10.0, max[1] + 10.0);
        let corner = |x, y| [x, y, ground];

        for vertices in [
            [corner(x0, y0), corner(x0, y1), corner(x1, y1)],
            [corner(x0, y0), corner(x1, y1), corner(x1, y0)],
        ] {
            visit(CollisionFace {
                vertices: &vertices,
                normal: [0.0, 0.0, 1.0],
                d: -ground,
                is_static: false,
            });
        }
        Some(())
    }

    /// No ray hits.
    fn cast_hit(&self, _from: Vec3, _to: Vec3) -> Option<WorldHit> {
        None
    }

    /// Everywhere is inside.
    fn inside_mission_area(&self, _position: Vec3) -> bool {
        true
    }

    /// The slab's height everywhere.
    fn ground_height(&self, _x: f32, _y: f32) -> Option<f32> {
        Some(self.0)
    }
}

/// The remote bot's (client 1) poses on `state` as `x y z yaw pitch`.
fn pose_of(state: &MatchState) -> String {
    state
        .bots
        .iter()
        .find(|bot| bot.client_id == 1)
        .map_or_else(String::new, |bot| {
            format!(
                "{:?} {:?} {:?} {:?} {:?}",
                bot.position[0], bot.position[1], bot.position[2], bot.yaw, bot.pitch
            )
        })
}

#[test]
#[ignore = "writes the T-516 fixture; run by hand to regenerate it"]
/// Records the frames peer 0 draws of the remote bot over a 150 ms one-way link with 40 ms jitter and 1% loss.
fn correction_fixture() {
    let fixture = fixture();
    let ground = fixture
        .initial
        .bots
        .iter()
        .map(|bot| bot.position[2])
        .fold(f32::MAX, f32::min);
    let slab = Slab(ground);
    let base = fixture.env();
    let env = Env {
        content: base.content,
        world: &slab,
        projectiles: base.projectiles,
    };
    let mut wire = Wire::new(150, 40, 10);
    let mut peers = [
        NetSession::new(&fixture.initial, 0, TICK_MS).unwrap(),
        NetSession::new(&fixture.initial, 1, TICK_MS).unwrap(),
    ];
    let mut next_due = [0_u32; 2];
    let mut pending = [0_u32; 2];
    let mut frame = 0_u32;
    let mut out = String::from(
        "# T-516: peer 0's 60 fps frames of the remote bot, 150 ms one-way, 40 ms jitter, 1% loss (correction_fixture_tests.rs)\n# tick alpha | prev x y z yaw pitch | curr x y z yaw pitch\n",
    );

    for peer in &mut peers {
        peer.set_limit(Some(TICKS));
    }
    for now in 0..TICKS * TICK_MS {
        for index in 0..2 {
            while now >= next_due[index] {
                pending[index] += 1;
                next_due[index] += TICK_MS;
            }
            pending[index] = pending[index].min(10);
        }
        for (to, bytes) in wire.due(now) {
            let message = decode_message(&bytes).unwrap();

            peers[to].receive(&env, now, &message).unwrap();
        }
        for index in 0..2 {
            while pending[index] > 0 {
                let client = u8::try_from(index).unwrap();
                let input = sample(client, peers[index].state(), false);

                match peers[index].step(&env, now, input).unwrap() {
                    StepOutcome::Advanced => pending[index] -= 1,
                    StepOutcome::Stalled(Stall::Limit) => pending[index] = 0,
                    StepOutcome::Stalled(Stall::Window) => break,
                }
            }
            if let Some(message) = peers[index].outgoing(now) {
                wire.send(now, 1 - index, encode_message(&message).unwrap());
            }
        }
        // A 60 fps frame: the tick peer 0 is on and the fraction of the next tick that has passed.
        if now * 3 / 50 != frame {
            frame = now * 3 / 50;
            let since = (now + TICK_MS).saturating_sub(next_due[0]);
            let alpha = (f64::from(since) / f64::from(TICK_MS)).clamp(0.0, 1.0);
            let session = &peers[0];

            writeln!(
                out,
                "{} {alpha:?} {} {}",
                session.state().tick,
                pose_of(session.prev()),
                pose_of(session.state())
            )
            .unwrap();
        }
    }
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(OUT);

    std::fs::write(path, out).unwrap();
    assert!(peers[0].stats().rollbacks > 0, "no rollback happened");
}
