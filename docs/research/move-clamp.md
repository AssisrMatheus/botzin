# Move input legality

T-133; static evidence from the unpacked `work/unpacked/botzin.patch.exe` (SHA-256
`18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`). REA with Ghidra 12.1.2
decompiled `bin:0x48c870` and `bin:0x48c7e0`; Ghidra did not identify `bin:0x48c790` as a procedure.
The instructions at `0x48c790..0x48c7c9` are visible in `objdump`, and the axis sequence is also inlined
at `0x48c8a8..0x48c8f2`. Both stock references, `vendor/Torque-Marble-Blast-Gold/engine/game/gameConnectionMoves.cc`
and `vendor/tge14/$HWNDPARENT/engine/game/gameConnectionMoves.cc`, have the same range and lattice operations.

- Each axis below -1 packs as 0; above 1 packs as 32; otherwise it packs as truncation of `(x + 1) * 16`.
  It decodes as `(packed - 16) / 16` (`bin:0x48c790`, `bin:0x48c82a..0x48c84b`).
- Each angle packs the low 16 bits of truncation of `angle * 10430.378350470453` (`bin:0x48c874..0x48c8a3`,
  constant `bin:0x723d98`); decode sign-extends those bits and multiplies by `9.587379924285257e-05`,
  storing an f32 (`bin:0x48c7e1..0x48c827`, constant `bin:0x723d88`). The instructions keep intermediates in
  x87 registers. The port uses f64 intermediates and converts invalid or overflowing angle conversions to zero;
  non-finite axes become neutral (NaN) or the corresponding endpoint (infinity). These defensive inputs do not
  come from the original's normal input path.
- The current simulation consumes only axes x and y, yaw, pitch, fire and jump; z is not used. The reduction is
  applied where movement reads the axes and angles, including rollback and direct player steps, without allocating.
  The 30-tick `forward_five_moves_exactly_as_far_as_one` test checks the movement result.

Angle encoding is not generally idempotent after decoding to f32: rounding can put a decoded angle just below its
integer encoding boundary. For example, applying the original encode operation again can select the adjacent code.
T-125's off-lattice detection must test lattice membership independently of whether re-encoding changes the value.

`script:base/server/game.cs:1185` dispatches the equip command to `Player::equipItem`; the latter looks up a tray
entry and uses it if it is an object, otherwise unequips (`script:base/server/player.cs:1436`).
