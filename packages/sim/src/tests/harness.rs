//! Shared helpers: the MVP content, a match driver that records every event, and exact-time assertions.

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{MatchSettings, MatchState, TurnPhase};

use crate::events::{TickEvent, TickEventKind};
use crate::projectile::{FixedFlight, ProjectileStep};
use crate::setup::{ClientSetup, MatchConfig, start_match};
use crate::tests::tick_with_compat as tick_with;
use crate::tick::Ctx;
use crate::world::MissionAreaWorld;

/// The MVP content fixture (`world_1`, `Bot01Shape`, `SingleCannon`).
const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");

/// Milliseconds per tick of the MVP content (`ruleset.tickMs`).
pub(super) const TICK_MS: u32 = 32;

/// The parsed MVP content.
pub(super) fn content() -> ContentPack {
    serde_json::from_str(CONTENT).unwrap()
}

/// Clients with ids `0..` on the given teams, each with `Bot01Shape` and `SingleCannon`.
pub(super) fn setups(teams: &[u8]) -> Vec<ClientSetup> {
    teams
        .iter()
        .enumerate()
        .map(|(index, team)| ClientSetup {
            id: u8::try_from(index).unwrap(),
            team: *team,
            is_admin: index == 0,
            base_attributes: Attributes {
                st: 0,
                dx: 0,
                iq: 0,
                ht: 0,
            },
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
        })
        .collect()
}

/// A lobby configuration on `world_1` with the default 15 s clock and wind on.
pub(super) fn config(seed: [u32; 2]) -> MatchConfig {
    MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed,
    }
}

/// The first tick whose time reaches `ms`.
pub(super) const fn tick_of(ms: u32) -> u32 {
    ms.div_ceil(TICK_MS)
}

/// A running match with every event it reported.
pub(super) struct Sim {
    /// The content.
    pub(super) content: ContentPack,
    /// The state.
    pub(super) state: MatchState,
    /// The static world.
    pub(super) world: MissionAreaWorld,
    /// Every event since the start, in order.
    pub(super) log: Vec<TickEvent>,
}

impl Sim {
    /// A match of clients on `teams` at tick 0.
    pub(super) fn new(teams: &[u8], seed: [u32; 2]) -> Self {
        Self::with(content(), teams, &config(seed))
    }

    /// A match whose bots are unarmed, as the original spawns them: nothing is mounted until an `EquipItem`.
    pub(super) fn unarmed(teams: &[u8], seed: [u32; 2]) -> Self {
        Self::build(content(), teams, &config(seed), false)
    }

    /// A match with explicit content and configuration; every bot's first tray slot is equipped at tick 0.
    pub(super) fn with(content: ContentPack, teams: &[u8], config: &MatchConfig) -> Self {
        Self::build(content, teams, config, true)
    }

    /// A match, with or without the tick-0 equip.
    fn build(content: ContentPack, teams: &[u8], config: &MatchConfig, equipped: bool) -> Self {
        let map = &content.maps[&config.map_id];
        let world = MissionAreaWorld::new(map.mission_area);
        let (mut state, log) = start_match(&content, &world, config, &setups(teams)).unwrap();

        // The original mounts nothing at spawn; most scenarios start with every bot's first tray slot equipped.
        if equipped {
            crate::action::equip_every_bot(&content, &world, &mut state, 0).unwrap();
        }

        Self {
            content,
            state,
            world,
            log,
        }
    }

    /// The inputs for the next tick, with the fire trigger held by `firing` only.
    pub(super) fn inputs(&self, firing: &[u8]) -> TickInputs {
        TickInputs {
            tick: self.state.tick + 1,
            inputs: self
                .state
                .clients
                .iter()
                .map(|client| ClientInput {
                    client_id: client.id,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: firing.contains(&client.id),
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: None,
                })
                .collect(),
        }
    }

    /// Advances one tick with `stepper`, recording the events.
    pub(super) fn step_with(&mut self, firing: &[u8], stepper: &dyn ProjectileStep) {
        let inputs = self.inputs(firing);
        let events = tick_with(
            &self.content,
            &mut self.state,
            &inputs,
            &self.world,
            stepper,
        )
        .unwrap();

        self.log.extend(events);
    }

    /// Advances one tick with the stub projectile stepper (removed the tick it spawns).
    pub(super) fn step(&mut self, firing: &[u8]) {
        self.step_with(firing, &FixedFlight { flight_ms: 0 });
    }

    /// Advances with no input until the state's time reaches `ms`.
    pub(super) fn run_to(&mut self, ms: u32) {
        while self.state.tick * TICK_MS < ms {
            self.step(&[]);
        }
    }

    /// Advances with no input until the state is at `tick`.
    pub(super) fn run_to_tick(&mut self, tick: u32) {
        while self.state.tick < tick {
            self.step(&[]);
        }
    }

    /// Calls a rule function directly at the state's tick, recording the events it reports.
    pub(super) fn act<R>(&mut self, call: impl FnOnce(&mut MatchState, &mut Ctx<'_>) -> R) -> R {
        let mut ctx = Ctx::new(&self.content, &self.world, self.state.tick);
        let result = call(&mut self.state, &mut ctx);

        self.log.extend(ctx.into_events());
        result
    }

    /// Phase transitions into `to`, in order.
    pub(super) fn entered(&self, to: TurnPhase) -> Vec<&TickEvent> {
        self.log
            .iter()
            .filter(|event| matches!(&event.kind, TickEventKind::Phase { to: phase, .. } if *phase == to))
            .collect()
    }

    /// Game events matching `pick`.
    pub(super) fn game<'a, T>(
        &'a self,
        pick: impl Fn(&'a botzin_game_schema::snapshot::GameEvent) -> Option<T> + 'a,
    ) -> Vec<(&'a TickEvent, T)> {
        self.log
            .iter()
            .filter_map(|event| match &event.kind {
                TickEventKind::Game(game) => pick(game).map(|value| (event, value)),
                _ => None,
            })
            .collect()
    }

    /// The client who has the turn.
    pub(super) fn turn_client(&self) -> u8 {
        crate::access::turn_client_id(&self.state).unwrap()
    }
}

/// Asserts that `event` was due at exactly `ms` and ran in the first tick whose time reaches it.
pub(super) fn assert_at(event: &TickEvent, ms: u32) {
    assert_eq!(event.at_ms, ms, "{event:?}");
    assert_eq!(
        event.tick,
        tick_of(ms),
        "{event:?} must run in the first tick reaching {ms} ms"
    );
}
