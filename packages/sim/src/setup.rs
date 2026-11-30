//! Starting a match: `baseOnMissionLoaded`, `initSpawning` and `onGameRunning`
//! (`script:base/server/game.cs:405 "function baseOnMissionLoaded"`, `:500 "function initSpawning"`, `:384 "function onGameRunning"`).

use std::cmp::Ordering;

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{
    ClientState, CpuDifficulty, MatchLimits, MatchSettings, MatchState, RngState, RunStage,
    Schedules, TurnPhase, TurnState, WindState,
};
use botzin_log::Value;

use crate::error::SimError;
use crate::events::TickEvent;
use crate::respawn::add_player;
use crate::rng::{self, Stream};
use crate::scenario::Scenario;
use crate::score::{check_game_state, round_limit, score_limit};
use crate::tick::Ctx;
use crate::trace;
use crate::turn::{deadline, update_wind};
use crate::world::WorldQuery;

/// The schema version this crate writes into new states.
pub const SCHEMA_VERSION: u32 = 1;

/// The name a client plays under until a lobby supplies one: `$Pref::Player::Name = $Str::MsgPlayerName`
/// (`script:base/client/defaults.cs:5`), sent as the connect argument (`script:base/main.cs:474
/// "%conn.setConnectArgs($LocalClientGUID, $Pref::Player::Name, getVersionNumber())"`) and, offline, used as the
/// avatar's name (`script:base/server/clientConnection.cs:50` and `:74`, where the avatar line carries `%name` as field 2).
/// `MsgPlayerName=Player` (`lang/en-us.lng:247`; `lang/pt-br.lng` has the same value). `HYPOTHESIS`:
/// `strToPlayerName`, an engine function not analysed, leaves it unchanged (it is six plain letters).
pub const DEFAULT_PLAYER_NAME: &str = "Player";

/// `GameConnection::setPlayerName`'s uniqueness rule (`script:base/server/clientConnection.cs:215` to `:223`):
/// a name another client has already takes the suffix `.1`, `.2`, ... until `isNameUnique` accepts it
/// (`:228`, a scan of `ClientGroup`, in connection order). `taken` holds the names of the earlier clients.
#[must_use]
pub fn unique_player_name(taken: &[String], name: &str) -> String {
    if !taken.iter().any(|other| other == name) {
        return name.to_owned();
    }

    // At most `taken.len()` suffixes are taken, so one of the first `taken.len() + 1` is free.
    (1..=taken.len() + 1)
        .map(|suffix| format!("{name}.{suffix}"))
        .find(|candidate| !taken.contains(candidate))
        .unwrap_or_else(|| name.to_owned())
}

/// A client joining the match, in connection order (`ClientGroup` order).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClientSetup {
    /// Client id, unique in the match.
    pub id: u8,
    /// Team, 1 or 2.
    pub team: u8,
    /// The first client, who started the match.
    pub is_admin: bool,
    /// The player's own attributes; the bot adds nothing. Must be a valid allocation
    /// (`Attributes::is_valid_allocation`), or the setup is refused.
    // spec: docs/specs/game/player-attributes.md#validation
    pub base_attributes: Attributes,
    /// Selected bot, a key in `ContentPack.bots`.
    pub bot_def: String,
    /// Enabled items, keys in `ContentPack.weapons` or `ContentPack.drones` (the original's client item table holds
    /// both, `script:base/server/gamelobby.cs:264`).
    pub items: Vec<String>,
    /// A CPU seat's difficulty (ADR 0061): the simulation plays it and rolls its bot, items and attributes at the
    /// start, replacing the three fields above. `None` is a person.
    // spec: docs/specs/game/cpu-players.md#seat
    pub cpu: Option<CpuDifficulty>,
}

/// What the lobby decided.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MatchConfig {
    /// Map key in `ContentPack.maps`.
    pub map_id: String,
    /// Lobby options.
    pub settings: MatchSettings,
    /// The match seed, agreed by the peers before tick 0.
    pub seed: [u32; 2],
}

/// `SimSet::shuffle` (T-005 (e)): not a Fisher–Yates. The engine method (`bin:0x44f910`, registered `bin:0x70581e`
/// as `"shuffle"`, called by `script:base/server/game.cs:437 "%teamSet[\"1\"].shuffle()"`) walks the live list from
/// the front, one `gRandGen.randI() % 3` draw per element (`bin:0x44f930..0x44f939`): `0` moves the element to the
/// back (`reOrder(obj, NULL)`), `2` moves it before the current first element (`reOrder(obj, list[0])`), `1` leaves
/// it. The walking position then advances by one in the *changed* list, so an element moved to the back can be
/// visited again and the one that slid into its place is skipped. `reOrder` is stock (`SimSet::reOrder`,
/// `vendor/Torque-Marble-Blast-Gold/engine/console/simBase.cc:1159`: no move when `obj` is already last or is the
/// target). `docs/research/sim-core.md`, "`SimSet::shuffle`".
///
/// `draw` returns the value of `randI() % 3`; the sim supplies it from the `turnOrder` stream (`HYPOTHESIS`: the
/// original draws from the one global `gRandGen`, which the sim's counter-based streams do not model, so only the
/// distribution of the result matches, not the sequence).
fn shuffle_with<T>(items: &mut [T], mut draw: impl FnMut() -> u8) {
    let mut at = 0;

    while at < items.len() {
        shuffle_step(items, at, draw());
        at += 1;
    }
}

/// One visit of [`shuffle_with`]: the element at `at` with the draw `0..=2` (`reOrder(obj, NULL)` for `0`,
/// `reOrder(obj, list[0])` for `2`, nothing for `1`; `reOrder` does not move an element that is already last, or
/// already the target).
fn shuffle_step<T>(items: &mut [T], at: usize, draw: u8) {
    match draw {
        0 if at + 1 != items.len() => {
            if let Some(tail) = items.get_mut(at..) {
                tail.rotate_left(1);
            }
        }
        2 if at != 0 => {
            if let Some(head) = items.get_mut(..=at) {
                head.rotate_right(1);
            }
        }
        _ => {}
    }
}

/// [`shuffle_with`] over the `turnOrder` stream: `randI() % 3` as a draw of `0..=2`.
fn shuffle<T>(rng_state: &mut RngState, items: &mut [T]) {
    shuffle_with(items, || {
        u8::try_from(rng::range(rng_state, Stream::TurnOrder, 0, 2)).unwrap_or(1)
    });
}

/// `serverCmdSelectNumBotz`'s clamp (`script:base/server/gamelobby.cs:175 "if (%value > 2.0)"`, `:176 "%value = 1"`,
/// `:178 "if (%value < 1.0)"`, `:179 "%value = 2"`): the lobby's `+` and `-` buttons send `NumBotz + dir`
/// (`script:base/client/gamelobby.cs:97`), so one above 2 wraps to 1 and one below 1 wraps to 2. A fraction between 1
/// and 2 is stored as is, and every `%i < $Game::PlayersPerClient` loop then counts its ceiling (2); that ceiling is
/// the result. `NaN` cannot come from the console and reads as 1 here. The gate (admin, `$Server::onLobby`) belongs
/// to the lobby, not to the rule.
#[must_use]
pub fn select_num_botz(value: f64) -> u8 {
    if value > 2.0 {
        return 1;
    }

    match value.partial_cmp(&1.0) {
        Some(Ordering::Equal) | None => 1,
        Some(_) => 2,
    }
}

/// `getBestTeam` (`script:base/server/gamelobby.cs:303`): the team with fewer clients, a coin flip when equal.
pub(crate) fn best_team(rng_state: &mut RngState, counts: [usize; 2]) -> u8 {
    let [first, second] = counts;

    match first.cmp(&second) {
        Ordering::Greater => 2,
        Ordering::Less => 1,
        Ordering::Equal => {
            u8::try_from(rng::range(rng_state, Stream::TurnOrder, 1, 2)).unwrap_or(1)
        }
    }
}

/// `baseOnMissionLoaded`: splits the clients by team, shuffles each team, then alternates teams starting from
/// the better-balanced one (`script:base/server/game.cs:437` to `:456`).
fn build_playing_order(rng_state: &mut RngState, clients: &[ClientSetup]) -> Vec<u8> {
    let mut team_sets: [Vec<u8>; 2] = [Vec::new(), Vec::new()];

    for client in clients {
        if let Some(set) = team_sets.get_mut(usize::from(client.team).saturating_sub(1)) {
            set.push(client.id);
        }
    }
    let counts = [
        team_sets.first().map_or(0, Vec::len),
        team_sets.get(1).map_or(0, Vec::len),
    ];

    for set in &mut team_sets {
        shuffle(rng_state, set);
    }
    let mut current = best_team(rng_state, counts);
    let mut taken = [0_usize; 2];
    let mut playing_order = Vec::with_capacity(clients.len());

    while playing_order.len() < clients.len() {
        let slot = usize::from(current).saturating_sub(1);
        let used = taken.get(slot).copied().unwrap_or(0);
        let next = team_sets.get(slot).and_then(|set| set.get(used));

        if let Some(id) = next {
            playing_order.push(*id);
            if let Some(count) = taken.get_mut(slot) {
                *count += 1;
            }
        }
        current = if current == 1 { 2 } else { 1 };
    }
    playing_order
}

/// Rebuilds the mission's client order using fixed lobby-sized scratch, without allocating during a tick.
pub(crate) fn restart_playing_order(state: &mut MatchState) {
    // The lobby admits at most five clients on each of the two teams (validate).
    let mut teams = [[0_u8; 10]; 2];
    let mut counts = [0_usize; 2];
    for client in state.clients.iter().filter(|client| client.connected) {
        let slot = usize::from(client.team.saturating_sub(1));
        if let (Some(team), Some(count)) = (teams.get_mut(slot), counts.get_mut(slot))
            && let Some(entry) = team.get_mut(*count)
        {
            *entry = client.id;
            *count += 1;
        }
    }
    for (team, count) in teams.iter_mut().zip(counts) {
        if let Some(entries) = team.get_mut(..count) {
            shuffle(&mut state.rng, entries);
        }
    }
    let mut current = best_team(&mut state.rng, counts);
    let mut taken = [0_usize; 2];
    state.playing_order.clear();
    while state.playing_order.len() < counts[0] + counts[1] {
        let slot = usize::from(current - 1);
        if let (Some(used), Some(count), Some(team)) =
            (taken.get_mut(slot), counts.get(slot), teams.get(slot))
            && *used < *count
            && let Some(id) = team.get(*used)
        {
            state.playing_order.push(*id);
            *used += 1;
        }
        current = if current == 1 { 2 } else { 1 };
    }
}

/// The team-size gate of `isLobbyAllReady`: with more than one client the lobby refuses to start while the two teams
/// differ in size (`script:base/server/gamelobby.cs:336 "$Game::TeamClients[\"1\"] != $Game::TeamClients[\"2\"]"`).
/// It holds only under `isSecureBuild()`; `HYPOTHESIS`: the shipped game is a secure build (it loads `.dso` only,
/// `script:base/server/missionLoad.cs:52 "$missionCRC = getFileCRC(%file @ \".dso\")"`). It is a lobby rule, not a match
/// rule: [`start_match`] accepts uneven teams, because clients can leave mid-match and the other rules (`getBestTeam`,
/// the limits for odd client counts) are defined for them. The future lobby calls this before it starts a match.
#[must_use]
pub fn lobby_teams_are_even(content: &ContentPack, clients: &[ClientSetup]) -> bool {
    if !content.ruleset.teams.require_equal_size || clients.len() < 2 {
        return true;
    }

    clients.iter().filter(|client| client.team == 1).count()
        == clients.iter().filter(|client| client.team == 2).count()
}

/// Checks the lobby rules a match start depends on.
fn validate(
    content: &ContentPack,
    config: &MatchConfig,
    clients: &[ClientSetup],
) -> Result<(), SimError> {
    let rules = &content.ruleset;

    if !content.maps.contains_key(&config.map_id) {
        return Err(SimError::UnknownMap(config.map_id.clone()));
    }
    if clients.is_empty() {
        return Err(SimError::Setup("a match needs at least one client"));
    }
    // `serverCmdSelectNumBotz` accepts 1 or 2 (`script:base/server/gamelobby.cs:175`..`:181`).
    if config.settings.players_per_client < 1
        || config.settings.players_per_client > rules.players_per_client.max
    {
        return Err(SimError::Setup(
            "playersPerClient is not between 1 and the ruleset maximum",
        ));
    }
    // `$Server::MissionType` is a room 1 to 3 (`script:base/client/ui/mainMenuGui.gui:30,47,64`); the G2 room is 888 (base/main.cs:5).
    if !crate::aim::is_room(config.settings.mission_type) {
        return Err(SimError::Setup(
            "missionType is not a room (1, 2, 3 or 888)",
        ));
    }
    if !rules
        .turn_time
        .options_ms
        .contains(&config.settings.turn_time_ms)
    {
        return Err(SimError::Setup("turnTimeMs is not a lobby option"));
    }
    if rules.tick_ms == 0 {
        return Err(SimError::Setup("tickMs must be positive"));
    }
    for (index, client) in clients.iter().enumerate() {
        if client.team < 1 || client.team > rules.teams.count {
            return Err(SimError::Setup("a client's team is out of range"));
        }
        if clients
            .iter()
            .take(index)
            .any(|other| other.id == client.id)
        {
            return Err(SimError::Setup("client ids must be unique"));
        }
        if !content.bots.contains_key(&client.bot_def) {
            return Err(SimError::UnknownBot(client.bot_def.clone()));
        }
        // spec: docs/specs/game/player-attributes.md#validation
        if !client.base_attributes.is_valid_allocation() {
            return Err(SimError::Setup(
                "a client's attributes are not a valid allocation",
            ));
        }
        for item in &client.items {
            if !content.is_equipment(item) {
                return Err(SimError::UnknownEquipment(item.clone()));
            }
        }
    }
    for team in 1..=rules.teams.count {
        let size = clients.iter().filter(|client| client.team == team).count();

        if size > usize::from(rules.teams.max_clients_per_team) {
            return Err(SimError::Setup(
                "a team has more clients than the lobby allows",
            ));
        }
    }
    Ok(())
}

/// The clients as the server keeps them after reading each profile: only the bots and items of `$Server::Generation`
/// stay (`script:base/server/clientConnection.cs:116 "if ($Server::Generation == 0.0 || %item.generation ==
/// $Server::Generation)"`, the generation of the room, [`crate::aim::server_generation`]). Dropped items are not an
/// error, as in the original. A client whose selected bot is dropped has no bot type to play (`HYPOTHESIS`: the original
/// leaves `numBotTypes` 0 and the match cannot start for it), so that setup is refused.
///
/// A CPU seat is not filtered: its loadout was rolled for the room by its difficulty's rule, which keeps a Novice or
/// Advanced seat at generation 1 in every room (owner, 2026-11-30; not a rule of the original, which has no CPU).
fn generation_filtered(
    content: &ContentPack,
    config: &MatchConfig,
    clients: &[ClientSetup],
) -> Result<Vec<ClientSetup>, SimError> {
    let generation = crate::aim::server_generation(config.settings.mission_type);
    let allowed = |item_generation: u8| generation == 0 || item_generation == generation;

    clients
        .iter()
        .map(|client| {
            let bot = content
                .bots
                .get(&client.bot_def)
                .ok_or_else(|| SimError::UnknownBot(client.bot_def.clone()))?;

            // spec: docs/specs/game/cpu-players.md#loadout
            if client.cpu.is_some() {
                return Ok(client.clone());
            }
            if !allowed(bot.generation) {
                return Err(SimError::Setup(
                    "a client's bot is not of the room's generation",
                ));
            }
            let mut kept = client.clone();

            kept.items
                .retain(|item| content.equipment_generation(item).is_some_and(allowed));
            Ok(kept)
        })
        .collect()
}

/// The state at mission load: lobby stage, no bots yet, limits computed from the client count
/// (`script:base/server/game.cs:471` to `:491`).
fn initial_state(
    content: &ContentPack,
    config: &MatchConfig,
    clients: &[ClientSetup],
    rng_state: RngState,
    playing_order: Vec<u8>,
    requested_names: &[String],
) -> Result<MatchState, SimError> {
    let rules = &content.ruleset;
    let map = content
        .maps
        .get(&config.map_id)
        .ok_or_else(|| SimError::UnknownMap(config.map_id.clone()))?;
    let initial_num_clients =
        u8::try_from(clients.len()).map_err(|_| SimError::Setup("too many clients"))?;
    let spheres = map.spawns.len();
    let mut names: Vec<String> = Vec::with_capacity(clients.len());

    for index in 0..clients.len() {
        let requested = requested_names
            .get(index)
            .map_or(DEFAULT_PLAYER_NAME, String::as_str);

        names.push(unique_player_name(&names, requested));
    }
    Ok(MatchState {
        schema_version: SCHEMA_VERSION,
        content_version: content.content_version.clone(),
        map_id: config.map_id.clone(),
        tick: 0,
        rng: rng_state,
        settings: config.settings,
        run_stage: RunStage::Lobby,
        turn: TurnState {
            phase: TurnPhase::Pending,
            turn_num: 0,
            round_num: 0,
            turn_client: None,
            fire_client: None,
            followed_projectile: None,
            spectated_bot: None,
            verdict_player_client: None,
            clock_warning_sent: false,
        },
        schedules: Schedules {
            start_turn: None,
            end_turn: None,
            misc: None,
            next_turn: None,
            wind_change: None,
            end_mission: None,
        },
        limits: MatchLimits {
            initial_num_clients,
            score_limit: score_limit(&rules.limits, clients.len()),
            round_limit: round_limit(content, config.settings.turn_time_ms, clients.len()),
        },
        team_mix: false,
        winner_team: None,
        wind: WindState {
            direction: [0.0; 3],
            speed: 0,
        },
        playing_order,
        clients: clients
            .iter()
            .zip(names)
            .map(|(setup, name_base)| ClientState {
                id: setup.id,
                name_base,
                team: setup.team,
                is_admin: setup.is_admin,
                connected: true,
                ready: true,
                base_attributes: setup.base_attributes,
                bot_def: setup.bot_def.clone(),
                items: setup.items.clone(),
                score: 0,
                kills: 0,
                num_spawns: 0,
                spawn_history: vec![0; spheres],
                bots: Vec::with_capacity(usize::from(config.settings.players_per_client)),
                parked_bots: Vec::with_capacity(usize::from(config.settings.players_per_client)),
                player: None,
                player_num: 0,
            })
            .collect(),
        spawn_use: vec![0; spheres],
        bots: Vec::new(),
        projectiles: Vec::new(),
        items: Vec::with_capacity(
            usize::try_from(content.field_items.max_items).unwrap_or_default(),
        ),
        walls: Vec::new(),
        next_entity_id: 1,
        scenario_wind: None,
        loop_turn_client: None,
        cpus: Vec::new(),
    })
}

/// Starts a match at tick 0: builds `PlayingClients`, the limits and the team mix, spawns every client's bot,
/// rolls the wind and arms the first `nextTurn` after `delaysMs.start` (phase `Pending`).
///
/// # Errors
///
/// [`SimError`] when the setup breaks a lobby rule or names content that does not exist.
pub fn start_match(
    content: &ContentPack,
    world: &dyn WorldQuery,
    config: &MatchConfig,
    clients: &[ClientSetup],
) -> Result<(MatchState, Vec<TickEvent>), SimError> {
    start_match_with(content, world, config, clients, None)
}

/// [`start_match`] with a dev scenario (T-164, [`crate::scenario`]): the ported start runs first, then the scenario's
/// values replace what it produced. With `None` this is [`start_match`].
///
/// # Errors
///
/// [`SimError`] when the setup breaks a lobby rule, names content that does not exist or the scenario is refused.
pub fn start_match_with(
    content: &ContentPack,
    world: &dyn WorldQuery,
    config: &MatchConfig,
    clients: &[ClientSetup],
    scenario: Option<&Scenario>,
) -> Result<(MatchState, Vec<TickEvent>), SimError> {
    start_match_named(content, world, config, clients, &[], scenario)
}

/// The longest player name a room supplies, in characters: the directory's nickname bound
/// (`packages/classic-directory/src/directory.ts`, `label(fields.nickname, 32)`).
pub const MAX_PLAYER_NAME_CHARS: usize = 32;

/// Checks the names a room supplies: none, or one per client, each non-empty, trimmed, at most
/// [`MAX_PLAYER_NAME_CHARS`] characters and free of control characters.
fn validate_names(clients: &[ClientSetup], names: &[String]) -> Result<(), SimError> {
    if names.is_empty() {
        return Ok(());
    }
    if names.len() != clients.len() {
        return Err(SimError::Setup("player names must name every client"));
    }
    if names.iter().any(|name| {
        name.is_empty()
            || name.trim() != name
            || name.chars().count() > MAX_PLAYER_NAME_CHARS
            || name.chars().any(char::is_control)
    }) {
        return Err(SimError::Setup("a player name is not a room nickname"));
    }
    Ok(())
}

/// [`start_match_with`] where a room names its players: `names` holds one per client, in connection order, and stands
/// in for the connect argument `$Pref::Player::Name` ([`DEFAULT_PLAYER_NAME`]) each client would send; the server's
/// uniqueness rule ([`unique_player_name`]) still applies. Empty `names` is [`start_match_with`].
///
/// # Errors
///
/// [`SimError`] when the setup breaks a lobby rule, names content that does not exist, the scenario is refused or a
/// name is not a room nickname.
pub fn start_match_named(
    content: &ContentPack,
    world: &dyn WorldQuery,
    config: &MatchConfig,
    clients: &[ClientSetup],
    names: &[String],
    scenario: Option<&Scenario>,
) -> Result<(MatchState, Vec<TickEvent>), SimError> {
    validate_names(clients, names)?;
    let seeded;
    let config = match scenario.and_then(|scenario| scenario.seed) {
        Some(seed) => {
            seeded = MatchConfig {
                seed,
                ..config.clone()
            };
            &seeded
        }
        None => config,
    };

    // The CPU seats' loadouts, rolled before the lobby rules check them (ADR 0061, Decision 7).
    let rolled;
    let clients = if clients.iter().any(|client| client.cpu.is_some()) {
        rolled = crate::cpu::loadout::apply(
            content,
            config.seed,
            crate::aim::server_generation(config.settings.mission_type),
            clients,
        )?
        .0;
        &rolled[..]
    } else {
        clients
    };

    validate(content, config, clients)?;
    if let Some(scenario) = scenario {
        let ids: Vec<u8> = clients.iter().map(|client| client.id).collect();

        scenario.validate(&ids)?;
    }
    let clients = &generation_filtered(content, config, clients)?;
    let rules = &content.ruleset;
    let mut rng_state = RngState {
        seed: config.seed,
        wind: 0,
        spawn: 0,
        turn_order: 0,
        team_mix: 0,
        verdict: 0,
        items: 0,
    };

    let playing_order = build_playing_order(&mut rng_state, clients);
    let mut state = initial_state(content, config, clients, rng_state, playing_order, names)?;

    state.cpus = crate::cpu::seats(clients);
    let mut ctx = Ctx::new(content, world, 0);

    // `initSpawning`: roll the team mix, then spawn each playing client's bots
    // (`script:base/server/game.cs:508 "$Game::TeamMix = getRandom(\"0\", \"100\") > 50.0"`).
    let roll = rng::range(&mut state.rng, Stream::TeamMix, 0, 100);

    state.team_mix = roll > i64::from(rules.spawn.team_mix_threshold);
    // `clientSpawn`: `for (%i = 0; %i < $Game::PlayersPerClient; %i++) %client.addPlayer()`
    // (`script:base/server/game.cs:537`).
    for id in state.playing_order.clone() {
        for _ in 0..config.settings.players_per_client {
            add_player(&mut state, &mut ctx, 0, id)?;
        }
    }
    // `checkAllReady` then `onGameRunning`: the stage becomes running, the wind is rolled, the counters are
    // zeroed, `TurnClient` is the last client and `nextTurn` is armed (`game.cs:389` to `:396`).
    state.run_stage = RunStage::Running;
    // A scenario's wind is in force from here, so the first `updateWind` already reads it (T-164).
    if let Some(scenario) = scenario {
        crate::scenario::apply(scenario, content, world, &mut state)?;
    }
    update_wind(&mut state, &mut ctx, 0)?;
    state.turn.turn_client = u8::try_from(state.playing_order.len().saturating_sub(1)).ok();
    // The scenario's first turn replaces the ported one after it (T-164).
    if let Some(scenario) = scenario {
        crate::scenario::apply_turn(scenario, &mut state)?;
    }
    state.schedules.next_turn = Some(deadline(0, rules.delays_ms.start)?);
    check_game_state(&mut state, &mut ctx, 0)?;
    trace::info("sim.match", 0, "started", || {
        vec![
            (
                "clients",
                Value::from(u32::from(state.limits.initial_num_clients)),
            ),
            ("scoreLimit", Value::from(state.limits.score_limit)),
            ("roundLimit", Value::from(state.limits.round_limit)),
        ]
    });
    Ok((state, ctx.into_events()))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{shuffle_step, shuffle_with};

    /// Every order the walk can produce for `0..n`, with the number of the `3^n` equally likely draw sequences (one
    /// draw per visited position, the walk visits exactly `n` positions) that give it.
    fn outcomes(n: u8) -> BTreeMap<Vec<u8>, u64> {
        fn walk(items: Vec<u8>, at: usize, counts: &mut BTreeMap<Vec<u8>, u64>) {
            if at >= items.len() {
                *counts.entry(items).or_insert(0) += 1;
                return;
            }
            for draw in 0..3_u8 {
                let mut next = items.clone();

                shuffle_step(&mut next, at, draw);
                walk(next, at + 1, counts);
            }
        }
        let mut counts = BTreeMap::new();

        walk((0..n).collect(), 0, &mut counts);
        counts
    }

    /// `SimSet::shuffle` is not uniform (T-005 (e), `bin:0x44f910`): two elements give `[0, 1]` 5/9 and `[1, 0]`
    /// 4/9, three give 5/27, 5/27, 8/27, 2/27, 2/27, 5/27, four reach 21 of 24 orders; the loop draws once per
    /// position and agrees with the per-position enumeration for every draw sequence.
    #[test]
    fn engine_shuffle_distribution() {
        let two = outcomes(2);

        assert_eq!(two.values().sum::<u64>(), 9);
        assert_eq!(two.get(&vec![0, 1]), Some(&5));
        assert_eq!(two.get(&vec![1, 0]), Some(&4));
        let three = outcomes(3);

        assert_eq!(three.values().sum::<u64>(), 27);
        let expected = [
            (vec![0, 1, 2], 5),
            (vec![0, 2, 1], 5),
            (vec![1, 0, 2], 8),
            (vec![1, 2, 0], 2),
            (vec![2, 0, 1], 2),
            (vec![2, 1, 0], 5),
        ];

        for (order, weight) in expected {
            assert_eq!(three.get(&order), Some(&weight), "{order:?}");
        }
        assert_eq!(outcomes(4).len(), 21);
        let mut from_loop: BTreeMap<Vec<u8>, u64> = BTreeMap::new();

        for code in 0..27_u8 {
            let draws = [code % 3, code / 3 % 3, code / 9];
            let mut used = 0;
            let mut items = vec![0_u8, 1, 2];

            shuffle_with(&mut items, || {
                let draw = draws.get(used).copied().unwrap_or(1);

                used += 1;
                draw
            });
            assert_eq!(used, 3, "one draw per position");
            *from_loop.entry(items).or_insert(0) += 1;
        }
        assert_eq!(from_loop, three);
    }

    /// One element: one draw, no change (the engine draws once even for `n = 1`).
    #[test]
    fn single_element_draws_once() {
        let mut items = vec![7_u8];
        let mut draws = 0;

        shuffle_with(&mut items, || {
            draws += 1;
            0
        });
        assert_eq!((items, draws), (vec![7], 1));
    }
}
