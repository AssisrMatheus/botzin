//! The input block of ADR 0029: the strict decoder's table, twin FFI sessions (the `MessagePack` step against the block
//! step: equal hashes on every tick), twin rollback pairs (equal confirmed hashes and byte-equal outgoing messages) and
//! the no-allocation count of a warm decode.

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_input_codec::encode_tick_inputs;

use crate::ffi::{
    Session, botzin_net_create, botzin_net_step_inputs, botzin_sim_free,
    botzin_sim_inputs_capacity, botzin_sim_inputs_layout, botzin_sim_inputs_ptr,
};
use crate::input_block::{
    BLOCK_BYTES, FLAG_FIRE, InputBlockError, LAYOUT_VERSION, MAX_CLIENTS, NO_SLOT, RECORD_BYTES,
    decode,
};

/// The MVP content document.
const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");

/// Two clients on opposite teams, `Bot01Shape` with `SingleCannon`.
const SETUP: &str = r#"{"mapId":"world_1","seed":[1,2],"settings":{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}]}"#;

/// A flat `.ter` v3 file: every height 0, one material.
fn flat_terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, botzin_terrain::CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, botzin_terrain::CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, botzin_terrain::CELLS));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// Writes the record of `index` from raw words.
fn put_words(block: &mut [u8], index: usize, words: [u32; 8]) {
    let record = &mut block[index * RECORD_BYTES..(index + 1) * RECORD_BYTES];

    for (chunk, word) in record.as_chunks_mut::<4>().0.iter_mut().zip(words) {
        chunk.copy_from_slice(&word.to_le_bytes());
    }
}

/// Writes `input` as the record of `index`, as the shell's `writeInputs` does.
fn put_input(block: &mut [u8], index: usize, input: &ClientInput) {
    put_words(
        block,
        index,
        [
            u32::from(input.client_id),
            input.equip_slot.map_or(NO_SLOT, u32::from),
            u32::from(input.fire)
                | u32::from(input.jump) << 1
                | u32::from(input.first_person) << 2
                | u32::from(input.free_look) << 3,
            input.axes[0].to_bits(),
            input.axes[1].to_bits(),
            input.axes[2].to_bits(),
            input.yaw.to_bits(),
            input.pitch.to_bits(),
        ],
    );
}

/// A well-formed record of client 3, to damage one word at a time.
fn good_words() -> [u32; 8] {
    [
        3,
        NO_SLOT,
        FLAG_FIRE,
        0.5_f32.to_bits(),
        0,
        0,
        0,
        0.25_f32.to_bits(),
    ]
}

/// `words` as a one-record block decoded.
fn decode_one(words: [u32; 8]) -> Result<Vec<ClientInput>, InputBlockError> {
    let mut block = vec![0_u8; BLOCK_BYTES];
    let mut out = Vec::with_capacity(MAX_CLIENTS);

    put_words(&mut block, 0, words);
    decode(&block, 1, &mut out).map(|()| out)
}

#[test]
/// ADR 0029 Decision 3: the decoder is as strict as `decode_tick_inputs`, and `-0.0` becomes `+0.0`.
fn decode_table() {
    let ok = decode_one(good_words()).unwrap();

    assert_eq!(
        ok,
        vec![ClientInput {
            client_id: 3,
            axes: [0.5, 0.0, 0.0],
            yaw: 0.0,
            pitch: 0.25,
            fire: true,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        }]
    );
    let with = |at: usize, word: u32| {
        let mut words = good_words();

        words[at] = word;
        decode_one(words)
    };

    assert_eq!(with(1, 255).unwrap()[0].equip_slot, Some(255));
    assert_eq!(with(0, 255).unwrap()[0].client_id, 255);
    assert_eq!(with(0, 256), Err(InputBlockError::ClientId(256)));
    assert_eq!(with(1, 256), Err(InputBlockError::Slot(256)));
    assert_eq!(
        with(1, 0xFFFF_FFFE),
        Err(InputBlockError::Slot(0xFFFF_FFFE))
    );
    assert_eq!(with(2, 16), Err(InputBlockError::Flags(16)));
    assert_eq!(
        with(2, FLAG_FIRE | 0x8000_0000),
        Err(InputBlockError::Flags(0x8000_0001))
    );
    for at in 3..8 {
        assert_eq!(
            with(at, f32::NAN.to_bits()),
            Err(InputBlockError::NotFinite)
        );
        assert_eq!(
            with(at, f32::INFINITY.to_bits()),
            Err(InputBlockError::NotFinite)
        );
        assert_eq!(
            with(at, f32::NEG_INFINITY.to_bits()),
            Err(InputBlockError::NotFinite)
        );
        let zero = with(at, (-0.0_f32).to_bits()).unwrap();
        let input = zero[0];

        assert!(
            [
                input.axes[0],
                input.axes[1],
                input.axes[2],
                input.yaw,
                input.pitch
            ]
            .iter()
            .all(|value| value.to_bits() != (-0.0_f32).to_bits())
        );
    }
    let mut block = vec![0_u8; BLOCK_BYTES];
    let mut out = Vec::with_capacity(MAX_CLIENTS);

    assert_eq!(
        decode(&block, MAX_CLIENTS + 1, &mut out),
        Err(InputBlockError::TooMany(MAX_CLIENTS + 1))
    );
    assert!(decode(&block, MAX_CLIENTS, &mut out).is_ok());
    assert_eq!(out.len(), MAX_CLIENTS);
    block.truncate(RECORD_BYTES);
    assert_eq!(decode(&block, 2, &mut out), Err(InputBlockError::Truncated));
}

#[test]
/// The layout constants the shell mirrors in `input-block.ts`.
fn layout_is_version_two_of_256_records() {
    assert_eq!(botzin_sim_inputs_layout(), LAYOUT_VERSION);
    assert_eq!((LAYOUT_VERSION, RECORD_BYTES, BLOCK_BYTES), (2, 32, 8192));
}

/// One tick's inputs for `clients` clients, varied by `tick` (on-lattice axes, equip and fire now and then).
fn varied(tick: u32, clients: u8) -> Vec<ClientInput> {
    (0..clients)
        .map(|client_id| {
            let phase = tick.wrapping_add(u32::from(client_id) * 7);
            let axis = |step: u32| f32::from(i8::try_from(step % 33).unwrap() - 16) / 16.0;

            ClientInput {
                client_id,
                axes: [axis(phase), axis(phase / 3), 0.0],
                yaw: f32::from(i8::try_from(phase % 9).unwrap() - 4) * 0.01,
                pitch: f32::from(i8::try_from(phase % 5).unwrap() - 2) * 0.005,
                fire: phase % 90 < 12,
                jump: phase.is_multiple_of(61),
                first_person: phase % 60 < 30,
                free_look: phase.is_multiple_of(17),
                equip_slot: if phase.is_multiple_of(71) {
                    Some(crate::players::TAB_PLAYERS_SLOT)
                } else {
                    phase.is_multiple_of(40).then_some(0)
                },
            }
        })
        .collect()
}

#[test]
/// Twin local sessions: the `MessagePack` step and the block step reach equal state hashes on every tick.
fn twin_sessions_hash_equal_every_tick() {
    let terrain = flat_terrain();
    let mut packed = Session::create(CONTENT.as_bytes(), &terrain, SETUP.as_bytes());
    let mut blocked = Session::create(CONTENT.as_bytes(), &terrain, SETUP.as_bytes());

    assert_eq!((packed.error(), blocked.error()), (0, 0));
    for _ in 0..3000_u32 {
        let tick = packed.state().unwrap().tick + 1;
        let inputs = varied(tick, 2);
        let bytes = encode_tick_inputs(&TickInputs {
            tick,
            inputs: inputs.clone(),
        })
        .unwrap();

        for (index, input) in inputs.iter().enumerate() {
            put_input(blocked.input_block(), index, input);
        }
        assert_eq!(packed.step(&bytes), 0);
        assert_eq!(blocked.step_inputs(tick, inputs.len()), 0);
        assert_eq!(packed.state_hash(), blocked.state_hash(), "tick {tick}");
    }
    // The failure codes agree: a wrong tick is 7, a bad record 6, and a rollback session is refused with 12.
    let tick = blocked.state().unwrap().tick;

    assert_eq!(blocked.step_inputs(tick, 0), 7);
    put_words(blocked.input_block(), 0, [0, NO_SLOT, 16, 0, 0, 0, 0, 0]);
    assert_eq!(blocked.step_inputs(tick + 1, 1), 6);
    assert_eq!(blocked.step_inputs(tick + 1, MAX_CLIENTS + 1), 6);
    assert_eq!(blocked.step_inputs(tick + 1, 0), 0);
    let mut net = Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0);

    assert_eq!(net.step_inputs(1, 0), 12);
    assert_eq!(blocked.net_step_inputs(0, 0), 12);
}

/// Runs a rollback pair for `rounds` rounds through `step` (one call per peer per round), with a two-tick link, and
/// returns each peer's confirmed hash words and every outgoing message in order.
fn run_pair(
    rounds: u32,
    step: &mut dyn FnMut(&mut Session, u32, u8, u32) -> u32,
) -> (Vec<Vec<u32>>, Vec<Vec<u8>>) {
    let terrain = flat_terrain();
    let tick_ms = 16;
    let mut peers = [
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0),
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 1),
    ];
    let mut in_flight: Vec<(u32, usize, Vec<u8>)> = Vec::new();
    let mut sent = Vec::new();

    for round in 0..rounds {
        let now = round * tick_ms;

        for (at, to, bytes) in std::mem::take(&mut in_flight) {
            if at <= now {
                assert_eq!(peers[to].net_receive(now, &bytes), 0);
            } else {
                in_flight.push((at, to, bytes));
            }
        }
        for (index, peer) in peers.iter_mut().enumerate() {
            let local = u8::try_from(index).unwrap();
            let tick = peer.state().unwrap().tick + 1;
            let code = step(peer, now, local, tick);

            assert!(code == 0 || code == 10, "unexpected code {code}");
            assert_eq!(peer.net_outgoing(now), 0);
            let bytes = peer.outgoing_bytes().to_vec();

            if !bytes.is_empty() {
                sent.push(bytes.clone());
                in_flight.push((now + 2 * tick_ms, 1 - index, bytes));
            }
        }
    }
    let hashes = peers
        .iter_mut()
        .map(|peer| peer.net_hashes(0).to_vec())
        .collect();

    (hashes, sent)
}

#[test]
/// Twin rollback pairs: the `MessagePack` `net_step` and `net_step_inputs` give equal confirmed hashes and byte-equal
/// outgoing messages (the wire is unchanged, ADR 0029 "Wire format"). Records of other clients are ignored.
fn twin_net_pairs_send_equal_bytes() {
    let (packed_hashes, packed_sent) = run_pair(500, &mut |peer, now, local, tick| {
        let inputs = varied(tick, 2);
        let own: Vec<ClientInput> = inputs
            .into_iter()
            .filter(|i| i.client_id == local)
            .collect();

        peer.net_step(
            now,
            &encode_tick_inputs(&TickInputs { tick, inputs: own }).unwrap(),
        )
    });
    let (block_hashes, block_sent) = run_pair(500, &mut |peer, now, _local, tick| {
        let inputs = varied(tick, 2);

        for (index, input) in inputs.iter().enumerate() {
            put_input(peer.input_block(), index, input);
        }
        peer.net_step_inputs(now, inputs.len())
    });

    assert!(packed_hashes.iter().all(|words| words.len() > 300));
    assert_eq!(packed_hashes, block_hashes);
    assert_eq!(packed_sent, block_sent);
    assert!(packed_sent.len() > 300);
}

#[test]
/// ADR 0029 Consequences: the block decode allocates nothing once its output has capacity.
fn warm_decode_allocates_nothing() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let mut block = vec![0_u8; BLOCK_BYTES];
        let mut out = Vec::with_capacity(MAX_CLIENTS);

        for (index, input) in varied(5, 2).iter().enumerate() {
            put_input(&mut block, index, input);
        }
        decode(&block, 2, &mut out).unwrap();
        let measured = allocation_counter::measure(|| {
            for _ in 0..10 {
                decode(&block, 2, &mut out).unwrap();
            }
        });

        assert_eq!(measured.count_total, 0);
    }
}

#[test]
#[expect(unsafe_code, reason = "calls the C-ABI exports as the shell does")]
/// The raw exports: the block address is stable and a rollback handle takes `botzin_net_step_inputs`.
fn exports_describe_a_stable_block() {
    let terrain = flat_terrain();
    // SAFETY: the pointers address live buffers of the stated lengths for the call.
    let handle = unsafe {
        botzin_net_create(
            CONTENT.as_ptr(),
            CONTENT.len(),
            terrain.as_ptr(),
            terrain.len(),
            SETUP.as_ptr(),
            SETUP.len(),
            0,
        )
    };
    // SAFETY: `handle` is a live handle from `botzin_net_create`.
    let first = unsafe { botzin_sim_inputs_ptr(handle) };

    assert!(!first.is_null());
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_sim_inputs_capacity(handle) }, MAX_CLIENTS);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_net_step_inputs(handle, 0, 0) }, 0);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_sim_inputs_ptr(handle) }, first);
    // SAFETY: a null handle is allowed.
    let null_capacity = unsafe { botzin_sim_inputs_capacity(core::ptr::null_mut()) };
    // SAFETY: a null handle is allowed.
    let null_ptr = unsafe { botzin_sim_inputs_ptr(core::ptr::null_mut()) };

    assert_eq!(null_capacity, 0);
    assert!(null_ptr.is_null());
    // SAFETY: `handle` is live and freed exactly once.
    unsafe { botzin_sim_free(handle) };
}
