//! Rollback sandbox: debug commands shared by two peers (`NetSession::new_sandbox`). Every message goes through the
//! real encoder and decoder over a lossy, jittery link. The oracle is the straight replay: the confirmed inputs and
//! confirmed commands, applied in client order after their tick, must hash exactly as both peers did.

use botzin_game_schema::input::{ClientInput, DebugCommand, TickInputs};
use botzin_game_schema::state::{Life, MatchState};

use super::message::{
    MAX_COMMAND_BYTES, NetMessage, decode_command, decode_message, encode_command, encode_message,
};
use super::tests::{FLIGHT, Fixture, TICK_MS, Wire, fixture};
use super::{NetSession, Stall, StepOutcome};
use crate::hash::state_hash;
use crate::tests::tick_with_compat as tick_with;

/// A neutral input of `client`.
const fn idle(client: u8) -> ClientInput {
    ClientInput {
        client_id: client,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire: false,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    }
}

/// Parses a command written as the shell's JSON.
fn command(json: &str) -> DebugCommand {
    serde_json::from_str(json).unwrap()
}

/// Runs two peers to `target` over `wire`. `queue` is asked before every local step of each peer (its index and
/// state) for commands to queue. Peer kinds come from `sandbox`.
fn drive(
    fixture: &Fixture,
    wire: &mut Wire,
    target: u32,
    sandbox: [bool; 2],
    queue: &mut dyn FnMut(usize, &MatchState) -> Vec<DebugCommand>,
) -> [NetSession; 2] {
    let make = |local: u8, kind: bool| {
        if kind {
            NetSession::new_sandbox(&fixture.initial, local, TICK_MS).unwrap()
        } else {
            NetSession::new(&fixture.initial, local, TICK_MS).unwrap()
        }
    };
    let mut peers = [make(0, sandbox[0]), make(1, sandbox[1])];
    let env = fixture.env();
    let mut next_due = [0_u32, 13];
    let mut pending = [0_u32; 2];

    for peer in &mut peers {
        peer.set_limit(Some(target));
    }
    for now in 0..600_000_u32 {
        for index in 0..2 {
            while now >= next_due[index] {
                pending[index] += 1;
                next_due[index] += TICK_MS;
            }
            pending[index] = pending[index].min(10);
        }
        for (to, bytes) in wire.due(now) {
            let message = decode_message(&bytes).unwrap();

            peers[to].receive(&env, now, &message).unwrap();
        }
        for index in 0..2 {
            while pending[index] > 0 {
                for queued in queue(index, peers[index].state()) {
                    // A normal peer refuses; the test checks that elsewhere.
                    let _ = peers[index].queue_command(&queued);
                }
                let local = peers[index].local();

                match peers[index].step(&env, now, idle(local)).unwrap() {
                    StepOutcome::Advanced => pending[index] -= 1,
                    StepOutcome::Stalled(Stall::Limit) => pending[index] = 0,
                    StepOutcome::Stalled(Stall::Window) => break,
                }
                if let Some(message) = peers[index].outgoing(now) {
                    wire.send(now, 1 - index, encode_message(&message).unwrap());
                }
            }
            if let Some(message) = peers[index].outgoing(now) {
                wire.send(now, 1 - index, encode_message(&message).unwrap());
            }
        }
        if peers.iter().all(|peer| peer.confirmed_tick() == target) {
            break;
        }
    }
    peers
}

/// The hash of every confirmed tick replayed straight: the tick, then that tick's confirmed commands in the logged
/// (client) order.
fn reference(fixture: &Fixture, session: &NetSession) -> Vec<(u32, u64)> {
    let mut state = fixture.initial.clone();
    let mut buffers = crate::tick::TickBuffers::new(64, 64, 64);

    session
        .confirmed_log
        .iter()
        .map(|inputs| {
            let _ = tick_with(
                &fixture.content,
                &mut state,
                inputs,
                &fixture.world,
                &FLIGHT,
            )
            .unwrap();
            for (_, _, command) in session
                .command_log
                .iter()
                .filter(|(tick, ..)| *tick == inputs.tick)
            {
                let _ = crate::tick::apply_debug_command(
                    &fixture.content,
                    &mut state,
                    &fixture.world,
                    &mut buffers,
                    command,
                );
            }
            (inputs.tick, state_hash(&state))
        })
        .collect()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A message with commands survives the codec; a message without them has no `cmds` field at all (the normal
/// envelope is unchanged); damaged or oversized command bytes are refused.
fn sandbox_commands_round_trip_in_messages() {
    let placed = command(r#"{"kind":"placeBot","botId":3,"position":[1.5,-2.25,3.0]}"#);
    let message = NetMessage {
        seq: 1,
        sent: 2,
        echo: None,
        delay: 0,
        rise: 0,
        fall: 0,
        ack: 0,
        hashes: Vec::new(),
        frames: vec![TickInputs {
            tick: 5,
            inputs: vec![idle(1)],
        }],
        commands: vec![
            (5, placed.clone()),
            (5, command(r#"{"kind":"loopTurn","clientId":null}"#)),
            (
                5,
                command(r#"{"kind":"spawnItem","item":"HealthPack","position":[0.1,0.2,0.3]}"#),
            ),
        ],
    };
    let bytes = encode_message(&message).unwrap();

    assert_eq!(decode_message(&bytes).unwrap(), message);
    assert_eq!(
        decode_command(&encode_command(&placed).unwrap()).unwrap(),
        placed
    );

    let plain = NetMessage {
        commands: Vec::new(),
        ..message.clone()
    };
    let Ok(botzin_codec_rs::Value::Object(fields)) =
        botzin_codec_rs::decode(&encode_message(&plain).unwrap())
    else {
        panic!("not an object");
    };
    assert_eq!(
        fields.len(),
        9,
        "a message without commands has no cmds field"
    );

    assert!(decode_command(&[0xc0]).is_err(), "nil is not a command");
    assert!(
        decode_command(&[0x80]).is_err(),
        "an empty map is not a command"
    );
    let mut trailing = encode_command(&placed).unwrap();
    trailing.push(0);
    assert!(decode_command(&trailing).is_err());
    assert!(decode_command(&vec![0; MAX_COMMAND_BYTES + 1]).is_err());
    let huge = DebugCommand::GiveWeapon {
        bot_id: 1,
        weapon: "x".repeat(MAX_COMMAND_BYTES),
    };
    assert!(encode_command(&huge).is_err());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Both peers queue commands over a bad link (late frames force rollbacks): every command lands on both peers after
/// the same tick, the confirmed hashes agree with each other and with the straight replay, and the effects are real.
fn both_peers_apply_shared_commands_on_the_same_tick() {
    const TARGET: u32 = 240;
    let fixture = fixture();
    let bots: Vec<u32> = fixture.initial.bots.iter().map(|bot| bot.id).collect();
    let mut wire = Wire::new(60, 40, 100);
    let mut sent = [false; 4];
    let peers = drive(
        &fixture,
        &mut wire,
        TARGET,
        [true, true],
        &mut |peer, state| {
            let tick = state.tick + 1;
            let mut out = Vec::new();

            if peer == 0 && tick >= 20 && !sent[0] {
                sent[0] = true;
                out.push(command(&format!(
                    r#"{{"kind":"giveWeapon","botId":{},"weapon":"GrenadeLauncher"}}"#,
                    bots[0]
                )));
                out.push(command(
                    r#"{"kind":"spawnItem","item":"HealthPack","position":[10.0,12.0,40.0]}"#,
                ));
            }
            if peer == 1 && tick >= 21 && !sent[1] {
                sent[1] = true;
                out.push(command(r#"{"kind":"forceTurn","clientId":1}"#));
            }
            if peer == 1 && tick >= 150 && !sent[2] {
                sent[2] = true;
                out.push(command(&format!(
                    r#"{{"kind":"kill","botId":{},"destroy":false}}"#,
                    bots[0]
                )));
            }
            if peer == 0 && tick >= 151 && !sent[3] {
                sent[3] = true;
                // Refused on both peers: the bot does not exist.
                out.push(command(
                    r#"{"kind":"placeBot","botId":999,"position":[0,0,0]}"#,
                ));
            }
            out
        },
    );
    let [a, b] = &peers;

    assert_eq!((a.confirmed_tick(), b.confirmed_tick()), (TARGET, TARGET));
    assert_eq!(a.hashes(), b.hashes(), "confirmed hashes differ");
    assert_eq!((a.desync(), b.desync()), (None, None));
    assert_eq!(
        a.command_log, b.command_log,
        "the peers applied different commands"
    );
    assert_eq!(a.command_log.len(), 5);
    assert_eq!(a.hashes(), reference(&fixture, a).as_slice());
    assert!(
        a.stats().rollbacks + b.stats().rollbacks > 0,
        "the link never forced a rollback"
    );
    // Each peer counts only its own commands, once confirmed, and reports the last refusal.
    assert_eq!((a.commands_done(), b.commands_done()), (3, 2));
    assert!(a.command_refusal().contains("999"));
    assert_eq!(b.command_refusal(), "");
    for peer in &peers {
        let state = peer.state();

        assert!(state.items.iter().any(|item| item.item == "HealthPack"));
        assert_ne!(
            state
                .bots
                .iter()
                .find(|bot| bot.id == bots[0])
                .unwrap()
                .life,
            Life::Alive
        );
        assert!(
            state
                .bots
                .iter()
                .find(|bot| bot.id == bots[0])
                .unwrap()
                .inventory
                .iter()
                .any(|entry| entry.item == "GrenadeLauncher")
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A normal session refuses to queue a command and ignores one a sandbox peer sends; a sandbox facing a normal peer
/// stops at the first checkpoint as a desync even with no command, so the kinds can never play on together.
fn a_normal_peer_takes_no_command_and_mixed_kinds_desync() {
    let fixture = fixture();
    let mut normal = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();

    assert!(
        normal
            .queue_command(&command(r#"{"kind":"forceTurn","clientId":1}"#))
            .is_err()
    );

    let mut wire = Wire::new(20, 5, 0);
    let mut once = false;
    let peers = drive(&fixture, &mut wire, 90, [true, false], &mut |peer, _| {
        if peer == 0 && !once {
            once = true;
            return vec![command(
                r#"{"kind":"spawnItem","item":"BoobyTrap","position":[1.0,2.0,30.0]}"#,
            )];
        }
        Vec::new()
    });
    let [sandbox, plain] = &peers;

    assert!(
        plain.stats().rejected > 0,
        "the normal peer saw the command"
    );
    assert!(
        plain
            .state()
            .items
            .iter()
            .all(|item| item.item != "BoobyTrap")
    );
    assert!(
        sandbox
            .state()
            .items
            .iter()
            .any(|item| item.item == "BoobyTrap")
    );
    assert_eq!(plain.desync().map(|desync| desync.tick), Some(30));
    assert_eq!(sandbox.desync().map(|desync| desync.tick), Some(30));

    let mut quiet = Wire::new(20, 5, 0);
    let silent = drive(&fixture, &mut quiet, 60, [true, false], &mut |_, _| {
        Vec::new()
    });

    assert!(silent.iter().all(|peer| peer.desync().is_some()));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The queue is bounded, a tick carries at most four local commands, and the rest follow on later ticks in order.
fn the_command_queue_is_bounded_and_drains_in_order() {
    let fixture = fixture();
    let mut session = NetSession::new_sandbox(&fixture.initial, 0, TICK_MS).unwrap();
    let env = fixture.env();
    let item = |x: f32| DebugCommand::SpawnItem {
        item: "HealthPack".to_owned(),
        position: [x, 0.0, 30.0],
    };

    for index in 0..16_u8 {
        session.queue_command(&item(f32::from(index))).unwrap();
    }
    assert!(session.queue_command(&item(99.0)).is_err());
    for tick in 1..=4 {
        assert_eq!(
            session.step(&env, tick, idle(0)).unwrap(),
            StepOutcome::Advanced
        );
        let message = session.outgoing(tick).unwrap();
        let carried: Vec<u32> = message.commands.iter().map(|(at, _)| *at).collect();

        assert_eq!(carried.iter().filter(|at| **at == tick).count(), 4);
    }
    let order: Vec<f32> = session
        .local_commands
        .iter()
        .map(|(_, command)| match command {
            DebugCommand::SpawnItem { position, .. } => position[0],
            _ => f32::NAN,
        })
        .collect();

    assert_eq!(order, (0..16_u8).map(f32::from).collect::<Vec<_>>());
    assert_eq!(
        session.state().items.len(),
        fixture.initial.items.len() + 16
    );
}
