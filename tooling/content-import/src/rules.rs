//! The match rules (`Ruleset`), read from the server scripts and the executable.
//!
//! Each value is found by a chain of anchors in the function that holds it, so the text of the value is
//! never typed here. Anchors name the code around the value (`%dmgClient.incScore(`), and the line the value
//! was read from goes into [`crate::Imported::facts`].

use botzin_game_schema::content::{
    AimRules, Delays, GameType, HazardRules, LimitRules, PlayersPerClientRule, RadiusDamageRules,
    RespawnMode, RespawnRules, RoundLimitRule, Ruleset, ScoreRules, ShotRules, SpawnRules,
    TeamRules, TurnTimeRule, WindRules,
};

use crate::Importer;
use crate::convert::{flag, int, to_f32};
use crate::error::ImportError;
use crate::exe::Exe;
use crate::script::Found;

/// `base/server/game.cs`: the turn loop, spawning, score and wind.
const GAME: &str = "base/server/game.cs";
/// `base/server/gamelobby.cs`: lobby options.
const LOBBY: &str = "base/server/gamelobby.cs";
/// `base/server/player.cs`: death timing.
const PLAYER: &str = "base/server/player.cs";
/// `base/server/clientConnection.cs`: attributes.
const CLIENT: &str = "base/server/clientConnection.cs";
/// `base/server/radiusDamage.cs`: explosion falloff.
const RADIUS: &str = "base/server/radiusDamage.cs";
/// `base/server/weapon.cs`: shot hand-off.
const WEAPON: &str = "base/server/weapon.cs";
/// `base/server/fxdata.cs`: the kill trigger.
const FXDATA: &str = "base/server/fxdata.cs";

/// `dt` of the image update, an `f32` at `bin:0x72132c` (`research/physics.md`).
const TICK_F32: u32 = 0x0072_132c;
/// `dt` of the projectile tick, an `f64` at `bin:0x721020`.
const TICK_F64: u32 = 0x0072_1020;
/// Gravity of the projectile tick, an `f64` at `bin:0x7228a8`.
const GRAVITY_F64: u32 = 0x0072_28a8;

/// Why `requireEqualSize` holds: the script gates the start on equal teams when `isSecureBuild()`, which the
/// shipping executable always answers true (`script:` in `research/game-rules.md`, `bin:0x495d60`).
const SECURE_BUILD: &str = "isSecureBuild() is constant true in the shipping executable (bin:0x495d60, research/scripts.md T-020)";
/// Why `assumedCoverage` is 1: `calcExplosionCoverage` is engine code, not recovered.
const COVERAGE: &str = "HYPOTHESIS (T-038): calcExplosionCoverage is engine code; coverage is assumed to be 1 inside the radius";

/// Reads the whole ruleset.
///
/// # Errors
///
/// If any rule cannot be found where the original keeps it.
pub fn ruleset(imp: &mut Importer<'_>) -> Result<Ruleset, ImportError> {
    let (tick_ms, gravity) = tick_and_gravity(imp)?;
    Ok(Ruleset {
        tick_ms,
        gravity,
        game_type: game_type(imp)?,
        delays_ms: delays(imp)?,
        clock_warning_lead_ms: clock_warning(imp)?,
        turn_time: turn_time(imp)?,
        players_per_client: players_per_client(imp)?,
        teams: teams(imp)?,
        score: score(imp)?,
        limits: limits(imp)?,
        stat_scale: stat_scale(imp)?,
        respawn: respawn(imp)?,
        spawn: spawn(imp)?,
        hazards: hazards(imp)?,
        radius_damage: radius_damage(imp)?,
        wind: wind(imp)?,
        aim: aim(imp)?,
        shot: shot(imp)?,
    })
}

/// The fixed tick in milliseconds and the gravity, from the executable.
fn tick_and_gravity(imp: &mut Importer<'_>) -> Result<(u32, f32), ImportError> {
    let exe = Exe::parse(&imp.sources.exe)?;
    let image_dt = f64::from(exe.f32_at(TICK_F32)?);
    let projectile_dt = exe.f64_at(TICK_F64)?;
    if (image_dt - projectile_dt).abs() > 1e-6 {
        return Err(ImportError::Inconsistent(format!(
            "image dt {image_dt} and projectile dt {projectile_dt} differ"
        )));
    }
    let path = String::from("bin");
    let ms = int(&Found {
        value: (projectile_dt * 1000.0).round(),
        path,
        line: 0,
    })?;
    imp.record_binary("/ruleset/tickMs", TICK_F32);
    imp.record_binary("/ruleset/tickMs", TICK_F64);
    imp.record_binary("/ruleset/gravity", GRAVITY_F64);
    Ok((ms, to_f32(exe.f64_at(GRAVITY_F64)?)))
}

/// `$Game::GameType`.
fn game_type(imp: &mut Importer<'_>) -> Result<GameType, ImportError> {
    let at = imp.file(GAME)?.after("\n$Game::GameType = ")?;
    let found = imp.quoted("/ruleset/gameType", at)?;
    match found.value.as_str() {
        "DeathMatch" => Ok(GameType::DeathMatch),
        other => Err(ImportError::Inconsistent(format!(
            "game type `{other}` is not one the schema knows"
        ))),
    }
}

/// The four fixed delays, top-level globals of `game.cs`.
fn delays(imp: &mut Importer<'_>) -> Result<Delays, ImportError> {
    let mut read = |name: &str, pointer: &str| -> Result<u32, ImportError> {
        let at = imp.file(GAME)?.after(&format!("\n$Game::{name} = "))?;
        int(&imp.number(pointer, at)?)
    };
    Ok(Delays {
        start: read("StartDelay", "/ruleset/delaysMs/start")?,
        turn_start: read("TurnStartDelay", "/ruleset/delaysMs/turnStart")?,
        turn_end: read("TurnEndDelay", "/ruleset/delaysMs/turnEnd")?,
        end: read("EndDelay", "/ruleset/delaysMs/end")?,
    })
}

/// How long before the turn clock ends the clients are warned.
fn clock_warning(imp: &mut Importer<'_>) -> Result<u32, ImportError> {
    let at = imp
        .function(GAME, "nextTurn")?
        .after("$Game::MiscSchedule = schedule(%delay - ")?;
    int(&imp.number("/ruleset/clockWarningLeadMs", at)?)
}

/// The turn-clock option: default and the values `(pos + a) * b` gives for the positions the lobby accepts.
fn turn_time(imp: &mut Importer<'_>) -> Result<TurnTimeRule, ImportError> {
    let lobby = imp.function(LOBBY, "initServerGameLobby")?;
    let default = imp.number(
        "/ruleset/turnTime/defaultMs",
        lobby.after("$Game::TurnTime = ")?,
    )?;
    let select = imp.function(LOBBY, "serverCmdSelectTurnTime")?;
    let first: i64 = int(&imp.number(
        "/ruleset/turnTime/optionsMs",
        select.after("if (%value < ")?,
    )?)?;
    let last: i64 = int(&imp.number(
        "/ruleset/turnTime/optionsMs",
        select.after("if (%value > ")?,
    )?)?;
    let unit = imp.number(
        "/ruleset/turnTime/optionsMs",
        select.after("$Game::TurnTime = getTurnTimeByPos($Game::TurnTimePos) * ")?,
    )?;
    let formula = imp.function(LOBBY, "getTurnTimeByPos")?;
    let offset = imp.number(
        "/ruleset/turnTime/optionsMs",
        formula.after("return (%pos + ")?,
    )?;
    let factor = imp.number("/ruleset/turnTime/optionsMs", formula.after(") * ")?)?;
    let mut options_ms = Vec::new();
    for pos in first..=last {
        let position = f64::from(i32::try_from(pos).map_err(|_| {
            ImportError::Inconsistent(format!("turn-time position {pos} is out of range"))
        })?);
        let millis = unit
            .clone()
            .map(|u| ((position + offset.value) * factor.value * u).round());
        options_ms.push(int(&millis)?);
    }
    Ok(TurnTimeRule {
        default_ms: int(&default)?,
        options_ms,
    })
}

/// The bots-per-client option.
fn players_per_client(imp: &mut Importer<'_>) -> Result<PlayersPerClientRule, ImportError> {
    let default = imp.number(
        "/ruleset/playersPerClient/default",
        imp.function(LOBBY, "initServerGameLobby")?
            .after("$Game::PlayersPerClient = ")?,
    )?;
    let max = imp.number(
        "/ruleset/playersPerClient/max",
        imp.function(LOBBY, "serverCmdSelectNumBotz")?
            .after("if (%value > ")?,
    )?;
    Ok(PlayersPerClientRule {
        default: int(&default)?,
        max: int(&max)?,
    })
}

/// Team count, the per-team client cap and the equal-size start rule.
fn teams(imp: &mut Importer<'_>) -> Result<TeamRules, ImportError> {
    let lobby = imp.function(LOBBY, "initServerGameLobby")?;
    let mut count = 0_u8;
    while let Ok(at) = lobby.after(&format!("$Game::TeamClients[\"{}\"] = ", count + 1)) {
        let found = at.number()?;
        imp.record("/ruleset/teams/count", &found);
        count += 1;
    }
    let cap = imp.number(
        "/ruleset/teams/maxClientsPerTeam",
        imp.function(LOBBY, "serverCmdChangeTeam")?
            .after("$Game::TeamClients[%newTeam] >= ")?,
    )?;
    let gate = imp
        .file(LOBBY)?
        .after("isSecureBuild() && $Game::TeamClients[\"1\"] != $Game::TeamClients[\"2\"]")?;
    imp.record(
        "/ruleset/teams/requireEqualSize",
        &Found {
            value: (),
            path: gate.path().to_owned(),
            line: gate.line(),
        },
    );
    imp.record_constant("/ruleset/teams/requireEqualSize", SECURE_BUILD);
    Ok(TeamRules {
        count,
        max_clients_per_team: int(&cap)?,
        require_equal_size: true,
    })
}

/// Score deltas of `GameConnection::onDeath`, found by walking its branches in order.
fn score(imp: &mut Importer<'_>) -> Result<ScoreRules, ImportError> {
    let death = imp.function(GAME, "GameConnection::onDeath")?;
    let killer = death.after_all(&[
        "isObject(%dmgClient) && %dmgClient != %this",
        "%dmgClient.team == %this.team",
    ])?;
    let team_kill = killer.after("incScore(")?;
    let enemy_kill = team_kill.after("%dmgClient.incScore(")?;
    let victim = enemy_kill.after("%this.incScore(")?;
    let suicide = death.after_all(&["\" self killed\"", "%this.incScore("])?;
    Ok(ScoreRules {
        kill_enemy: int(&imp.number("/ruleset/score/killEnemy", enemy_kill)?)?,
        killed_by_enemy: int(&imp.number("/ruleset/score/killedByEnemy", victim)?)?,
        team_kill: int(&imp.number("/ruleset/score/teamKill", team_kill)?)?,
        self_kill: int(&imp.number("/ruleset/score/selfKill", suicide)?)?,
    })
}

/// Score limits by client count and the round-limit formula (`baseOnMissionLoaded`).
fn limits(imp: &mut Importer<'_>) -> Result<LimitRules, ImportError> {
    let loaded = imp.function(GAME, "baseOnMissionLoaded")?;
    let mut by_clients = Vec::new();
    let mut last = String::new();
    loop {
        let anchor = format!(
            "$Game::InitialNumClients == {}.0) $Game::ScoreLimit = ",
            by_clients.len() + 1
        );
        let Ok(at) = loaded.after(&anchor) else { break };
        let pointer = format!("/ruleset/limits/scoreLimitByClients/{}", by_clients.len());
        by_clients.push(int(&imp.number(&pointer, at)?)?);
        last = anchor;
    }
    let fallback = imp.number(
        "/ruleset/limits/scoreLimitDefault",
        loaded.after(&last)?.after("$Game::ScoreLimit = ")?,
    )?;
    let base = "/ruleset/limits/roundLimit";
    let base_delay = imp.number(
        &format!("{base}/baseDelayMs"),
        loaded.after("%avgTurnDelay = (")?,
    )?;
    let delay_scale = imp.number(
        &format!("{base}/baseDelayScale"),
        loaded.after("$Game::TurnEndDelay) * ")?,
    )?;
    let clock_scale = imp.number(
        &format!("{base}/turnTimeScale"),
        loaded.after("%avgTurnDelay += $Game::TurnTime * ")?,
    )?;
    let seconds = imp.number(
        &format!("{base}/matchMs"),
        loaded.after("$Game::RoundLimit = mFloor(")?,
    )?;
    let unit = imp.number(
        &format!("{base}/matchMs"),
        loaded.after("%avgTurnDelay /= ")?,
    )?;
    Ok(LimitRules {
        score_limit_by_clients: by_clients,
        score_limit_default: int(&fallback)?,
        round_limit: RoundLimitRule {
            match_ms: int(&seconds.map(|s| s * unit.value))?,
            base_delay_ms: int(&base_delay)?,
            base_delay_scale: to_f32(delay_scale.value),
            turn_time_scale: to_f32(clock_scale.value),
        },
    })
}

/// The divisor of `STMod`, `DXMod`, `IQMod` and `HTMod`; all four must agree.
fn stat_scale(imp: &mut Importer<'_>) -> Result<f32, ImportError> {
    let attribs = imp.function(CLIENT, "GameConnection::calculateAttribs")?;
    let mut scales = Vec::new();
    for stat in ["ST", "DX", "IQ", "HT"] {
        let at = attribs.after(&format!("%client.{stat}Mod = %client.{stat} / "))?;
        scales.push(imp.number("/ruleset/statScale", at)?.value);
    }
    match scales.split_first() {
        Some((first, rest)) if rest.iter().all(|other| other.to_bits() == first.to_bits()) => {
            Ok(to_f32(*first))
        }
        _ => Err(ImportError::Inconsistent(format!(
            "attribute scales differ: {scales:?}"
        ))),
    }
}

/// Death, removal and respawn timing.
fn respawn(imp: &mut Importer<'_>) -> Result<RespawnRules, ImportError> {
    let mode_at = imp.file(GAME)?.after("\n$Game::RespawnMode = ")?;
    let mode = imp.quoted("/ruleset/respawn/mode", mode_at)?;
    let mode = match mode.value.as_str() {
        "Hide" => RespawnMode::Hide,
        other => {
            return Err(ImportError::Inconsistent(format!(
                "respawn mode `{other}` is not one the schema knows"
            )));
        }
    };
    let disabled = imp.function(PLAYER, "Armor::onDisabled")?;
    let destroyed = imp.number(
        "/ruleset/respawn/destroyedAfterMs",
        disabled.after_all(&["if (%explode) {", "%obj.schedule(\""])?,
    )?;
    let removed = imp.number(
        "/ruleset/respawn/removeAfterMs",
        disabled.after_all(&["$Game::RespawnMode $= \"Remove\"", "%this.schedule(\""])?,
    )?;
    let fade = imp.number(
        "/ruleset/respawn/fadeInMs",
        imp.function(GAME, "GameConnection::addPlayer")?
            .after_all(&["$Game::RespawnMode $= \"Hide\"", "%player.startFade(\""])?,
    )?;
    Ok(RespawnRules {
        mode,
        destroyed_after_ms: int(&destroyed)?,
        remove_after_ms: int(&removed)?,
        fade_in_ms: int(&fade)?,
    })
}

/// Spawn-point scoring, placement and fall-back.
fn spawn(imp: &mut Importer<'_>) -> Result<SpawnRules, ImportError> {
    let pick = imp.function(GAME, "GameConnection::pickSpawnPoint")?;
    let client = imp.number(
        "/ruleset/spawn/clientWeight",
        pick.after("%spawn.tmpNumCLSpawns[%this] / %this.numSpawns) * ")?,
    )?;
    let global = imp.number(
        "/ruleset/spawn/globalWeight",
        pick.after("%spawn.tmpSpawnCount / $Game::NumSpawns) * ")?,
    )?;
    let tie = imp.number(
        "/ruleset/spawn/tieBreakThreshold",
        pick.after_all(&["mAbs(%score - %bestScore) < ", "getRandom(\"100\") > "])?,
    )?;
    let fallback = pick
        .after_all(&["Missing spawn points group", "return "])?
        .quoted()?;
    imp.record("/ruleset/spawn/fallbackPosition", &fallback);
    let position = crate::script::numbers(&fallback.value, 7).ok_or_else(|| {
        ImportError::Inconsistent(format!(
            "fall-back transform `{}` is not 7 numbers",
            fallback.value
        ))
    })?;
    let terrain = imp.function(GAME, "getTerrainLevel")?;
    let retries = imp.number(
        "/ruleset/spawn/maxRetries",
        terrain.after("while (%retries < ")?,
    )?;
    let clearance = imp.number(
        "/ruleset/spawn/clearanceRadius",
        terrain.after("%chkrad = ")?,
    )?;
    let mix = imp.number(
        "/ruleset/spawn/teamMixThreshold",
        imp.function(GAME, "initSpawning")?
            .after("$Game::TeamMix = getRandom(\"0\", \"100\") > ")?,
    )?;
    let [x, y, z] = [0, 1, 2].map(|i| position.get(i).copied().map_or(0.0, to_f32));
    Ok(SpawnRules {
        client_weight: to_f32(client.value),
        global_weight: to_f32(global.value),
        max_retries: int(&retries)?,
        clearance_radius: to_f32(clearance.value),
        fallback_position: [x, y, z],
        team_mix_threshold: int(&mix)?,
        tie_break_threshold: int(&tie)?,
    })
}

/// Damage the environment deals.
fn hazards(imp: &mut Importer<'_>) -> Result<HazardRules, ImportError> {
    let area = imp.number(
        "/ruleset/hazards/outOfAreaDamage",
        imp.function(GAME, "endTurn")?.after_all(&[
            "!%player.isInMissionArea()",
            "%player.Damage(\"0\", \"0 0 -1\", \"",
        ])?,
    )?;
    let volume = imp.number(
        "/ruleset/hazards/killVolumeDamage",
        imp.function(FXDATA, "KillTrigger::onEnterTrigger")?
            .after("%obj.Damage(\"0\", \"0 0 0\", \"")?,
    )?;
    Ok(HazardRules {
        out_of_area_damage: to_f32(area.value),
        kill_volume_damage: to_f32(volume.value),
    })
}

/// Explosion falloff: the radius under which damage is not reduced, and the assumed coverage.
fn radius_damage(imp: &mut Importer<'_>) -> Result<RadiusDamageRules, ImportError> {
    let min = imp.number(
        "/ruleset/radiusDamage/minRadius",
        imp.function(RADIUS, "radiusDamage")?
            .after("%minRadius = ")?,
    )?;
    let engine = imp.file(RADIUS)?.after("calcExplosionCoverage")?;
    imp.record(
        "/ruleset/radiusDamage/assumedCoverage",
        &Found {
            value: (),
            path: engine.path().to_owned(),
            line: engine.line(),
        },
    );
    imp.record_constant("/ruleset/radiusDamage/assumedCoverage", COVERAGE);
    Ok(RadiusDamageRules {
        min_radius: to_f32(min.value),
        assumed_coverage: 1.0,
    })
}

/// Wind rolls.
fn wind(imp: &mut Importer<'_>) -> Result<WindRules, ImportError> {
    let enabled = imp.number(
        "/ruleset/wind/enabledDefault",
        imp.function(LOBBY, "initServerGameLobby")?
            .after("$Game::Wind = ")?,
    )?;
    let update = imp.function(GAME, "updateWind")?;
    let roll = update.after("%ST = getRandom(\"")?;
    let min_speed = imp.number("/ruleset/wind/minSpeed", roll)?;
    let max_speed = imp.number("/ruleset/wind/maxSpeed", roll.after("\", \"")?)?;
    let mut change = |bound: &str, pointer: &str| -> Result<u32, ImportError> {
        let minutes = imp.number(
            pointer,
            imp.file(GAME)?
                .after(&format!("\n$Game::Wind{bound}ChangeTime = "))?,
        )?;
        let unit = imp.number(
            pointer,
            update.after(&format!("$Game::Wind{bound}ChangeTime * "))?,
        )?;
        int(&minutes.map(|m| m * unit.value))
    };
    Ok(WindRules {
        enabled_default: flag(enabled.value),
        min_speed: int(&min_speed)?,
        max_speed: int(&max_speed)?,
        change_min_ms: change("Min", "/ruleset/wind/changeMinMs")?,
        change_max_ms: change("Max", "/ruleset/wind/changeMaxMs")?,
    })
}

/// The trajectory-aid base value for mission types 1, 2 and 3.
fn aim(imp: &mut Importer<'_>) -> Result<AimRules, ImportError> {
    let loaded = imp.function(GAME, "baseOnMissionLoaded")?;
    let mut base_trajectory_by_mission_type = Vec::new();
    for mission_type in 1..=3 {
        let at = loaded.after(&format!(
            "$Server::MissionType == {mission_type}.0) %baseTraj = "
        ))?;
        let pointer = format!(
            "/ruleset/aim/baseTrajectoryByMissionType/{}",
            mission_type - 1
        );
        base_trajectory_by_mission_type.push(to_f32(imp.number(&pointer, at)?.value));
    }
    Ok(AimRules {
        base_trajectory_by_mission_type,
    })
}

/// The delay before the camera follows the shot.
fn shot(imp: &mut Importer<'_>) -> Result<ShotRules, ImportError> {
    let at = imp
        .function(WEAPON, "WeaponImage::shootFrom")?
        .after("%p.client.schedule(\"")?;
    Ok(ShotRules {
        camera_follow_delay_ms: int(&imp.number("/ruleset/shot/cameraFollowDelayMs", at)?)?,
    })
}
