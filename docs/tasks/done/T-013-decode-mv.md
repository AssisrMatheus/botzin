# T-013: Decode the `.mv` payload

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** a decoder reads all 11 `.mv` files to the last byte, and its field layout matches the reader function found in the dump (address cited)
- **Attempts:** 1/3
- **Depends on:** T-004

## Objective

Answer Q11 part 1: find the `Movie` file reader in `work/unpacked/botzin.patch.exe` and decode the payload.

## Done when

- [x] Reader address and layout in `research/asset-formats.md`
- [x] `@botzin/asset-headers` decodes the payload

## Notes / evidence

`movie.cc` string at `0x72608c`; `0x49a299` is only a position setter. Low MVP priority unless the MVP map uses a movie actor.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** followed the stream calls instead of the `movie.cc` string. `0x49a299` belongs to an unrelated function, so the `.mv` code was found from `Movie::save` (`bin:0x49a360`, `RTDynamicCast` to `Actor`, a `BitStream(3000, 3000)`, `FileStream` write) and its reader `Movie::addActor` (`bin:0x499ca0`: per record `u32 slot`, `u32 size`, bytes, matched against the actor's slot). The payload is `Actor::readKeys` (`bin:0x4736a0`): `u16` count, then per key `u2` type (1 transform, 2 script), `u16` tick, and the key body (`bin:0x471320`, `0x4713a0`); strings use stock `BitStream::readString` with the engine's Huffman table (`bin:0x71f5d8`, equal to stock). Ghidra had not made functions for the vtable-only methods (`0x4712d0`, `0x471320` and others), so those came from `objdump -d` of the same file.
- **Oracle:** `pnpm --filter @botzin/asset-headers start scan work/assets/data/movies --all` -> `result: PASS ... mv 11/11 files parsed`; `bun test` in the workspace has the same check (`src/mv.test.ts`).
- **Output:** every file ends with fewer than 8 zero bits left and the byte count equals the size word; `platform1.mv` uses 1236 of 1240 bits; scripts decode to readable code (`$ThisActor.enableEmitter(0,true);`).
- **Learned:** the old "header" words are record count, slot and payload size. `Actor::advanceTime` (`bin:0x473790`) plays the keys: 32 ms per tick, mode 0 linear or 1 spline, `length` and `cyclic` fields loop it, script keys run with `$ThisActor` set. Full notes in `research/asset-formats.md` (`.mv`).
- **Next:** none for this task; a loader for the MVP's `dirigible2` can call `decodeMv`.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `result: PASS ... mv 11/11 files parsed` (to the last byte, size word matches). Reader
  `Actor::readKeys` `bin:0x4736a0` via `Movie::addActor` `bin:0x499ca0`; writer `Movie::save` `bin:0x49a360`. Script
  strings are Huffman-coded with the engine's table (`bin:0x71f5d8`), read from the unpacked exe at run time. Follow-up
  T-070: asset-pack marks `dirigible2.mv` decoded.
