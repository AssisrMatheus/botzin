//! The desync hash: a 64-bit FNV-1a over a canonical encoding of [`MatchState`] (ADR 0011, "Rollback
//! state").
//!
//! The encoding walks the type's `Serialize` implementation, so it follows the field order of the Rust types
//! and covers every field, including any a later schema version adds. Integers are written little-endian,
//! `f32` and `f64` as their bit patterns, strings and sequences with a length prefix, enum variants by index
//! and options with a tag byte. No text, no maps (the state holds none) and no platform-dependent value is
//! involved, so every peer computes the same hash for the same state (INV-NET-002).

use botzin_game_schema::state::MatchState;
use serde::ser::{
    self, Serialize, SerializeMap, SerializeSeq, SerializeStruct, SerializeStructVariant,
    SerializeTuple, SerializeTupleStruct, SerializeTupleVariant,
};

/// FNV-1a 64-bit offset basis.
const OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
/// FNV-1a 64-bit prime.
const PRIME: u64 = 0x0000_0100_0000_01b3;

/// A running FNV-1a hash.
#[derive(Clone, Copy, Debug)]
pub struct Fnv(u64);

impl Fnv {
    /// A hash of nothing.
    #[must_use]
    pub const fn new() -> Self {
        Self(OFFSET)
    }

    /// Mixes `bytes` in.
    pub fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 = (self.0 ^ u64::from(*byte)).wrapping_mul(PRIME);
        }
    }

    /// The hash so far.
    #[must_use]
    pub const fn finish(self) -> u64 {
        self.0
    }
}

impl Default for Fnv {
    /// A hash of nothing.
    fn default() -> Self {
        Self::new()
    }
}

/// Serialisation never fails for the state types, but the trait needs an error type.
#[derive(Debug, thiserror::Error)]
#[error("cannot hash: {0}")]
pub struct HashError(String);

impl ser::Error for HashError {
    /// Wraps a custom message.
    fn custom<T: core::fmt::Display>(message: T) -> Self {
        Self(message.to_string())
    }
}

/// Writes a length prefix.
fn write_len(hash: &mut Fnv, len: usize) {
    hash.write(&u64::try_from(len).unwrap_or(u64::MAX).to_le_bytes());
}

/// A serde serializer that feeds a [`Fnv`].
struct HashSerializer<'a>(&'a mut Fnv);

impl ser::Serializer for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;
    type SerializeSeq = Self;
    type SerializeTuple = Self;
    type SerializeTupleStruct = Self;
    type SerializeTupleVariant = Self;
    type SerializeMap = Self;
    type SerializeStruct = Self;
    type SerializeStructVariant = Self;

    fn serialize_bool(self, v: bool) -> Result<(), HashError> {
        self.0.write(&[u8::from(v)]);
        Ok(())
    }

    fn serialize_i8(self, v: i8) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_i16(self, v: i16) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_i32(self, v: i32) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_i64(self, v: i64) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_u8(self, v: u8) -> Result<(), HashError> {
        self.0.write(&[v]);
        Ok(())
    }

    fn serialize_u16(self, v: u16) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_u32(self, v: u32) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_u64(self, v: u64) -> Result<(), HashError> {
        self.0.write(&v.to_le_bytes());
        Ok(())
    }

    fn serialize_f32(self, v: f32) -> Result<(), HashError> {
        self.0.write(&v.to_bits().to_le_bytes());
        Ok(())
    }

    fn serialize_f64(self, v: f64) -> Result<(), HashError> {
        self.0.write(&v.to_bits().to_le_bytes());
        Ok(())
    }

    fn serialize_char(self, v: char) -> Result<(), HashError> {
        self.0.write(&u32::from(v).to_le_bytes());
        Ok(())
    }

    fn serialize_str(self, v: &str) -> Result<(), HashError> {
        write_len(self.0, v.len());
        self.0.write(v.as_bytes());
        Ok(())
    }

    fn serialize_bytes(self, v: &[u8]) -> Result<(), HashError> {
        write_len(self.0, v.len());
        self.0.write(v);
        Ok(())
    }

    fn serialize_none(self) -> Result<(), HashError> {
        self.0.write(&[0]);
        Ok(())
    }

    fn serialize_some<T: ?Sized + Serialize>(self, value: &T) -> Result<(), HashError> {
        self.0.write(&[1]);
        value.serialize(self)
    }

    fn serialize_unit(self) -> Result<(), HashError> {
        Ok(())
    }

    fn serialize_unit_struct(self, _name: &'static str) -> Result<(), HashError> {
        Ok(())
    }

    fn serialize_unit_variant(
        self,
        _name: &'static str,
        variant_index: u32,
        _variant: &'static str,
    ) -> Result<(), HashError> {
        self.0.write(&variant_index.to_le_bytes());
        Ok(())
    }

    fn serialize_newtype_struct<T: ?Sized + Serialize>(
        self,
        _name: &'static str,
        value: &T,
    ) -> Result<(), HashError> {
        value.serialize(self)
    }

    fn serialize_newtype_variant<T: ?Sized + Serialize>(
        self,
        _name: &'static str,
        variant_index: u32,
        _variant: &'static str,
        value: &T,
    ) -> Result<(), HashError> {
        self.0.write(&variant_index.to_le_bytes());
        value.serialize(self)
    }

    fn serialize_seq(self, len: Option<usize>) -> Result<Self, HashError> {
        write_len(self.0, len.unwrap_or(0));
        Ok(self)
    }

    fn serialize_tuple(self, _len: usize) -> Result<Self, HashError> {
        Ok(self)
    }

    fn serialize_tuple_struct(self, _name: &'static str, _len: usize) -> Result<Self, HashError> {
        Ok(self)
    }

    fn serialize_tuple_variant(
        self,
        _name: &'static str,
        variant_index: u32,
        _variant: &'static str,
        _len: usize,
    ) -> Result<Self, HashError> {
        self.0.write(&variant_index.to_le_bytes());
        Ok(self)
    }

    fn serialize_map(self, len: Option<usize>) -> Result<Self, HashError> {
        write_len(self.0, len.unwrap_or(0));
        Ok(self)
    }

    fn serialize_struct(self, _name: &'static str, _len: usize) -> Result<Self, HashError> {
        Ok(self)
    }

    fn serialize_struct_variant(
        self,
        _name: &'static str,
        variant_index: u32,
        _variant: &'static str,
        _len: usize,
    ) -> Result<Self, HashError> {
        self.0.write(&variant_index.to_le_bytes());
        Ok(self)
    }
}

impl SerializeSeq for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_element<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

impl SerializeTuple for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_element<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

impl SerializeTupleStruct for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_field<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

impl SerializeTupleVariant for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_field<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

impl SerializeMap for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_key<T: ?Sized + Serialize>(&mut self, key: &T) -> Result<(), HashError> {
        key.serialize(HashSerializer(self.0))
    }

    fn serialize_value<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

impl SerializeStruct for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_field<T: ?Sized + Serialize>(
        &mut self,
        _key: &'static str,
        value: &T,
    ) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

impl SerializeStructVariant for HashSerializer<'_> {
    type Ok = ();
    type Error = HashError;

    fn serialize_field<T: ?Sized + Serialize>(
        &mut self,
        _key: &'static str,
        value: &T,
    ) -> Result<(), HashError> {
        value.serialize(HashSerializer(self.0))
    }

    fn end(self) -> Result<(), HashError> {
        Ok(())
    }
}

/// The desync hash of a match state.
///
/// Two states hash equal when they are equal field by field (floats by bit pattern). Peers exchange this hash
/// to detect a desync (ADR 0006).
#[must_use]
pub fn state_hash(state: &MatchState) -> u64 {
    let mut hash = Fnv::new();

    // A `HashSerializer` cannot fail for plain data; a failure would be a type that refuses to serialise,
    // which the compiler's `Serialize` derive rules out for `MatchState`.
    let outcome = state.serialize(HashSerializer(&mut hash));

    debug_assert!(outcome.is_ok(), "MatchState serialises");
    hash.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// The FNV-1a implementation matches the published 64-bit test vectors.
    fn fnv_matches_the_published_vectors() {
        let mut empty = Fnv::new();

        empty.write(b"");
        assert_eq!(empty.finish(), 0xcbf2_9ce4_8422_2325);
        let mut a = Fnv::new();

        a.write(b"a");
        assert_eq!(a.finish(), 0xaf63_dc4c_8601_ec8c);
        let mut foobar = Fnv::new();

        foobar.write(b"foobar");
        assert_eq!(foobar.finish(), 0x8594_4171_f739_67e8);
    }
}
