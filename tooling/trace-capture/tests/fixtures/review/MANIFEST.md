# Review fixtures for `trace-capture verify` (T-052, oracle of T-053)

Everything here is **synthetic**: hand-made run directories in the golden-1 format plus the records T-053 adds.
Values and the invented addresses marked below are not from a game trace ([release asset staging](../../../../../docs/specs/release/versions.md#static-release-staging)); the only real numbers
are the two SHA-256 values in `run.txt` (the unpacked dump `18a1eb2e…e46b` of `docs/research/unpacking.md`, and the
retail `botzin.exe` `9f62dda0…a329`, both already in `docs/research/`). Do not edit these files or the tests in
`../../review_fixtures.rs` to make `verify` pass; change `verify`, not the fixtures (`architecture/validation.md`,
"Protecting the oracle").

`base/` is the good fixture: `run.txt`, `shot-1.txt`, `shot-2.txt`, `shot-3.txt`. Every other directory is `base/`
with the listed files replaced; `cargo test --test review_fixtures manifest_matches_diffs` checks that the files that
differ are exactly the ones in the table below, and that every directory has a row.

## How the tests run

`trace-capture verify <dir> [--scenario <name>]` (binary, so the library API stays free to change). Each broken
fixture must give exit status `1` (not `2`), print a line `FAIL <n> <check>: <message>` where `<check>` is the name in
the "check" column, the message contains every word in the "message must contain" column (case-insensitive), and, when
a shot is listed, the text `shot <N>`. `base/` must give exit status `0` and a last line `PASS`. The scenario named
`golden-2` adds a fifth check called `scenario`, run only when `--scenario` is given.

Existing checks keep their names and order: `provenance`, `shots`, `trajectory`, `damage`.

## Record syntax: new and changed records

One record per line as in `src/trace.rs` (`key value... @citation`; a citation is a comma-separated list; in a shot
file every citation list must still start with `bin:0x`). Words are `0x%08x`; floats are f32 bit patterns.

### `run.txt`

- `exe_origin <retail_sha256> <derivation>`: required when `exe_sha256` is not one of the retail hashes
  (`9f62dda0004756af469d4845883f779e76ce02de3954ff72cfd1b5deaa40a329`, `botzin.exe` as installed). `retail_sha256`
  must be 64 hex digits. If `exe_sha256` is retail the record is optional.
- `write <address> <hexbytes> <tick> <reason...>`: `address` is a `0x` word, `hexbytes` even-length hex, `tick` a
  **decimal integer** (the server tick at which the write ran; `heartbeat` or any non-number fails), `reason` one or
  more tokens (at least one). `writes <n>` still counts them.
- `effect <write-index> <player-object> <call>` with citation `script:<path>:<line>`: a state change made by the
  write at 1-based `write-index`. A write whose reason starts with `Con::evaluate` needs at least one `effect`
  referencing it, and each effect must reference an existing write.

### Shot files

- `shooter <object>` (cite `bin:0x4c8130+esp4`): the shooter, the first stack argument of the power read. Exactly one.
- `field muzzleVelocity <f32>` and `field velInheritFactor <f32>`: datablock values (cite `bin:0x…` then `script:…`).
  Addresses `bin:0x4b4c20+0x34c` / `+0x350` are invented for the fixture; the real ones are T-053's to find.
- `object <address> <class> <basis> <value>`: classification of every projectile object ticked in the shot window.
  `class` is `server` or `ghost`. `basis` is `flags` (value is the `+0x40` flags word read from that object; bit 1
  `IsGhost` set means ghost, clear means server; cite `bin:0x4b5a90+0x40`), or `stackframe` (ghost only; value is
  the ESP of the matching player-tick frame; cite `bin:0x40b55f`; a `HYPOTHESIS` the verifier may print as a
  caveat), or `none` (value `-`, no evidence). `none`, or a class contradicting its flags, fails.
- `ticked <address> <first-counter> <count>` (cite `bin:0x4b5a90`): every object whose tick ran between the fire
  path and the end of the shot, including the server object. Each needs exactly one `object` record; exactly one
  `object` per shot is `server` and it is the object of the `tick` records; its `count` equals the number of `tick`
  records.
- `launch` keeps its words (equal to the first `tick`) but its citation must start with `bin:0x`, must not be the
  tick `bin:0x4b5a90…`, and names a creation-path instruction (`bin:0x4b4c20+0x784` here is **invented**).
- Launch velocity (the three velocity words of `launch`) must equal `aim x muzzleVelocity x power` within 1e-3
  relative error of the vector length per component (`velInheritFactor` is 0 in these fixtures; a nonzero factor
  would need a shooter velocity record that T-053 defines).
- `tick` citation list must contain `bin:0x4b5a90+0x40` (the flags read), besides `bin:0x4b5a90+0x764`. Every float
  of a `tick` and of `launch`/`impact` must be finite.
- `bot` and `damage`: the `disabled` word's citation must carry a width suffix, `bin:0x4c29e0+0x78/0x308:u8` (or
  `:u32`); a citation for the `0x308` field without a suffix fails. Damage `before` must equal that bot's last
  recorded level: the `bot` record of the same shot, or the `after` of an earlier `damage` in the same shot.
- A flight needs at least 2 `tick` records. A damage whose `before + amount` exceeds `max` must have `after == max`
  (the existing `engine_damage` clamp).

### The `golden-2` scenario (`--scenario golden-2`, check `scenario`)

Over all shots in the run: (s1) some shot has 45 or more `tick` records; (s2) some `damage` targets a bot other than
that shot's `shooter`; (s3) at least 3 distinct aim pitches, where pitch is `asin(aim.z)` and two pitches are equal
when within 0.01 rad; (s4) some `damage` has `after` equal to `max` (the bot is dead).

`base/` summary: 3 shots, A (`0x04297c50`) and B (`0x0429a1b0`), pitches 0.30, 0.45 and 0.60 rad, flights of 20, 28
and 45 ticks, shot 1 and 2 with one companion each (flags-based and stack-frame-based), damage B 0 to 80, A 0 to 40,
B 80 to 100 (clamped, kill).

## The MissionArea counter clamp (T-061, oracle of T-062)

Spec: `docs/tasks/open/T-054-golden-2-long-arcs-second-bot.md`, Notes "Counter clamp rule". Every `shot-*.txt` of `base/`
(and of every fixture above) now carries two records, read 1 just before `launch`, read 2 just before `impact`:

`mission_area <object> <x> <y> <w> <h> <bottom> @bin:0x4b5baf,bin:0x497b60+0x4c/0x50/0x54/0x58/0x68`

`base/` area (**synthetic**, not `world_1.mis`): object `0x04112340`, `x = y = -512` (`0xfffffe00`), `w = h = 1024`
(`0x00000400`), `bottom = 10.0` (`0x41200000`). Every tick position of the base is inside it. With `lifetimeTicks`
`0x1d4` (`L = 468`) the clamp value is `T = L - 32 = 436`. `k*` fixtures keep the clamp-relevant words in shots 1 to 3
as stated in the row; each differs from `base/` only in the listed files, and every other shot file is the base copy.
The `p*` fixtures must give exit 0, `PASS 3 trajectory` and a last line `PASS`. The edited tick positions and counters are
invented; shot 2's tick sample 10 is moved to `x = 2000` (outside, `x > x + w = 512`) where a row says "outside".

"Message must contain" words are an oracle decision: T-062 keeps the existing counter and impact messages
(`expected <n>, tick skipped or repeated`; `... field impact: sample after the dispatch or a gap before it`) and adds
messages that name `mission_area` (records, citation words) and the object's lifetime (`k12`). Rows `k1` and `k4` and
`k11` are already rejected by today's `verify` (the counter jump); they pin that the clamp rule must not accept them.

## First-tick impact and respawn reset (T-068, oracle of T-069)

All additions are synthetic. A one-tick flight requires impact at the predicted counter, `armingTicks` below it, and
an impact within `1.05 × |v| × 0.032` of the tick position (tick and cast `bin:0x4b5a90`, `0x5fbff0`). A reset requires
zero before, a last level at max, and movement over 1.0 unit: `bin:0x4a2ec0`, `bin:0x4c29e0`, `game.cs:701-702`.
In `q2` and `r7`–`r9`, shot 1 kills B, and shot 2 reads B at max before the reset; `r6` instead leaves B below max.
`r9` resets to zero with zero damage, then wrongly starts its next damage at 1. No new shot caveats are allowed.

## Rows

| id  | directory | files changed                            | check        | message must contain       | shot | defect                                                                   |
| --- | --------- | ---------------------------------------- | ------------ | -------------------------- | ---- | ------------------------------------------------------------------------ |
| 1a  | `1a`      | `run.txt`                                | `provenance` | write, tick                |      | write record with tick `heartbeat`                                       |
| 1b  | `1b`      | `run.txt`                                | `provenance` | write, effect              |      | `Con::evaluate` write with no `effect` records                           |
| 1c  | `1c`      | `run.txt`                                | `provenance` | write, reason              |      | write missing its reason (T-053 also rejects missing address or bytes)   |
| 1d  | `1d`      | `run.txt`                                | `provenance` | exe_origin                 |      | exe hash not retail and no `exe_origin` record                           |
| 2a  | `2a`      | `shot-1.txt`                             | `trajectory` | object                     | 1    | a projectile ticked in the shot window not listed as `object`            |
| 2b  | `2b`      | `shot-1.txt`                             | `trajectory` | object, class              | 1    | listed companion with no class evidence (`none`)                         |
| 2c  | `2c`      | `shot-1.txt`                             | `trajectory` | object, server             | 1    | two objects classified server in one shot                                |
| 3a  | `3a`      | `shot-1.txt`                             | `trajectory` | launch                     | 1    | `launch` cited at `bin:0x4b5a90+0x764` (the tick)                        |
| 3b  | `3b`      | `shot-2.txt`                             | `trajectory` | launch, velocity           | 2    | launch velocity y 2% off aim x muzzleVelocity x power                    |
| 4a  | `4a`      | `shot-2.txt`                             | `trajectory` | tick, finite               | 2    | NaN in position x of tick counter 3                                      |
| 4b  | `4b`      | `shot-2.txt`                             | `provenance` | bot                        | 2    | bot record missing its last field (`disabled`)                           |
| 4c  | `4c`      | `shot-3.txt`                             | `damage`     | before                     | 3    | damage `before` 70 where the bot's last level is 80                      |
| 4d  | `4d`      | `shot-1.txt`                             | `provenance` | disabled, width            | 1    | bot `disabled` field citation without the `:u8` width                    |
| 4e  | `4e`      | `shot-2.txt`                             | `trajectory` | tick, flags                | 2    | tick counter 5 without the `bin:0x4b5a90+0x40` citation                  |
| 4f  | `4f`      | `shot-1.txt`                             | `trajectory` | tick, impact, counter      | 1    | truncated flight: ticks 1-19 dropped, base impact (counter 20) kept      |
| 4g  | `4g`      | `shot-3.txt`                             | `damage`     | after                      | 3    | before 80 + amount 35 > max 100 but `after` is 115                       |
| s1  | `s1`      | `shot-3.txt`                             | `scenario`   | flight, 45                 |      | longest flight is 44 ticks (base: 45)                                    |
| s2  | `s2`      | `shot-1.txt`, `shot-2.txt`, `shot-3.txt` | `scenario`   | damage, shooter            |      | every damage hits its own shooter (the `shooter` records swapped)        |
| s3  | `s3`      | `shot-3.txt`                             | `scenario`   | pitch                      |      | shot 3 re-aimed to pitch 0.45, equal to shot 2: 2 distinct pitches       |
| s4  | `s4`      | `shot-3.txt`                             | `scenario`   | kill                       |      | shot 3 damage amount 15 (80 to 95): no bot reaches max                   |
| k1  | `k1`      | `shot-2.txt`                             | `trajectory` | counter, expected 10       | 2    | counter jumps 9 to `L-32` while the previous position is inside          |
| k2  | `k2`      | `shot-2.txt`                             | `trajectory` | counter, expected 436      | 2    | sample 10 outside, `n < L-32`, counter contiguous (missing clamp)        |
| k3  | `k3`      | `shot-2.txt`                             | `trajectory` | counter, expected 436      | 2    | sample 10 outside, counter jumps to `L-31`, not `L-32`                   |
| k4  | `k4`      | `shot-2.txt`                             | `trajectory` | counter, expected 11       | 2    | null area (both reads), sample 10 outside, counter jumps to `L-32`       |
| k5  | `k5`      | `shot-2.txt`                             | `trajectory` | mission_area               | 2    | both `mission_area` records missing from shot 2                          |
| k6a | `k6a`     | `shot-1.txt`                             | `trajectory` | mission_area               | 1    | read 1 missing, read 2 present                                           |
| k6b | `k6b`     | `shot-3.txt`                             | `trajectory` | mission_area               | 3    | read 2 missing, read 1 present                                           |
| k7  | `k7`      | `shot-1.txt`                             | `trajectory` | mission_area               | 1    | the two reads disagree: read 2 has `w` 1023, read 1 has 1024             |
| k8  | `k8`      | `shot-1.txt`                             | `trajectory` | mission_area, bin:0x4b5baf | 1    | read 1 citation lacks `bin:0x4b5baf`                                     |
| k9  | `k9`      | `shot-2.txt`                             | `trajectory` | mission_area, 0x68         | 2    | read 2 citation lacks `bin:0x497b60+0x68` (ends at `+0x58`)              |
| k10 | `k10`     | `shot-1.txt`                             | `trajectory` | impact                     | 1    | last tick sample outside, `n < L-32`, impact counter is `n` (20)         |
| k11 | `k11`     | `shot-1.txt`                             | `trajectory` | impact                     | 1    | last tick sample inside, impact counter is `L-32` (436)                  |
| k12 | `k12`     | `shot-3.txt`                             | `trajectory` | lifetime                   | 3    | legitimate clamp after sample 5, then ticks reach counter 474 (`>= L`)   |
| p1  | `p1`      | `shot-2.txt`                             | accepted     |                            |      | legitimate clamp: sample 10 outside, next counter `L-32`, then `+1`      |
| p2  | `p2`      | `shot-2.txt`                             | accepted     |                            |      | sample 10 at `x = 512.0` exactly `x + w`: inside, counters contiguous    |
| p3  | `p3`      | `shot-2.txt`                             | accepted     |                            |      | samples 10 to 27 outside: one clamp, then `n >= L-32` and no clamp       |
| p4  | `p4`      | `shot-2.txt`                             | accepted     |                            |      | samples exactly on `x` (-512), `y + h` (512), `bottom` (10.0), `y`       |
| p5  | `p5`      | `shot-1.txt`                             | accepted     |                            |      | last tick sample outside, impact counter `L-32` (clamp on the last tick) |

| q1 | `q1` | `shot-1.txt` | accepted | | | one tick, armed impact within reach |
| q2 | `q2` | `shot-1.txt`, `shot-2.txt` | accepted | | | kill in shot 1, moved reset in shot 2 |
| r1 | `r1` | `shot-1.txt` | `trajectory` | impact | 1 | one tick, impact counter 2 |
| r2 | `r2` | `shot-1.txt` | `trajectory` | impact | 1 | one tick, no impact |
| r3 | `r3` | `shot-1.txt` | `trajectory` | reach | 1 | impact beyond one tick reach |
| r4 | `r4` | `shot-1.txt` | `trajectory` | armingTicks | 1 | armingTicks equals impact counter |
| r5 | `r5` | `shot-1.txt` | `trajectory` | armingTicks | 1 | armingTicks missing |
| r6 | `r6` | `shot-2.txt` | `damage` | field before | 2 | reset when last level is below max |
| r7 | `r7` | `shot-1.txt`, `shot-2.txt` | `damage` | field before | 2 | nonzero before after kill |
| r8 | `r8` | `shot-1.txt`, `shot-2.txt` | `damage` | field before | 2 | reset at unchanged position |
| r9 | `r9` | `shot-1.txt`, `shot-2.txt` | `damage` | field before | 2 | next record breaks chain after reset |

Row `4f` was rewritten 2026-10-30 by re-architect (T-069 Review): its T-052 form, one tick with an armed impact in reach,
is legal under Rule A (`bin:0x4b5a90`, same shape as `q1`). It now pins the defect it stood for, a recording that lost
ticks: one tick kept, the base impact (counter 20, base position) unchanged.

Rows `k*` and `p*` are the T-061 fixtures; the `p*` tests (`accepts_p*`) require exit 0 and `PASS 3 trajectory`.

Rows 4b and 4g are already caught by today's `verify` (their tests pass once un-ignored); they stay to pin the check
name and the field words T-053 must keep. Every other broken fixture is accepted by today's `verify`, which is the gap.
