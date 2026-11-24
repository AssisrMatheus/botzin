//! Oracle tests for T-045. Each test's doc comment names the evidence it checks; the scripted scenarios
//! assert exact simulation milliseconds, never "about".

mod action_thread;
mod body_action;
mod combat_feedback;
mod delete;
mod difficulty;
mod drones;
mod engineering;
mod ffi;
mod field_items;
mod frame;
mod gestures;
mod harness;
mod hazards;
mod image_moving;
mod input_block;
mod interiors;
mod match_end;
mod match_rules;
mod movement;
mod naming;
mod rules;
mod sandbox;
mod scenario;
mod spawning;
mod state_copy;
mod statics;
mod sync;
mod tray;
mod turns;
mod weapon_flight;
mod wind;
mod world;
mod wrapper_timing;

/// Serializes tests that change the process-wide log filter with allocation measurements.
pub(crate) static LOG_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Adapts event-owning legacy assertions to the caller-buffer tick API.
pub(crate) fn tick_with_compat(
    content: &botzin_game_schema::content::ContentPack,
    state: &mut botzin_game_schema::state::MatchState,
    inputs: &botzin_game_schema::input::TickInputs,
    world: &dyn crate::world::WorldQuery,
    projectiles: &dyn crate::projectile::ProjectileStep,
) -> Result<Vec<crate::events::TickEvent>, crate::SimError> {
    let mut buffers = crate::tick::TickBuffers::new(0, 0, 0);
    crate::tick::tick_with(content, state, inputs, world, projectiles, &mut buffers)?;
    Ok(buffers.events)
}

/// Adapts the simple tick to event-owning legacy assertions.
pub(crate) fn tick_compat(
    content: &botzin_game_schema::content::ContentPack,
    state: &mut botzin_game_schema::state::MatchState,
    inputs: &botzin_game_schema::input::TickInputs,
) -> Result<Vec<crate::events::TickEvent>, crate::SimError> {
    let mut buffers = crate::tick::TickBuffers::new(0, 0, 0);
    crate::tick::tick(content, state, inputs, &mut buffers)?;
    Ok(buffers.events)
}
