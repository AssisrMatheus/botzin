//! Rollback support: the snapshot ring and the sync test (ADR 0006, ADR 0011 "Rollback state").
//!
//! The rollback state is `MatchState` and nothing else. A save copies the state into a preallocated ring of
//! `window + 1` slots and a restore copies it back, both through a [`StateCopier`], so neither allocates once every
//! slot has held a state (T-305). The sync test is GGPO's: after every tick, roll back and
//! re-simulate, and require the same hash and the same events.

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::MatchState;

use crate::error::SimError;
use crate::hash::state_hash;
use crate::projectile::ProjectileStep;
use crate::state_copy::StateCopier;
use crate::tick::{TickBuffers, tick_with};
use crate::world::WorldQuery;

/// A ring of saved states, one slot per tick modulo its length.
#[derive(Debug)]
pub struct SnapshotRing {
    /// The slots, all preallocated from the same initial state.
    slots: Vec<MatchState>,
    /// The spares of the copies into and out of the slots.
    copier: StateCopier,
}

impl SnapshotRing {
    /// A ring that can restore up to `window` ticks back (`window + 1` slots), every slot a copy of `initial`.
    #[must_use]
    pub fn new(window: usize, initial: &MatchState) -> Self {
        Self {
            slots: vec![initial.clone(); window.saturating_add(1)],
            copier: StateCopier::new(),
        }
    }

    /// The slot for `tick`.
    fn slot_index(&self, tick: u32) -> usize {
        usize::try_from(tick).unwrap_or(0) % self.slots.len().max(1)
    }

    /// Saves `state` under its own tick, reusing the slot's allocations.
    pub fn save(&mut self, state: &MatchState) {
        let index = self.slot_index(state.tick);

        if let Some(slot) = self.slots.get_mut(index) {
            self.copier.copy(slot, state);
        }
    }

    /// Restores the state saved for `tick` into `into`.
    ///
    /// # Errors
    ///
    /// [`SimError::SnapshotMissing`] when the slot holds another tick (too old, or never saved).
    pub fn restore(&mut self, tick: u32, into: &mut MatchState) -> Result<(), SimError> {
        let index = self.slot_index(tick);

        match self.slots.get(index) {
            Some(slot) if slot.tick == tick => {
                self.copier.copy(into, slot);
                Ok(())
            }
            _ => Err(SimError::SnapshotMissing(tick)),
        }
    }
}

/// What a clean sync test saw.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SyncReport {
    /// The state hash after each simulated tick, in order.
    pub hashes: Vec<u64>,
    /// How many ticks were rolled back and re-simulated, summed over the run.
    pub resimulated_ticks: u64,
}

/// Runs `inputs` from `initial`, and after every tick rolls back `distance` ticks and re-simulates them,
/// requiring the same hash and the same events as the first run.
///
/// With `distance` 1 this is "roll back one tick every tick". Inputs are a recorded log (a fixed function of
/// the tick), as peers exchange them (ADR 0006).
///
/// # Errors
///
/// [`SimError::Desync`] naming the first tick whose re-simulation disagreed, or any error of
/// [`tick_with`].
pub fn sync_test(
    content: &ContentPack,
    initial: &MatchState,
    inputs: &[TickInputs],
    distance: usize,
    world: &dyn WorldQuery,
    projectiles: &dyn ProjectileStep,
) -> Result<SyncReport, SimError> {
    let mut ring = SnapshotRing::new(distance, initial);
    let mut state = initial.clone();
    let mut hashes = Vec::with_capacity(inputs.len());
    let mut resimulated_ticks = 0_u64;

    let mut first = TickBuffers::new(256, 256, 256);
    let mut replay_buffers = TickBuffers::new(256, 256, 256);
    ring.save(&state);
    for (index, current) in inputs.iter().enumerate() {
        tick_with(content, &mut state, current, world, projectiles, &mut first)?;
        let hash = state_hash(&state);

        hashes.push(hash);
        ring.save(&state);
        let back = distance.min(index + 1);
        let target = state
            .tick
            .checked_sub(u32::try_from(back).map_err(|_| SimError::TimeOverflow)?)
            .ok_or(SimError::TimeOverflow)?;
        let mut replay = state.clone();

        ring.restore(target, &mut replay)?;
        let start = index + 1 - back;
        for again in inputs.iter().skip(start).take(back) {
            tick_with(
                content,
                &mut replay,
                again,
                world,
                projectiles,
                &mut replay_buffers,
            )?;
            resimulated_ticks += 1;
        }
        if state_hash(&replay) != hash {
            return Err(SimError::Desync {
                tick: state.tick,
                what: "state hash after rollback and re-simulation",
            });
        }
        if replay_buffers.events != first.events {
            return Err(SimError::Desync {
                tick: state.tick,
                what: "events after rollback and re-simulation",
            });
        }
        if replay != state {
            return Err(SimError::Desync {
                tick: state.tick,
                what: "state fields after rollback and re-simulation",
            });
        }
    }
    Ok(SyncReport {
        hashes,
        resimulated_ticks,
    })
}
