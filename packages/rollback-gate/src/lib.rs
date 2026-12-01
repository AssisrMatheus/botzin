//! T-030 harness: the production match state, rollback ring and recorded inputs.
use botzin_game_schema::{
    common::Attributes,
    content::ContentPack,
    input::TickInputs,
    state::{MatchSettings, MatchState},
};
use botzin_sim::{
    TickBuffers,
    flight::BallisticFlight,
    rollback::SnapshotRing,
    setup::{ClientSetup, MatchConfig, start_match},
    state_hash,
    statics_world::{ShapeLibrary, StaticsWorld},
    terrain_world::TerrainWorld,
    tick_with,
    world::{FlatWorld, WorldHit, WorldQuery},
};

/// The packaged MVP content used by the recorded session.
pub const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// The captured inputs from the two peer session.
pub const LOG: &str = include_str!("../fixtures/match.log");

/// The flat reference and the runtime-loaded mission geometry.
pub enum World {
    /// The historical flat recording.
    Flat(FlatWorld),
    /// The original terrain and placed collision shapes.
    Full(Box<StaticsWorld>),
}
impl WorldQuery for World {
    /// The recorded world has no movement collision model.
    fn visit_collision_faces(
        &self,
        _min: [f32; 3],
        _max: [f32; 3],
        _visit: &mut dyn FnMut(botzin_sim::world::CollisionFace<'_>),
    ) -> Option<()> {
        None
    }

    fn cast_hit(&self, from: [f32; 3], to: [f32; 3]) -> Option<WorldHit> {
        match self {
            Self::Flat(w) => w.cast_hit(from, to),
            Self::Full(w) => w.cast_hit(from, to),
        }
    }
    fn inside_mission_area(&self, p: [f32; 3]) -> bool {
        match self {
            Self::Flat(w) => w.inside_mission_area(p),
            Self::Full(w) => w.inside_mission_area(p),
        }
    }
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        match self {
            Self::Flat(w) => w.ground_height(x, y),
            Self::Full(w) => w.ground_height(x, y),
        }
    }
}

/// The shared world, content and initial state of the recorded match.
pub struct Fixture {
    /// Static game content.
    pub content: ContentPack,
    /// Flat ground and mission bounds used during recording.
    pub world: World,
    /// The initial state before the first tick.
    pub initial: MatchState,
}

impl Fixture {
    /// Construct exactly the recording's setup.
    ///
    /// # Errors
    /// Returns an error if the packaged content or match setup is invalid.
    pub fn new() -> Result<Self, Box<dyn std::error::Error>> {
        let content: ContentPack = serde_json::from_str(CONTENT)?;
        let area = content
            .maps
            .get("world_1")
            .ok_or("missing map")?
            .mission_area;
        let world = World::Flat(FlatWorld::new(area, 60.0));
        Self::with_world(content, world)
    }

    /// Build the match using terrain and DTS data provided at runtime.
    ///
    /// # Errors
    /// Returns an error when the bundle or any asset is invalid.
    pub fn world1(bundle: &serde_json::Value) -> Result<Self, Box<dyn std::error::Error>> {
        let content: ContentPack = serde_json::from_str(CONTENT)?;
        let map = content.maps.get("world_1").ok_or("missing map")?;
        let terrain: Vec<u8> =
            serde_json::from_value(bundle.get("terrain").ok_or("missing terrain")?.clone())?;
        let shapes: std::collections::BTreeMap<String, Vec<u8>> =
            serde_json::from_value(bundle.get("shapes").ok_or("missing shapes")?.clone())?;
        let parsed = botzin_terrain::parse(&terrain)?;
        let terrain = TerrainWorld::from_content(&parsed, map)?;
        let library = ShapeLibrary::parse(
            shapes
                .iter()
                .map(|(key, bytes)| (key.as_str(), bytes.as_slice())),
        )?;
        let world = StaticsWorld::from_content(terrain, map, &library)?;
        if world.statics().len() != 34 {
            return Err("expected 34 statics".into());
        }
        Self::with_world(content, World::Full(Box::new(world)))
    }

    /// Start a match with a supplied immutable world.
    fn with_world(content: ContentPack, world: World) -> Result<Self, Box<dyn std::error::Error>> {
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
        let clients = (0_u8..2)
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
                cpu: None,
            })
            .collect::<Vec<_>>();
        let (initial, _) = start_match(&content, &world, &config, &clients)?;
        Ok(Self {
            content,
            world,
            initial,
        })
    }
}

/// One complete replay, with a nine-slot snapshot ring.
pub struct Gate {
    /// The unchanged match environment.
    pub fixture: Fixture,
    /// The immutable recorded inputs.
    pub inputs: Vec<TickInputs>,
    /// Current live state.
    pub state: MatchState,
    /// State snapshots for eight-tick rollback.
    pub ring: SnapshotRing,
    /// Reusable tick scratch.
    tick_buffers: TickBuffers,
}
impl Gate {
    /// Prepare a replay from tick zero.
    ///
    /// # Errors
    /// Returns an error for an invalid fixture or input log.
    pub fn new() -> Result<Self, Box<dyn std::error::Error>> {
        Self::from_parts(Fixture::new()?, serde_json::from_str(LOG)?)
    }
    /// Construct a replay with runtime-provided assets and recorded inputs.
    ///
    /// # Errors
    /// Returns an error for an invalid bundle, world or log.
    pub fn world1(bytes: &[u8]) -> Result<Self, Box<dyn std::error::Error>> {
        let bundle: serde_json::Value = serde_json::from_slice(bytes)?;
        let fixture = Fixture::world1(&bundle)?;
        let inputs = serde_json::from_value(bundle.get("inputs").ok_or("missing inputs")?.clone())?;
        Self::from_parts(fixture, inputs)
    }
    /// Initialise a replay from a world and its inputs.
    fn from_parts(
        fixture: Fixture,
        inputs: Vec<TickInputs>,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        if inputs.len() != 10_000 {
            return Err("expected 10000 recorded ticks".into());
        }
        let state = fixture.initial.clone();
        let mut ring = SnapshotRing::new(8, &state);
        ring.save(&state);
        Ok(Self {
            fixture,
            inputs,
            state,
            ring,
            tick_buffers: TickBuffers::new(256, 256, 256),
        })
    }
    /// Advance one recorded tick without saving it.
    ///
    /// # Errors
    /// Returns an error if there is no next input or simulation fails.
    pub fn advance(&mut self) -> Result<(), Box<dyn std::error::Error>> {
        let index = usize::try_from(self.state.tick)?;
        let input = self.inputs.get(index).ok_or("input exhausted")?;
        if input.tick != self.state.tick + 1 {
            return Err("non-contiguous recording".into());
        }
        tick_with(
            &self.fixture.content,
            &mut self.state,
            input,
            &self.fixture.world,
            &BallisticFlight,
            &mut self.tick_buffers,
        )?;
        Ok(())
    }
    /// Save the live state to its tick slot.
    pub fn save(&mut self) {
        self.ring.save(&self.state);
    }
    /// Restore eight ticks and re-advance and re-save all eight.
    ///
    /// # Errors
    /// Returns an error if the snapshot or any input is missing.
    pub fn rollback(&mut self) -> Result<(), Box<dyn std::error::Error>> {
        let tick = self.state.tick.checked_sub(8).ok_or("not enough history")?;
        self.ring.restore(tick, &mut self.state)?;
        for _ in 0..8 {
            self.advance()?;
            self.save();
        }
        Ok(())
    }
    /// Hash all current state fields.
    #[must_use]
    pub fn hash(&self) -> u64 {
        state_hash(&self.state)
    }
}

/// The scalar WebAssembly boundary for the browser and wasmtime harnesses.
#[cfg(target_arch = "wasm32")]
pub mod ffi;

/// Requested allocation bytes of a freshly cloned state, excluding allocator metadata.
#[must_use]
pub fn snapshot_bytes(state: &MatchState) -> usize {
    use std::mem::size_of;
    let s = state.clone();
    let mut bytes = size_of::<MatchState>()
        + s.content_version.capacity()
        + s.map_id.capacity()
        + s.playing_order.capacity() * size_of::<u8>()
        + s.clients.capacity() * size_of::<botzin_game_schema::state::ClientState>()
        + s.spawn_use.capacity() * size_of::<u32>()
        + s.bots.capacity() * size_of::<botzin_game_schema::state::BotState>()
        + s.projectiles.capacity() * size_of::<botzin_game_schema::state::ProjectileState>();
    for client in &s.clients {
        bytes += client.bot_def.capacity()
            + client.items.capacity() * size_of::<String>()
            + client.items.iter().map(String::capacity).sum::<usize>()
            + (client.spawn_history.capacity()
                + client.bots.capacity()
                + client.parked_bots.capacity())
                * size_of::<u32>();
    }
    for bot in &s.bots {
        bytes += bot.def_id.capacity()
            + bot.mounted_weapon.as_ref().map_or(0, String::capacity)
            + bot.inventory.capacity() * size_of::<botzin_game_schema::state::InventoryEntry>()
            + bot
                .inventory
                .iter()
                .map(|item| item.item.capacity())
                .sum::<usize>()
            + bot
                .last_damage
                .as_ref()
                .map_or(0, |damage| damage.damage_type.capacity());
    }
    bytes
        + s.projectiles
            .iter()
            .map(|projectile| projectile.weapon_id.capacity())
            .sum::<usize>()
}
