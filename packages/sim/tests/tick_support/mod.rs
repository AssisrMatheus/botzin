//! Test adapter for assertions that own the events of each tick.

use botzin_game_schema::{content::ContentPack, input::TickInputs, state::MatchState};
use botzin_sim::{SimError, TickBuffers, TickEvent, projectile::ProjectileStep, world::WorldQuery};

/// Adapts a caller-owned buffer to an event-owning test assertion.
pub(crate) fn tick_with(
    content: &ContentPack,
    state: &mut MatchState,
    inputs: &TickInputs,
    world: &dyn WorldQuery,
    projectiles: &dyn ProjectileStep,
) -> Result<Vec<TickEvent>, SimError> {
    let mut buffers = TickBuffers::new(0, 0, 0);
    botzin_sim::tick_with(content, state, inputs, world, projectiles, &mut buffers)?;
    Ok(buffers.events)
}
