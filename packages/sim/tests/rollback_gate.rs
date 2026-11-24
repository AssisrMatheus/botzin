//! Native reference measurement for T-030's `MatchState` rollback gate.
#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::time::Instant;

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::MatchSettings;
use botzin_sim::flight::BallisticFlight;
use botzin_sim::rollback::{SnapshotRing, sync_test};
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::world::FlatWorld;

/// Measures the current simulation and checks the single-peer rollback oracle.
#[test]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "The test asserts parity and prints the reference measurements"
)]
fn rollback_gate_native_reference() -> Result<(), Box<dyn std::error::Error>> {
    let content: ContentPack =
        serde_json::from_str(include_str!("../../game-schema/fixtures/content.mvp.json"))?;
    let area = content
        .maps
        .get("world_1")
        .ok_or("missing map")?
        .mission_area;
    let world = FlatWorld::new(area, 60.0);
    let clients: Vec<ClientSetup> = (0_u8..2)
        .map(|id| ClientSetup {
            id,
            team: id + 1,
            is_admin: id == 0,
            base_attributes: Attributes {
                st: 0,
                dx: 0,
                iq: 0,
                ht: 0,
            },
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
        })
        .collect();
    let config = MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed: [31, 32],
    };
    let (initial, _) = start_match(&content, &world, &config, &clients)?;
    // A fixed scripted input stream, not a recording of a human match.
    let inputs: Vec<TickInputs> = (1_u32..=10_000)
        .map(|tick| TickInputs {
            tick,
            inputs: (0_u8..2)
                .map(|client_id| ClientInput {
                    client_id,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: tick % 500 >= 150 && tick % 500 < 162,
                    jump: false,
                    // Nothing is mounted at spawn: both clients press tray key 1 now and then; the turn client's counts.
                    first_person: false,
                    free_look: false,
                    equip_slot: (tick % 100 == 50).then_some(0),
                })
                .collect(),
        })
        .collect();
    let report = sync_test(&content, &initial, &inputs, 1, &world, &BallisticFlight)?;
    assert_eq!(report.resimulated_ticks, 10_000);
    let mut state = initial.clone();
    let mut ring = SnapshotRing::new(8, &state);
    let mut saves = Vec::new();
    let mut rolls = Vec::new();
    ring.save(&state);
    for (i, input) in inputs.iter().enumerate() {
        let _ = tick_with(&content, &mut state, input, &world, &BallisticFlight)?;
        let now = Instant::now();
        ring.save(&state);
        saves.push(now.elapsed().as_secs_f64() * 1000.0);
        if i >= 7 {
            let expected = state_hash(&state);
            let now = Instant::now();
            ring.restore(state.tick - 8, &mut state)?;
            for replay in inputs.iter().skip(i - 7).take(8) {
                let _ = tick_with(&content, &mut state, replay, &world, &BallisticFlight)?;
                ring.save(&state);
            }
            rolls.push(now.elapsed().as_secs_f64() * 1000.0);
            assert_eq!(state_hash(&state), expected);
        }
    }
    saves.sort_by(f64::total_cmp);
    rolls.sort_by(f64::total_cmp);
    let save = saves.get(saves.len() * 95 / 100).ok_or("no samples")?;
    let roll = rolls.get(rolls.len() * 95 / 100).ok_or("no samples")?;
    println!(
        "native save p95={save:.6} ms full-depth p95={roll:.6} ms samples={} sync={} final={:016x}",
        rolls.len(),
        report.resimulated_ticks,
        state_hash(&state)
    );
    Ok(())
}
