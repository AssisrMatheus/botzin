//! Addresses and field offsets in the unpacked executable `work/unpacked/botzin.patch.exe`, with their evidence.
//!
//! Every constant comes from Ghidra 12.1.2 decompilation (REA, `--provider ghidra`), exported to
//! `work/t-042/attempt3-static.json`; the capture confirms them by memory reads. SHA-256 of the executable:
//! `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`.

/// `Projectile::processTick(Move*)`, vtable slot `+0xdc` of the vtable at `0x727e3c`. `ECX` is the projectile.
pub const PROJECTILE_TICK: u32 = 0x004b_5a90;
/// Script `onCollision` dispatch, vtable slot `+0x1d4`; runs only for `(this+0x40 >> 1 & 1) == 0`, the server
/// instance. Stack: `[esp+4]` hit point, `[esp+8]` normal, `[esp+12]` hit object.
pub const COLLISION_DISPATCH: u32 = 0x004b_2390;
/// Console `getImageLastPower` handler: `[esp+4]` is the shooter; the power is the `f32` at shooter `+0x344`.
pub const POWER_READ: u32 = 0x004c_8130;
/// Instruction after the virtual `getMuzzleVector` call in the console handler `0x4c53a0`; the vector is at `[esp+4]`.
pub const MUZZLE_VECTOR_DONE: u32 = 0x004c_53c9;
/// `ShapeBase::applyDamage(float)`: `ECX` bot, `[esp+4]` amount; adds to the damage level at `+0x6e0` via `0x4c29e0`.
pub const APPLY_DAMAGE: u32 = 0x004c_2ec0;
/// `GameBase` tick shared by the shape classes; used as a heartbeat to run injected script on the game thread.
pub const HEARTBEAT: u32 = 0x004c_d830;
/// `Con::getReturnBuffer(size)`, used for scratch memory by the injected script call.
pub const RETURN_BUFFER: u32 = 0x0040_f817;
/// `Con::evaluate(code, echo, file)`, cdecl, reached by the console `eval` handler at `0x4421f0`.
pub const EVALUATE: u32 = 0x0040_20e0;

/// End of `Projectile::onAdd` (`0x4b2fc0`, the function whose strings name `projectile.cc` and `Projectile::onAdd`): the
/// instruction after the last copy. `0x4b3389..0x4b33b4` copy position and velocity (`this+0x764..0x77b`) into
/// `this+0x784..0x79b`, and the copies run for both instances. `ECX` is `this + 0x790` here (the copy loop left it
/// there), so the object is `ECX - 0x790`. `work/t-053/static.json`.
pub const PROJECTILE_ADD_DONE: u32 = 0x004b_33b7;
/// First instruction of the creation-path copy into the initial position and velocity; the citation of `launch`.
pub const PROJECTILE_INITIAL_COPY: u32 = 0x004b_3389;
/// Initial position (3 words) then initial velocity (3 words): the fields the copy writes.
pub const PROJECTILE_INITIAL: u32 = 0x784;
/// Words in [`PROJECTILE_INITIAL`] (position and velocity).
pub const PROJECTILE_INITIAL_WORDS: usize = 6;
/// Distance from the object to the `ECX` value at [`PROJECTILE_ADD_DONE`].
pub const ADD_DONE_ECX_BIAS: u32 = 0x790;
/// Datablock fields the launch is checked against: `(name, offset, registering addField call)`. `ProjectileData` registers
/// `velInheritFactor` at `+0x34c` (`push 0x34c` at `0x4b28a7`, name string `0x727bd0`) and `muzzleVelocity` at `+0x350`
/// (`push 0x350` at `0x4b28eb`, name string `0x727bbc`); the calls are at `0x4b28b3..0x4b28f7`.
pub const LAUNCH_FIELDS: [(&str, u32, u32); 2] = [
    ("muzzleVelocity", 0x350, 0x004b_28f7),
    ("velInheritFactor", 0x34c, 0x004b_28b3),
];
/// Names of [`LAUNCH_FIELDS`], for `verify`.
pub const LAUNCH_FIELD_NAMES: [&str; 2] = ["muzzleVelocity", "velInheritFactor"];
/// The player-tick breakpoint `0x40b55f` (the thunk the player vtable's `+0xdc` slot holds in golden-1), the stack frame
/// of which classifies a projectile tick whose own flags were not read.
pub const PLAYER_TICK_THUNK: u32 = 0x0040_b55f;
/// Unpacked executable the captures and amendments cite: SHA-256 of `work/unpacked/botzin.patch.exe`.
pub const DUMP_SHA256: &str = "18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b";
/// Retail file the dump derives from: packed `botzin.gll` as installed (T-001, `docs/research/unpacking.md`).
pub const RETAIL_GLL_SHA256: &str =
    "f5390dd9dc9b503edc064319f2e292daef37ced5a644ea1b31f3ab427bed8de7";
/// Retail files whose hash is accepted without an `exe_origin` record: `botzin.exe` as installed (the launcher).
pub const RETAIL_SHA256: [&str; 1] =
    ["9f62dda0004756af469d4845883f779e76ce02de3954ff72cfd1b5deaa40a329"];

/// `NetObject` flag word; bit 1 is `IsGhost`.
pub const OBJ_FLAGS: u32 = 0x40;
/// `SimObject::mId`, read by the dispatch at `0x4b2390` as `*(hit + 0x20)`.
pub const OBJ_ID: u32 = 0x20;
/// Pointer to the object's datablock (`Projectile` and `ShapeBase`): `0x4b5a90` reads `this[0x1d5]`.
pub const PROJECTILE_DATABLOCK: u32 = 0x754;
/// Projectile position, velocity, counter (`this[0x1d9]`, `this[0x1dc]`, `this[0x1e7]` in `0x4b5a90`).
pub const PROJECTILE_STATE: u32 = 0x764;
/// Number of words read from [`PROJECTILE_STATE`] (`0x764..=0x7a0`).
pub const PROJECTILE_STATE_WORDS: usize = 16;
/// Offset of the tick counter inside the state block (`0x79c - 0x764`, in words).
pub const COUNTER_WORD: usize = 14;
/// [`COUNTER_WORD`] as a `u32`, for address arithmetic.
pub const COUNTER_WORD_U32: u32 = 14;
/// `SimObject` name pointer, for the datablock's name.
pub const OBJ_NAME: u32 = 0x4;
/// Per-tick inputs read by `0x4b5a90`: object drag `this+0x68c`, `+0x690`, `+0x6ac`; datablock `+0x354` isBallistic,
/// `+0x358` windMod, `+0x35c`, `+0x360`, `+0x364` gravityMod, `+0x368` lifetime ticks, `+0x36c` arming ticks.
pub const TICK_FIELDS: [(&str, u32, bool); 10] = [
    ("drag", 0x68c, false),
    ("param690", 0x690, false),
    ("param6ac", 0x6ac, false),
    ("isBallistic", 0x354, true),
    ("windMod", 0x358, true),
    ("elasticity", 0x35c, true),
    ("param360", 0x360, true),
    ("gravityMod", 0x364, true),
    ("lifetimeTicks", 0x368, true),
    ("armingTicks", 0x36c, true),
];
/// The names above, for `verify`.
pub const TICK_FIELD_NAMES: [&str; 10] = [
    "drag",
    "param690",
    "param6ac",
    "isBallistic",
    "windMod",
    "elasticity",
    "param360",
    "gravityMod",
    "lifetimeTicks",
    "armingTicks",
];
/// Pointer from a scene object to its scene manager (`this[0x8d]` in `0x4b5a90`).
pub const SCENE: u32 = 0x234;
/// Pointer from the scene manager to the sky (`+0xe8`); the wind vector is three `f32` at sky `+0xed8` (`0x60b100`).
pub const SKY: u32 = 0xe8;
/// Wind vector inside the sky object.
pub const WIND: u32 = 0xed8;
/// Power of weapon slot 0: `0x4d1940` loads `shooter + 0x344 + slot * 0xcc`.
pub const POWER: u32 = 0x344;
/// Scene object world matrix: translation x at `+0xa8` (`0x5fa0b0` reads `[obj + 0xa8]`), y `+0xb8`, z `+0xc8`.
pub const POSITION: [u32; 3] = [0xa8, 0xb8, 0xc8];
/// Team id set by `setTeamId` (`0x4c4de0`) and read by `getTeamId` (`0x4c4e00`).
pub const TEAM: u32 = 0x670;
/// Damage level (`getDamageLevel` handler `0x4c8940` loads `[obj + 0x6e0]`).
pub const DAMAGE_LEVEL: u32 = 0x6e0;
/// Shape datablock pointer used by `setDamageLevel` (`0x4c29e0`: `this[0x9b]`).
pub const SHAPE_DATABLOCK: u32 = 0x26c;
/// Maximum damage inside the shape datablock (`0x4c29e0` clamps to `*(datablock + 0x78)`).
pub const MAX_DAMAGE: u32 = 0x78;
/// Datablock flag that makes `0x4c29e0` ignore damage (`*(datablock + 0x308)`).
pub const DAMAGE_DISABLED: u32 = 0x308;
/// Vtable slot of the tick (`0x727f18 - 0x727e3c`), also used to find the player tick from a player's vtable.
pub const TICK_SLOT: u32 = 0xdc;
/// Name of the `SingleCannon` projectile datablock (`script:base/server/weapons/singlecannon.cs:84`).
pub const CANNON_PROJECTILE: &str = "SingleCannonProjectile";

/// Instruction after the call to `0x497630` in `0x4b5a90` (`bin:0x4b5baf`): `EAX` is the `MissionArea` object, or 0.
/// The clamp itself is `counter = lifetime - 32` at `0x4b5bde` (T-054 Notes, "Counter clamp rule").
pub const MISSION_AREA_READ: u32 = 0x004b_5baf;
/// Offsets `0x497b60` reads from the `MissionArea`: `x`, `y`, `w`, `h` (`i32`) and `bottom` (`f32`).
pub const MISSION_AREA_FIELDS: [u32; 5] = [0x4c, 0x50, 0x54, 0x58, 0x68];
/// First citation item of every `mission_area` record: the stop that read the object.
pub const MISSION_AREA_CITE_OBJECT: &str = "bin:0x4b5baf";
/// Second citation item of every `mission_area` record: the five field reads of `0x497b60`.
pub const MISSION_AREA_CITE_FIELDS: &str = "bin:0x497b60+0x4c/0x50/0x54/0x58/0x68";
/// Ticks before the lifetime at which the clamp sets the counter (`ADD EAX,-0x20` at `0x4b5bd8`).
pub const CLAMP_TICKS: u32 = 32;

/// `calcExplosionCoverage` console handler `bin:0x4ed6c0` (T-072). At `bin:0x4ed7cf`, the `call 0x40d157` that disables the
/// target's collision, `ECX` is `target + 0x9c` (`lea ecx,[esi+0x9c]` at `0x4ed773`; `ESI` is the target found by id), so
/// the target is `ECX - 0x9c`. The handler runs only for a server target with a container (`[esi+0x98]`).
pub const COVERAGE_ENTRY: u32 = 0x004e_d7cf;
/// Distance from the target to the `ECX` value at [`COVERAGE_ENTRY`].
pub const COVERAGE_ENTRY_ECX_BIAS: u32 = 0x9c;
/// First container cast of the coverage test (explosion to the target's box centre) returned a hit: the instruction after
/// `cmp al,1; jne 0x4ed886` at `0x4ed7f8`.
pub const COVERAGE_FIRST_HIT: u32 = 0x004e_d800;
/// The cast from the explosion up by 1.0 missed: the instruction after `test al,al; jne 0x4ed898` at `0x4ed83f`. The third
/// cast (raised point to the centre) follows.
pub const COVERAGE_RAISED_MISS: u32 = 0x004e_d843;
/// Return of coverage 1.0: collision re-enabled, then `fld1` (`0x4ed886`). Reached when the first cast missed or the third
/// cast missed.
pub const COVERAGE_RETURN_ONE: u32 = 0x004e_d886;
/// Return of coverage 0.0 (`0x4ed898`, `fldz`): the up cast or the third cast hit.
pub const COVERAGE_RETURN_ZERO: u32 = 0x004e_d898;
/// Citation of every `coverage` record: the five stops it is built from.
pub const COVERAGE_CITE: &str = "bin:0x4ed7cf,bin:0x4ed800,bin:0x4ed843,bin:0x4ed886,bin:0x4ed898";
/// The paths a `coverage` record names, with their result (`true` is coverage 1.0): the stops seen between the entry and the
/// return decide it (first hit seen, raised miss seen, which return).
pub const COVERAGE_PATHS: [(&str, bool); 4] = [
    ("clear", true),
    ("up-blocked", false),
    ("over-blocked", false),
    ("over-clear", true),
];

/// `Player::applyImpulse(const Point3F& position, const Point3F& impulse)` `bin:0x4a1f30` (vtable slot `+0x1a0`): `ECX` the
/// player, `[esp+4]` the position pointer, `[esp+8]` the impulse pointer; it adds `impulse / [ecx+0x684]` to the velocity
/// at `+0x850` and stores it through `setVelocity` (`bin:0x4a1ef0`, which writes `+0x850..+0x858`).
pub const APPLY_IMPULSE: u32 = 0x004a_1f30;
/// Player velocity (`bin:0x4a1ef0` stores `+0x850`, `+0x854`, `+0x858`), three consecutive words.
pub const VELOCITY: u32 = 0x850;
/// Player mass (`bin:0x4a1f30` divides the impulse by `[ecx+0x684]`).
pub const MASS: u32 = 0x684;
/// Citation of every `push` record.
pub const PUSH_CITE: &str = "bin:0x4a1f30+esp8,bin:0x4a1f30+0x684,bin:0x4a1ef0+0x850/0x854/0x858";
/// Citation of every `motion` record: the player tick that read it, position and velocity.
pub const MOTION_CITE: &str = "bin:0x40b55f+0xa8/0xb8/0xc8,bin:0x4a1ef0+0x850/0x854/0x858";
/// `motion` samples taken per pushed bot after the impulse (T-072).
pub const MOTION_TICKS: usize = 30;
