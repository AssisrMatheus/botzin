//! Spawn choice and placement, ported literally from `pickSpawnPoint` and `getTerrainLevel`.

use botzin_game_schema::content::{ContentPack, SpawnSphere, WaterBlock};
use botzin_game_schema::snapshot::GameEvent;

use super::harness::{Sim, config, content, setups};
use crate::access::{bot, client};
use crate::rng::{self, Stream};
use crate::setup::start_match;
use crate::spawn::{pick_spawn_point, spawn_score, terrain_level};
use crate::world::MissionAreaWorld;

/// A content pack whose map `world_1` has exactly the given spawn spheres and water blocks.
fn map_with(spawns: Vec<SpawnSphere>, water: Vec<WaterBlock>) -> ContentPack {
    let mut content = content();
    let map = content.maps.get_mut("world_1").unwrap();

    map.spawns = spawns;
    map.water = water;
    content
}

/// A team sphere of radius 0 at `(x, y, 10)`.
fn sphere(name: &str, x: f32, y: f32, team: u8) -> SpawnSphere {
    SpawnSphere {
        name: name.to_owned(),
        position: [x, y, 10.0],
        radius: 0.0,
        team,
    }
}

/// A lava block covering the box `[x - 1, x + 1] x [y - 1, y + 1] x [0, 20]`.
fn lava_at(x: f32, y: f32) -> WaterBlock {
    WaterBlock {
        name: "lava".to_owned(),
        position: [x - 1.0, y - 1.0, 0.0],
        scale: [2.0, 2.0, 20.0],
        liquid_type: "Lava".to_owned(),
        // `script:base/data/missions/world_4.mis:524-525`, the lava blocks of the shipped missions.
        density: 1.0,
        viscosity: 20.0,
        wave_magnitude: 1.0,
        remove_wet_edges: false,
    }
}

/// Starts `teams` on `content` with a seed whose team-mix roll is off, so each client spawns on its own
/// team's spheres.
fn start(content: &ContentPack, teams: &[u8]) -> Sim {
    (0..100_u32)
        .map(|seed| Sim::with(content.clone(), teams, &config([seed, 4])))
        .find(|sim| !sim.state.team_mix)
        .unwrap()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Spawn score: `2 × (1 − timesThisClientSpawnedHere / numSpawns) + 1 × (1 − timesSpawnUsed / NumSpawns)`
/// (`script:base/server/game.cs:1092 "%score += (1.0 - %spawn.tmpNumCLSpawns[%this] / %this.numSpawns) *
/// 2.0"`, `:1096 "%score += (1.0 - %spawn.tmpSpawnCount / $Game::NumSpawns) * 1.0"`); each term needs its
/// divisor above 0 (`:1091`, `:1095`).
fn spawn_score_follows_the_cited_formula() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.state.spawn_use = vec![0; 16];
    sim.state.spawn_use[0] = 2;
    sim.state.spawn_use[1] = 1;
    sim.state.spawn_use[2] = 1;
    {
        let client = crate::access::client_mut(&mut sim.state, 0).unwrap();

        client.num_spawns = 4;
        client.spawn_history = vec![0; 16];
        client.spawn_history[0] = 1;
    }
    // Sphere 0: 2 x (1 - 1/4) + 1 x (1 - 2/4) = 2; sphere 3 is unused by anyone: 2 x 1 + 1 x 1 = 3.
    assert!((spawn_score(&sim.content, &sim.state, 0, 0) - 2.0).abs() < 1e-12);
    assert!((spawn_score(&sim.content, &sim.state, 0, 3) - 3.0).abs() < 1e-12);
    // `numSpawns == 0` drops the client term: sphere 0 is 1 - 2/4.
    crate::access::client_mut(&mut sim.state, 0)
        .unwrap()
        .num_spawns = 0;
    assert!((spawn_score(&sim.content, &sim.state, 0, 0) - 0.5).abs() < 1e-12);
    // `NumSpawns == 0` drops the global term.
    sim.state.spawn_use = vec![0; 16];
    assert_eq!(spawn_score(&sim.content, &sim.state, 0, 0), 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The typo of the original: `%this.numSpaws++` (`script:base/server/game.cs:1142`) increments a field
/// nobody reads, while the score reads `numSpawns`, which `clientSpawn` zeroes (`:527 "%client.numSpawns =
/// \"0\""`) and nothing raises. A client's `numSpawns` therefore stays 0 however often it spawns, and only
/// the per-sphere counters (`:1143`, `:1145`) move.
fn num_spawns_never_rises_because_of_the_original_typo() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);

    for _ in 0..7 {
        let _position = sim.act(|state, ctx| pick_spawn_point(state, ctx, 0).unwrap());
    }
    assert!(
        sim.state
            .clients
            .iter()
            .all(|client| client.num_spawns == 0)
    );
    let history: u32 = client(&sim.state, 0).unwrap().spawn_history.iter().sum();

    assert_eq!(history, 8, "one at the start and seven picks");
    assert_eq!(
        sim.state.spawn_use.iter().sum::<u32>(),
        8 + 1,
        "client 1 spawned once too"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Candidates are the spheres of the client's team, or of the other team when `TeamMix` is set
/// (`script:base/server/game.cs:1084 "%rndTeam = $Game::TeamMix ? %this.team == 1.0 ? 2 : 1 :
/// %this.team"`); the bot lands inside the sphere's jitter box, one unit above the ground
/// (`:1139 "getTerrainLevel(%bestSpawn.position, %bestSpawn.Radius, \"1\", %ignoreCrowd)"`).
fn bots_spawn_on_their_teams_spheres_or_the_other_teams_under_team_mix() {
    let mut mixes = [0_u32; 2];

    for seed in 0..40_u32 {
        let sim = Sim::with(content(), &[1, 2], &config([seed, 7]));
        let map = &sim.content.maps["world_1"];

        mixes[usize::from(sim.state.team_mix)] += 1;
        for client in &sim.state.clients {
            let wanted = if sim.state.team_mix {
                3 - client.team
            } else {
                client.team
            };
            let spawned = bot(&sim.state, client.bots[0]).unwrap();
            let on_a_sphere = map.spawns.iter().any(|sphere| {
                sphere.team == wanted
                    && (spawned.position[0] - sphere.position[0]).abs() <= sphere.radius
                    && (spawned.position[1] - sphere.position[1]).abs() <= sphere.radius
                    && (spawned.position[2] - (sphere.position[2] + 1.0)).abs() < 1e-5
            });

            assert!(
                on_a_sphere,
                "seed {seed}: client {} at {:?}",
                client.id, spawned.position
            );
        }
    }
    assert!(
        mixes[0] > 0 && mixes[1] > 0,
        "the team-mix roll goes both ways: {mixes:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:508 "$Game::TeamMix = getRandom(\"0\", \"100\") > 50.0"`: the roll is one draw of
/// the `teamMix` stream, taken once per match, and it is above 50 about half the time.
fn team_mix_is_one_seeded_draw_above_fifty() {
    let mut above = 0;

    for seed in 0..200_u32 {
        let sim = Sim::with(content(), &[1, 2], &config([seed, 1]));
        let draw = rng::draw([seed, 1], Stream::TeamMix, 0);
        let roll = ((draw >> 32) * 101) >> 32;

        assert_eq!(sim.state.team_mix, roll > 50);
        assert_eq!(sim.state.rng.team_mix, 1);
        above += u32::from(sim.state.team_mix);
    }
    assert!((60..=140).contains(&above), "{above} of 200");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A sphere already used scores lower, so a client's next bots take the unused spheres of its team before
/// any is reused (`script:base/server/game.cs:1096`): eight picks from the eight spheres of a team use each
/// exactly once, whatever the seed.
fn successive_spawns_use_every_sphere_of_the_team_once() {
    for seed in 0..24_u32 {
        let mut sim = Sim::with(content(), &[1, 2], &config([seed, 2]));

        for _ in 0..7 {
            let _position = sim.act(|state, ctx| pick_spawn_point(state, ctx, 0).unwrap());
        }
        let map = &sim.content.maps["world_1"];
        let wanted = if sim.state.team_mix { 2 } else { 1 };
        let used: Vec<u32> = map
            .spawns
            .iter()
            .zip(&sim.state.spawn_use)
            .filter(|(sphere, _)| sphere.team == wanted)
            .map(|(_, used)| *used)
            .collect();

        assert_eq!(used, vec![1; 8], "seed {seed}");
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:1098 "if (%bestScore == 0.0)"`: while the best score is still 0 every
/// candidate replaces it, so with all scores 0 the last sphere wins, and no coin is flipped (`:1105`..`:1107`);
/// the only draws are the two jitter rolls of `getTerrainLevel`.
fn while_the_best_score_is_zero_the_last_candidate_wins() {
    let content = map_with(
        vec![
            sphere("a", 1.0, 1.0, 1),
            sphere("b", 2.0, 2.0, 1),
            sphere("c", 3.0, 3.0, 1),
        ],
        vec![],
    );
    let sim = start(&content, &[1]);
    let spawned = bot(&sim.state, 1).unwrap();

    assert_eq!(spawned.position, [3.0, 3.0, 11.0]);
    assert_eq!(sim.state.rng.spawn, 2);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// With no valid sphere the bot goes to `0 0 300` (`script:base/server/game.cs:1163 "return \"0 0 300 1 0 0
/// 0\""`): a team without spheres, and a sphere inside a lava block (`:636 "if (!isPointValid(%position))"`,
/// `:589 "%obj.liquidType $= \"Lava\" || %obj.liquidType $= \"Acid\""`), whose 20 tries all fail
/// (`:611 "while (%retries < 20.0)"`).
fn no_valid_sphere_falls_back_to_the_sky() {
    let no_team_two = start(&map_with(vec![sphere("a", 1.0, 1.0, 1)], vec![]), &[1, 2]);
    let team_one = bot(
        &no_team_two.state,
        client(&no_team_two.state, 0).unwrap().bots[0],
    )
    .unwrap();
    let team_two = bot(
        &no_team_two.state,
        client(&no_team_two.state, 1).unwrap().bots[0],
    )
    .unwrap();

    // Without a team-2 sphere, the team-2 client has nothing to choose from.
    let positions = [team_one.position, team_two.position];

    assert!(positions.contains(&[0.0, 0.0, 300.0]));
    assert!(positions.contains(&[1.0, 1.0, 11.0]));
    assert_eq!(no_team_two.state.spawn_use.iter().sum::<u32>(), 1);

    let in_lava = start(
        &map_with(vec![sphere("a", 1.0, 1.0, 1)], vec![lava_at(1.0, 1.0)]),
        &[1],
    );
    let spawned = bot(&in_lava.state, 1).unwrap();

    assert_eq!(spawned.position, [0.0, 0.0, 300.0]);
    assert_eq!(
        in_lava.state.spawn_use,
        vec![0],
        "a failed placement counts nothing"
    );
    assert_eq!(
        in_lava.state.rng.spawn, 40,
        "20 tries of two jitter draws each"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The other quirk: `getTerrainLevel(..., %ignoreCrowd)` passes `%ignoreCrowd` as `%checkEmpty`
/// (`script:base/server/game.cs:1139`), so in the normal case nothing checks for another shape and two bots
/// can spawn on the same point; asked to check (`:625 "if (%checkEmpty)"`, `:630 "containerBoxEmpty"`), a
/// sphere with a bot on it fails all 20 tries. `HYPOTHESIS` (T-038): the box test is a point-in-cube test.
fn the_crowd_check_runs_only_when_asked() {
    let content = map_with(vec![sphere("a", 1.0, 1.0, 1)], vec![]);
    let sim = start(&content, &[1, 1]);
    let positions: Vec<_> = sim.state.bots.iter().map(|bot| bot.position).collect();

    assert_eq!(
        positions,
        vec![[1.0, 1.0, 11.0]; 2],
        "both bots spawned on the one sphere"
    );
    let mut sim = sim;
    let map = sim.content.maps["world_1"].clone();
    let free =
        sim.act(|state, ctx| terrain_level(state, ctx, &map, [1.0, 1.0, 10.0], 0.0, 1.0, false));
    let checked =
        sim.act(|state, ctx| terrain_level(state, ctx, &map, [1.0, 1.0, 10.0], 0.0, 1.0, true));
    let far =
        sim.act(|state, ctx| terrain_level(state, ctx, &map, [90.0, 90.0, 10.0], 0.0, 1.0, true));

    assert_eq!(free, Some([1.0, 1.0, 11.0]));
    assert_eq!(checked, None);
    assert_eq!(far, Some([90.0, 90.0, 11.0]));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every spawn is reported once at tick 0 with the bot's position (`script:base/server/game.cs:708
/// "spawnTeleportEffect(%spawnPoint)"`), and the match starts with one bot per client
/// (`$Game::PlayersPerClient = 1`, `script:base/server/gamelobby.cs:25`).
fn the_start_reports_one_spawn_per_client() {
    let sim = Sim::new(&[1, 2], [1, 2]);
    let spawned = sim.game(|event| match event {
        GameEvent::Spawned { bot_id, position } => Some((*bot_id, *position)),
        _ => None,
    });

    assert_eq!(spawned.len(), 2);
    for (event, (bot_id, position)) in &spawned {
        assert_eq!(event.at_ms, 0);
        assert_eq!(bot(&sim.state, *bot_id).unwrap().position, *position);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `PlayingClients`: teams shuffled, then alternating, starting from the team with fewer clients
/// (`script:base/server/game.cs:441 "%curTeam = getBestTeam()"`, `:456 "%curTeam = %curTeam == 1.0 ? 2 : 1"`,
/// `script:base/server/gamelobby.cs:307`..`:309`): with three clients on team 1 and one on team 2 the order is
/// team 2, 1, 1, 1; with equal teams it alternates from either, and every order of a team appears.
fn turn_order_alternates_teams_from_the_smaller_one() {
    for seed in 0..20_u32 {
        let sim = Sim::with(content(), &[1, 1, 2, 1], &config([seed, 3]));
        let teams: Vec<u8> = sim
            .state
            .playing_order
            .iter()
            .map(|id| client(&sim.state, *id).unwrap().team)
            .collect();

        assert_eq!(teams, vec![2, 1, 1, 1], "seed {seed}");
    }
    let mut firsts = std::collections::BTreeSet::new();
    let mut team_one_orders = std::collections::BTreeSet::new();

    for seed in 0..60_u32 {
        let sim = Sim::with(content(), &[1, 1, 2, 2], &config([seed, 3]));
        let teams: Vec<u8> = sim
            .state
            .playing_order
            .iter()
            .map(|id| client(&sim.state, *id).unwrap().team)
            .collect();

        assert!(teams == [1, 2, 1, 2] || teams == [2, 1, 2, 1], "{teams:?}");
        let _new = firsts.insert(teams[0]);
        let _new = team_one_orders.insert(
            sim.state
                .playing_order
                .iter()
                .copied()
                .filter(|id| client(&sim.state, *id).unwrap().team == 1)
                .collect::<Vec<_>>(),
        );
    }
    assert_eq!(firsts.len(), 2, "the coin flip picks either team");
    assert_eq!(
        team_one_orders.len(),
        2,
        "the shuffle produces both orders of a two-client team"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Lobby rules the match start depends on: at most five clients per team
/// (`script:base/server/gamelobby.cs:194 "$Game::TeamClients[%newTeam] >= 5.0"`) and the bots-per-client
/// option (`script:base/server/gamelobby.cs:181 "$Game::PlayersPerClient = %value"`). More than five clients
/// on a team, an unknown map, bot or weapon, a clock the lobby does not offer, and two bots per client (not
/// simulated in the MVP, ADR 0011) are refused as errors.
fn match_setup_refuses_what_the_lobby_would() {
    let content = content();
    let world = MissionAreaWorld::new(content.maps["world_1"].mission_area);
    let try_start = |config: crate::setup::MatchConfig, teams: &[u8]| {
        start_match(&content, &world, &config, &setups(teams))
    };

    assert!(try_start(config([1, 2]), &[1, 1, 1, 1, 1, 1]).is_err());
    assert!(try_start(config([1, 2]), &[]).is_err());
    let mut unknown_map = config([1, 2]);

    unknown_map.map_id = "world_99".to_owned();
    assert!(try_start(unknown_map, &[1, 2]).is_err());
    let mut odd_clock = config([1, 2]);

    odd_clock.settings.turn_time_ms = 16_000;
    assert!(try_start(odd_clock, &[1, 2]).is_err());
    // 1 or 2 bots per client are lobby options (`serverCmdSelectNumBotz`, `gamelobby.cs:175`); the ruleset maximum is 2.
    for bots in [0, 3] {
        let mut wrong_bots = config([1, 2]);

        wrong_bots.settings.players_per_client = bots;
        assert!(try_start(wrong_bots, &[1, 2]).is_err());
    }
    let mut bad_bot = setups(&[1, 2]);

    bad_bot[0].bot_def = "Nope".to_owned();
    assert!(start_match(&content, &world, &config([1, 2]), &bad_bot).is_err());
}

/// T-486: selecting the extension through the normal seat setup keeps its authored `PlayerData` and rig.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn bot07_spawns_from_its_selected_class() {
    let content = content();
    let world = MissionAreaWorld::new(content.maps["world_1"].mission_area);
    let mut clients = setups(&[1, 2]);
    "Bot07Shape".clone_into(&mut clients[0].bot_def);
    let (state, _) = start_match(&content, &world, &config([1, 2]), &clients).unwrap();
    let selected = bot(&state, state.clients[0].bots[0]).unwrap();
    assert_eq!(selected.def_id, "Bot07Shape");
    let definition = &content.bots[&selected.def_id];
    assert_eq!(definition.shape_path, "player/bot07/");
    assert_ne!(definition.rig, content.bots["Bot01Shape"].rig);
    assert!(definition.rig.is_some());
}
