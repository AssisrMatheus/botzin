//! Golden bytes from `@botzin/codec`, a seeded round trip and rejection cases; run on the host and in
//! WebAssembly (`rust-gate test`).

use super::{InputCodecError, MAX_CLIENTS, decode_tick_inputs, encode_tick_inputs};
use botzin_codec_rs::{Value, encode};
use botzin_game_schema::input::{ClientInput, TickInputs};
use rmpv::Value as Wire;

/// The result type of a test.
type TestResult = Result<(), Box<dyn std::error::Error>>;

/// Number of seeded random inputs in the round trip (T-051 oracle).
const ROUND_TRIPS: usize = 10_000;

/// The fixture `@botzin/codec` produced (`scripts/generate-fixture.ts`).
const FIXTURE: &str = include_str!("../fixtures/tick-inputs.json");

/// Decodes lower-case hex to bytes.
fn from_hex(hex: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    hex.as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            std::str::from_utf8(pair)
                .ok()
                .and_then(|text| u8::from_str_radix(text, 16).ok())
                .ok_or_else(|| "invalid hex".into())
        })
        .collect()
}

/// A small seeded generator (xorshift64*), so the round trip is reproducible on every target.
struct Random(u64);

impl Random {
    /// Next 64 bits.
    const fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }

    /// Next 32 bits.
    fn next_u32(&mut self) -> u32 {
        u32::try_from(self.next() >> 32).unwrap_or(0)
    }

    /// Next byte.
    fn next_u8(&mut self) -> u8 {
        u8::try_from(self.next() >> 56).unwrap_or(0)
    }

    /// A float32 of one of several kinds: special values, unit range, integral, or any finite bit pattern.
    fn next_f32(&mut self) -> f32 {
        let value = match self.next_u8() % 5 {
            0 => [
                0.0,
                1.0,
                -1.0,
                2.0,
                -3.0,
                0.5,
                f32::MIN_POSITIVE,
                f32::MAX,
                f32::MIN,
            ]
            .get(usize::from(self.next_u8()) % 9)
            .copied()
            .unwrap_or(0.0),
            1 => f32::from(u16::try_from(self.next_u32() >> 16).unwrap_or(0)) / 32_768.0 - 1.0,
            2 => f32::from(self.next_u8() % 7) - 3.0,
            3 => f32::from_bits(self.next_u32()),
            _ => f32::from_bits(self.next_u32() & 0x807f_ffff),
        };

        // `+ 0.0` turns -0 into +0, the one value the wire does not keep.
        if value.is_finite() { value + 0.0 } else { 0.25 }
    }

    /// One random client input.
    fn next_input(&mut self) -> ClientInput {
        ClientInput {
            client_id: self.next_u8(),
            axes: [self.next_f32(), self.next_f32(), self.next_f32()],
            yaw: self.next_f32(),
            pitch: self.next_f32(),
            fire: self.next_u8() & 1 == 1,
            jump: self.next_u8() & 1 == 1,
            first_person: false,
            free_look: false,
            equip_slot: (self.next_u8() & 1 == 1).then(|| self.next_u8()),
        }
    }

    /// One random tick of inputs, zero to four clients.
    fn next_tick(&mut self) -> TickInputs {
        let tick = self.next_u32();
        let count = self.next_u8() % 5;

        TickInputs {
            tick,
            inputs: (0..count).map(|_| self.next_input()).collect(),
        }
    }
}

/// A neutral client input.
const fn neutral(client_id: u8) -> ClientInput {
    ClientInput {
        client_id,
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

/// A map key.
fn k(name: &str) -> Value {
    Value::Plain(Wire::from(name))
}

/// A plain integer.
fn n(number: u64) -> Value {
    Value::Plain(Wire::from(number))
}

/// A plain float.
fn f(number: f64) -> Value {
    Value::Plain(Wire::F64(number))
}

/// The wire object of a valid client, as entries a test then changes.
fn client_entries() -> Vec<(Value, Value)> {
    vec![
        (k("clientId"), n(0)),
        (k("axes"), Value::Array(vec![f(0.5), n(0), n(1)])),
        (k("yaw"), f(0.25)),
        (k("pitch"), n(0)),
        (k("fire"), Value::Plain(Wire::Boolean(true))),
        (k("jump"), Value::Plain(Wire::Boolean(false))),
        (k("equipSlot"), Value::Plain(Wire::Nil)),
    ]
}

/// Replaces the value stored under `name`.
fn set(entries: &mut [(Value, Value)], name: &str, value: Value) {
    for (entry_key, entry_value) in entries.iter_mut() {
        if *entry_key == k(name) {
            *entry_value = value;
            return;
        }
    }
}

/// Renames the key `from` to a non-string key.
fn unkey(entries: &mut [(Value, Value)], from: &str) {
    for (entry_key, _) in entries.iter_mut() {
        if *entry_key == k(from) {
            *entry_key = n(0);
        }
    }
}

/// Encodes a root map holding `tick` and `clients`.
fn frame(tick: Value, clients: Vec<Value>) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    Ok(encode(&Value::Object(vec![
        (k("tick"), tick),
        (k("inputs"), Value::Array(clients)),
    ]))?)
}

/// Every fixture entry encodes to the reference bytes and decodes back to its values.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    clippy::panic_in_result_fn,
    reason = "assertions are how a test fails; `?` carries setup errors"
)]
fn golden_bytes_equal_the_typescript_codec() -> TestResult {
    let fixture: serde_json::Value = serde_json::from_str(FIXTURE)?;
    let cases = fixture
        .get("cases")
        .and_then(serde_json::Value::as_array)
        .ok_or("missing cases")?;

    assert!(cases.len() > 100, "fixture too small: {}", cases.len());
    for case in cases {
        let name = case
            .get("name")
            .and_then(serde_json::Value::as_str)
            .ok_or("missing name")?;
        let hex = case
            .get("hex")
            .and_then(serde_json::Value::as_str)
            .ok_or("missing hex")?;
        let inputs: TickInputs =
            serde_json::from_value(case.get("tickInputs").ok_or("missing tickInputs")?.clone())?;
        let bytes = from_hex(hex)?;

        assert_eq!(encode_tick_inputs(&inputs)?, bytes, "encode {name}");
        assert_eq!(decode_tick_inputs(&bytes)?, inputs, "decode {name}");
    }

    Ok(())
}

/// 10 000 seeded random inputs survive encode then decode, and re-encoding gives the same bytes.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    clippy::panic_in_result_fn,
    reason = "assertions are how a test fails; `?` carries setup errors"
)]
fn seeded_round_trip_is_lossless() -> TestResult {
    let mut random = Random(0x0051_0b07_0000_0001);
    let mut non_empty = 0_usize;

    for index in 0..ROUND_TRIPS {
        let inputs = random.next_tick();
        let bytes = encode_tick_inputs(&inputs)?;
        let decoded = decode_tick_inputs(&bytes)?;

        assert_eq!(decoded, inputs, "round trip {index}");
        assert_eq!(encode_tick_inputs(&decoded)?, bytes, "re-encode {index}");
        non_empty += usize::from(!inputs.inputs.is_empty());
    }
    assert!(non_empty > ROUND_TRIPS / 2, "generator too sparse");

    Ok(())
}

/// `-0` is written as `0` (as `@botzin/codec` does) and decodes as `+0`; non-finite floats are refused.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    clippy::panic_in_result_fn,
    reason = "assertions are how a test fails; `?` carries setup errors"
)]
fn negative_zero_and_non_finite() -> TestResult {
    let mut input = neutral(3);

    input.yaw = -0.0;
    let negative = TickInputs {
        tick: 7,
        inputs: vec![input],
    };
    let positive = TickInputs {
        tick: 7,
        inputs: vec![neutral(3)],
    };
    let bytes = encode_tick_inputs(&negative)?;

    assert_eq!(bytes, encode_tick_inputs(&positive)?);
    let decoded = decode_tick_inputs(&bytes)?;
    let first = decoded.inputs.first().ok_or("missing input")?;

    assert_eq!(first.yaw.to_bits(), 0.0_f32.to_bits());
    for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        let mut input = neutral(0);

        input.axes = [0.0, bad, 0.0];
        let result = encode_tick_inputs(&TickInputs {
            tick: 0,
            inputs: vec![input],
        });

        assert!(matches!(result, Err(InputCodecError::NotFinite("axes"))));
    }

    Ok(())
}

/// Frames that are well-formed `MessagePack` but not a `TickInputs` are rejected.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    clippy::panic_in_result_fn,
    reason = "assertions are how a test fails; `?` carries setup errors"
)]
fn shape_violations_are_rejected() -> TestResult {
    let client = || Value::Object(client_entries());
    let with = |edit: fn(&mut Vec<(Value, Value)>)| {
        let mut entries = client_entries();

        edit(&mut entries);
        Value::Object(entries)
    };
    let valid = frame(n(1), vec![client()])?;

    assert!(decode_tick_inputs(&valid).is_ok());
    let bad_clients = [
        with(|entries| entries.push((k("extra"), n(1)))),
        with(|entries| entries.push((k("yaw"), f(1.0)))),
        with(|entries| drop(entries.pop())),
        with(|entries| set(entries, "clientId", n(256))),
        with(|entries| set(entries, "clientId", f(1.5))),
        with(|entries| set(entries, "axes", Value::Array(vec![n(0), n(0)]))),
        with(|entries| set(entries, "axes", Value::Array(vec![f(f64::NAN), n(0), n(0)]))),
        with(|entries| set(entries, "axes", Value::Array(vec![f(1e300), n(0), n(0)]))),
        with(|entries| set(entries, "yaw", Value::Plain(Wire::from("1")))),
        with(|entries| set(entries, "fire", n(1))),
        with(|entries| set(entries, "equipSlot", n(300))),
        with(|entries| set(entries, "equipSlot", f(1.5))),
        with(|entries| unkey(entries, "clientId")),
        Value::Array(vec![]),
    ];

    for (index, bad) in bad_clients.into_iter().enumerate() {
        let bytes = frame(n(1), vec![bad])?;

        assert!(decode_tick_inputs(&bytes).is_err(), "bad client {index}");
    }
    for tick in [
        n(4_294_967_296),
        f(1.5),
        Value::Plain(Wire::Nil),
        n(u64::MAX),
    ] {
        assert!(decode_tick_inputs(&frame(tick, vec![])?).is_err());
    }
    assert!(decode_tick_inputs(&encode(&Value::Plain(Wire::Nil))?).is_err());
    assert!(decode_tick_inputs(&encode(&Value::Object(vec![(k("tick"), n(1))]))?).is_err());
    assert!(
        decode_tick_inputs(&encode(&Value::Object(vec![
            (k("tick"), n(1)),
            (k("tick"), n(2)),
            (k("inputs"), Value::Array(vec![])),
        ]))?)
        .is_err()
    );
    assert!(matches!(
        decode_tick_inputs(&frame(n(1), vec![client(); MAX_CLIENTS + 1])?),
        Err(InputCodecError::TooManyInputs)
    ));
    assert!(decode_tick_inputs(&frame(n(1), vec![client(); MAX_CLIENTS])?).is_ok());

    Ok(())
}

/// Truncated, trailing and garbage bytes are rejected, and keys may arrive in any order.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    clippy::panic_in_result_fn,
    reason = "assertions are how a test fails; `?` carries setup errors"
)]
fn malformed_bytes_and_key_order() -> TestResult {
    let inputs = TickInputs {
        tick: 9,
        inputs: vec![neutral(1)],
    };
    let bytes = encode_tick_inputs(&inputs)?;
    let mut trailing = bytes.clone();

    trailing.push(0xc0);
    assert!(decode_tick_inputs(&trailing).is_err());
    assert!(decode_tick_inputs(&[]).is_err());
    assert!(decode_tick_inputs(&[0xc1]).is_err());
    for cut in 0..bytes.len() {
        assert!(
            decode_tick_inputs(bytes.get(..cut).ok_or("cut")?).is_err(),
            "cut {cut}"
        );
    }

    let mut entries = client_entries();

    entries.reverse();
    let reordered = Value::Object(vec![
        (k("inputs"), Value::Array(vec![Value::Object(entries)])),
        (k("tick"), n(2)),
    ]);
    let decoded = decode_tick_inputs(&encode(&reordered)?)?;

    assert_eq!(decoded.tick, 2);
    assert_eq!(decoded.inputs.len(), 1);

    Ok(())
}
