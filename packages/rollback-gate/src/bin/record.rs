//! Record a two-peer automated match through the production rollback session.
#[cfg(not(target_arch = "wasm32"))]
mod native {
    //! Native recording driver.
    use botzin_game_schema::{
        input::{ClientInput, TickInputs},
        state::TurnPhase,
    };
    use botzin_rollback_gate::{Fixture, World};
    use botzin_sim::world::{WorldHit, WorldQuery};
    use botzin_sim::{
        TickBuffers,
        access::turn_client_id,
        flight::BallisticFlight,
        net::{Env, NetSession, StepOutcome, message::NetMessage},
        state_hash, tick_with,
    };
    use std::cell::RefCell;
    use std::{collections::BTreeMap, error::Error, fs};

    /// Record outgoing input frames from a deterministic two-peer session with delayed messages.
    pub(super) fn run() -> Result<(), Box<dyn Error>> {
        let args = std::env::args_os().skip(1).collect::<Vec<_>>();
        let world_mode = args.first().is_some_and(|arg| arg == "--world");
        let mut bundle = if world_mode {
            let assets = std::path::PathBuf::from(args.get(1).ok_or("expected asset directory")?);
            let content: botzin_game_schema::content::ContentPack =
                serde_json::from_str(botzin_rollback_gate::CONTENT)?;
            let map = content.maps.get("world_1").ok_or("missing map")?;
            let mut shapes = serde_json::Map::new();
            for placed in &map.statics {
                if !shapes.contains_key(&placed.shape) {
                    let bytes = fs::read(assets.join("data/shapes").join(&placed.shape))?;
                    let _ = shapes.insert(placed.shape.clone(), serde_json::to_value(bytes)?);
                }
            }
            serde_json::json!({"terrain": fs::read(assets.join("data/missions/world_1.ter"))?, "shapes": shapes})
        } else {
            serde_json::Value::Null
        };
        let fixture = if world_mode {
            Fixture::world1(&bundle)?
        } else {
            Fixture::new()?
        };
        let env = Env {
            content: &fixture.content,
            world: &fixture.world,
            projectiles: &BallisticFlight,
        };
        let mut peers = [
            NetSession::new(&fixture.initial, 0, 32)?,
            NetSession::new(&fixture.initial, 1, 32)?,
        ];
        let mut wire: Vec<(u32, usize, NetMessage)> = Vec::new();
        let mut frames: BTreeMap<u32, BTreeMap<u8, ClientInput>> = BTreeMap::new();
        for peer in &mut peers {
            peer.set_limit(Some(10_000));
        }
        for clock in 1_u32..10_020 {
            let now = clock * 32;
            let mut later = Vec::new();
            for (at, to, message) in wire.drain(..) {
                if at <= clock {
                    peers
                        .get_mut(to)
                        .ok_or("peer")?
                        .receive(&env, now, &message)?;
                } else {
                    later.push((at, to, message));
                }
            }
            wire = later;
            for (id, peer) in peers.iter_mut().enumerate() {
                let client = u8::try_from(id)?;
                let mine = turn_client_id(peer.state()) == Some(client)
                    && peer.state().turn.phase == TurnPhase::Active;
                let sample = ClientInput {
                    client_id: client,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: mine && clock % 40 < 10,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: None,
                };
                let outcome = peer.step(&env, now, sample)?;
                if let StepOutcome::Stalled(_) = outcome { /* Keep sending acknowledgements until confirmed. */
                }
                if let Some(message) = peer.outgoing(now) {
                    for frame in &message.frames {
                        for input in &frame.inputs {
                            let prev = frames
                                .entry(frame.tick)
                                .or_default()
                                .insert(input.client_id, *input);
                            if prev.is_some_and(|old| old != *input) {
                                return Err("conflicting stamped input".into());
                            }
                        }
                    }
                    wire.push((clock + 3, 1 - id, message));
                }
            }
            if peers.iter().all(|p| p.confirmed_tick() == 10_000) {
                break;
            }
        }
        if !peers
            .iter()
            .all(|p| p.confirmed_tick() == 10_000 && p.desync().is_none())
        {
            return Err("peers did not confirm the full match".into());
        }
        write_recording(&fixture, &frames, &peers, &args, &mut bundle)
    }

    /// Records the collision selected by each query during the validation replay.
    struct TracedWorld<'a> {
        /// Real world used for all queries.
        inner: &'a World,
        /// Dispatched hit and whether a static supplied it.
        hits: RefCell<Vec<(WorldHit, bool)>>,
    }
    impl WorldQuery for TracedWorld<'_> {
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
            let hit = self.inner.cast_hit(from, to)?;
            let is_static = match self.inner {
                World::Full(world) => {
                    world.terrain().and_then(|t| t.cast_hit(from, to)) != Some(hit)
                }
                World::Flat(_) => false,
            };
            self.hits.borrow_mut().push((hit, is_static));
            Some(hit)
        }
        fn inside_mission_area(&self, p: [f32; 3]) -> bool {
            self.inner.inside_mission_area(p)
        }
        fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
            self.inner.ground_height(x, y)
        }
    }

    /// Check the captured frames against both peers and write the reproducible log.
    #[expect(
        clippy::print_stdout,
        reason = "the recorder reports evidence of its session"
    )]
    fn write_recording(
        fixture: &Fixture,
        frames: &BTreeMap<u32, BTreeMap<u8, ClientInput>>,
        peers: &[NetSession],
        args: &[std::ffi::OsString],
        bundle: &mut serde_json::Value,
    ) -> Result<(), Box<dyn Error>> {
        let mut state = fixture.initial.clone();
        let mut recording = Vec::new();
        let mut peak_projectiles = 0_usize;
        let mut peak_turn = 0_u32;
        let world = TracedWorld {
            inner: &fixture.world,
            hits: RefCell::new(Vec::new()),
        };
        let mut terrain_hits = 0;
        let mut static_hits = 0;
        let mut tick_buffers = TickBuffers::new(256, 256, 256);
        for tick in 1..=10_000 {
            let inputs: Vec<ClientInput> = frames
                .get(&tick)
                .ok_or("missing recorded tick")?
                .values()
                .copied()
                .collect();
            if inputs.len() != 2 {
                return Err("missing peer input".into());
            }
            let entry = TickInputs { tick, inputs };
            world.hits.borrow_mut().clear();
            let before = state.projectiles.clone();
            tick_with(
                &fixture.content,
                &mut state,
                &entry,
                &world,
                &BallisticFlight,
                &mut tick_buffers,
            )?;
            for projectile in &state.projectiles {
                if projectile.exploded_at_ms.is_some()
                    && before
                        .iter()
                        .any(|old| old.id == projectile.id && old.exploded_at_ms.is_none())
                    && let Some((_, is_static)) = world.hits.borrow().iter().find(|(hit, _)| {
                        hit.impact_point().map(f32::to_bits)
                            == projectile.position.map(f32::to_bits)
                    })
                {
                    if *is_static {
                        static_hits += 1;
                    } else {
                        terrain_hits += 1;
                    }
                }
            }
            peak_projectiles = peak_projectiles.max(state.projectiles.len());
            peak_turn = peak_turn.max(state.turn.turn_num);
            let index = usize::try_from(tick - 1)?;
            let hash = state_hash(&state);
            if peers
                .iter()
                .any(|p| p.hashes().get(index) != Some(&(tick, hash)))
            {
                return Err(format!("recording does not reproduce confirmed tick {tick}").into());
            }
            recording.push(entry);
        }
        let shots = recording
            .iter()
            .flat_map(|t| &t.inputs)
            .filter(|i| i.fire)
            .count();
        if shots == 0 || peers.iter().all(|p| p.stats().rollbacks == 0) {
            return Err("session exercised no firing or rollback".into());
        }
        let world_mode = args.first().is_some_and(|arg| arg == "--world");
        let output = if world_mode {
            args.get(2)
        } else {
            args.first()
        }
        .ok_or("expected output path")?;
        if world_mode {
            println!("world_1 projectile impacts: terrain={terrain_hits} static={static_hits}");
            if terrain_hits == 0 || static_hits == 0 {
                return Err("recording did not hit both terrain and a static".into());
            }
            bundle["inputs"] = serde_json::to_value(&recording)?;
            fs::write(output, serde_json::to_vec(bundle)?)?;
        } else {
            fs::write(output, serde_json::to_vec(&recording)?)?;
        }
        println!(
            "recorded 10000 confirmed ticks, {shots} fire samples, peak projectiles={peak_projectiles}, peak turn={peak_turn}, rollbacks={},{}; hashes match both peers",
            peers.first().ok_or("peer")?.stats().rollbacks,
            peers.get(1).ok_or("peer")?.stats().rollbacks
        );
        Ok(())
    }
}
/// Run the recorder on the host.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    native::run()
}
/// The recorder cannot run in WebAssembly.
#[cfg(target_arch = "wasm32")]
fn main() {}
