//! `Lightning` and `LightningData` (T-203): the strike schedule, the strike point, the thunder, the bolt build.
//!
//! Botzin's `Lightning` is stock Torque 1.4 (`vendor/tge14/$HWNDPARENT/engine/game/fx/lightning.cc`; Marble Blast's copy
//! differs in formatting and lacks `strikeTextures[i].setClamp(false)`). The field table is stock in
//! `bin:0x501150..0x5014be` (`strikesPerMinute` `+0x26c` S32, `strikeWidth` `+0x270`, `chanceToHitTarget` `+0x274`,
//! `strikeRadius` `+0x278`, `boltStartRadius` `+0x27c`, `color` `+0x280`, `fadeColor` `+0x290`, `useFog` `+0x2a0`), and so are
//! the constructor's defaults (`bin:0x501260`: 12, 2.5, 0.5, 20, 20, white, `0.1 0.1 1 1`, fog on, scale `512 512 300`).
//! Full evidence: `docs/research/lightning.md`.
//!
//! # What a strike does to the game: nothing
//!
//! `Lightning::strikeRandomPoint` (`bin:0x503960`) calls `Lightning::applyDamage` (`bin:0x501a90`) on the object it
//! picks, and that only runs the script `LightningData::applyDamage` through `Con::executef(datablock, 5, "applyDamage",
//! ..)` (`bin:0x501b43`). Botzin's scripts and DSOs define no such method (`LightningStorm` in
//! `script:base/server/environment.cs:41` has only `strikeTextures` and `thunderSounds`), and the engine registers no
//! other `applyDamage` for `LightningData` (the one at `bin:0x7099ce` is `ShapeBase`'s), so the call finds no function and
//! nothing happens. A strike is therefore presentation: this module holds no state, takes the match seed and the tick as
//! arguments, and every peer computes the same strikes (INV-NET-002). The server's schedule and picks and the clients'
//! bolt builds are one pure function of `(seed, strike index)` here.
//!
//! # Randomness
//!
//! The original draws from `gRandGen` (seeded from the clock) and `sgRandom` (`MathUtils::randomDir`, a fixed seed), so
//! its strikes cannot be replayed. ADR 0011 does not ask for its sequence: each draw here is
//! [`crate::rng::draw_keyed`] of `(seed, strike, bolt, purpose, counter)`, with the stock rule for every use.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{Life, MatchState, TurnPhase};

use crate::access::turn_client_id;
use crate::damage_model::WorldBox;
use crate::dmath::{cosf, sin_cosf};
use crate::rng::draw_keyed;

/// One server tick in ms (`TickMs`; `bin:0x504a61` `add [esi+0x2a8],0x20`).
pub const TICK_MS: u32 = 32;
/// Bolts per strike (`Strike::bolt[3]`; the render loop `bin:0x50486a` counts 3, the Strike is `0x478` bytes).
pub const BOLTS_PER_STRIKE: usize = 3;
/// `Strike::deathAge` (`bin:0x5056d1` loads the float at `ds:0x72f31c`).
pub const STRIKE_DEATH_AGE: f32 = 1.6;
/// `bolt[i].lifetime` (`bin:0x505817` `fld1`).
const BOLT_LIFETIME: f32 = 1.0;
/// `bolt[i].fadeTime` (`bin:0x505821`, float at `ds:0x721f8c`).
const BOLT_FADE_TIME: f32 = 0.2;
/// The upper bound of `bolt[i].renderTime = randF(0.0, 0.25)` (`bin:0x7252b0`, a double).
const RENDER_TIME_MAX: f32 = 0.25;
/// `numMajorNodes` of a strike's bolt (`bin:0x5057f1` `mov [esi+0xc],0xa`).
const MAJOR_NODES: usize = 10;
/// `maxMajorAngle` (`bin:0x5057f8`, float `30.0` at `ds:0x7282d8`).
const MAJOR_ANGLE: f32 = 30.0;
/// `numMinorNodes` (`bin:0x5057fb` `mov [esi+0x14],0x4`).
const MINOR_NODES: usize = 4;
/// `maxMinorAngle` (`bin:0x505802`, float `15.0` at `ds:0x7282d0`).
const MINOR_ANGLE: f32 = 15.0;
/// A split's `numMajorNodes`, `maxMajorAngle`, `numMinorNodes`, `maxMinorAngle` (`createSplit`, `bin:0x504b9c..0x504c76`).
const SPLIT_MAJOR_NODES: usize = 3;
/// See [`SPLIT_MAJOR_NODES`]: `maxMajorAngle` 30 (`ds:0x7282d8`).
const SPLIT_MAJOR_ANGLE: f32 = 30.0;
/// See [`SPLIT_MAJOR_NODES`]: `numMinorNodes` 3.
const SPLIT_MINOR_NODES: usize = 3;
/// See [`SPLIT_MAJOR_NODES`]: `maxMinorAngle` 10 (`ds:0x72239c`).
const SPLIT_MINOR_ANGLE: f32 = 10.0;
/// The depth `startSplits` hands to `createSplit` (`bin:0x5052b2` `push 0x4`).
const SPLIT_DEPTH: u32 = 4;
/// `startSplits` skips a node when `randF() > 0.3` (`bin:0x5050e0`, double `0.3` at `ds:0x728cd8`).
const SPLIT_CHANCE: f32 = 0.3;
/// `createSplit` stops when `randF() > 0.70` (`bin:0x504b8b`, double `0.7` at `ds:0x72f310`).
const SPLIT_CONTINUE: f32 = 0.7;
/// The width factor of a split and of its children (`bin:0x5052a1`, `bin:0x504ea7`: `* 0.30`).
const SPLIT_WIDTH_FACTOR: f32 = 0.3;
/// `createSplit` raises a narrower split to this width (`bin:0x504b9c`, float `0.75` at `ds:0x723014`).
const SPLIT_MIN_WIDTH: f32 = 0.75;
/// The speed of sound `scheduleThunder` divides the distance by (`bin:0x502651`, double `330.0` at `ds:0x72f2b8`).
pub const THUNDER_SPEED: f32 = 330.0;
/// A thunder due within this many seconds plays at once (`bin:0x50265f`, double `0.03` at `ds:0x72f2a8`).
const THUNDER_NOW: f64 = 0.03;
/// `FloatBits` of `writeFloat(f, PositionalBits)` in `LightningStrikeEvent::pack` (`bin:0x5020fb` `push 0xa`).
const POSITIONAL_BITS: u32 = 10;
/// The bytes of one segment record [`emit_strike`] writes: 20 `f32` (little-endian).
pub const RECORD_BYTES: usize = 80;
/// The `f32`s of one segment record.
pub const RECORD_FLOATS: usize = 20;
/// The `f32`s in [`Rule::from_le_bytes`]'s parameter block.
pub const PARAM_FLOATS: usize = 20;

/// Which random use a draw serves; part of the key so uses never share draws.
#[derive(Clone, Copy)]
enum Purpose {
    /// The server's two coordinates and the target roll (`strikeRandomPoint`).
    Point = 1,
    /// A bolt's start offsets, nodes, splits and render time (`processEvent`, `generateNodes`, `startSplits`).
    Shape = 2,
    /// A bolt's minor nodes, regenerated each drawn frame (`render` -> `generateMinorNodes`).
    Minor = 3,
    /// The thunder sound (`sgLightningRand.randI`).
    Thunder = 4,
}

/// A deterministic stream of draws: one key, a counter (the same shape as [`crate::rng::draw_keyed`]'s inputs).
struct Draws {
    /// The match seed.
    seed: [u32; 2],
    /// The key of this stream.
    key: u64,
    /// The next draw.
    counter: u32,
}

impl Draws {
    /// The stream of `purpose` for `(strike, bolt, salt)`; `salt` is the drawn-frame number for [`Purpose::Minor`].
    const fn new(seed: [u32; 2], purpose: Purpose, strike: u32, bolt: u32, salt: u32) -> Self {
        let key = ((purpose as u64) << 56)
            | ((bolt as u64 & 0xFF) << 48)
            | ((salt as u64 & 0xFF_FFFF) << 24)
            | (strike as u64 & 0xFF_FFFF);

        Self {
            seed,
            // A high bit keeps these keys away from `rng::Stream`'s small ids.
            key: key | (1 << 63),
            counter: 0,
        }
    }

    /// The next 64 random bits.
    fn bits(&mut self) -> u64 {
        let n = self.counter;

        self.counter = n.wrapping_add(1);
        draw_keyed(self.seed, self.key, n)
    }

    /// `randF()`: a float in `[0, 1)` with 23 random mantissa bits (as [`crate::rng::unit`]).
    fn unit(&mut self) -> f32 {
        let mantissa = (self.bits() >> 41) as u32;

        f32::from_bits(0x3F80_0000 | mantissa) - 1.0
    }

    /// `randF(min, max)`: `(max - min) * randF() + min` (`MRandomGenerator::randF(F32, F32)`).
    fn range(&mut self, min: f32, max: f32) -> f32 {
        (max - min) * self.unit() + min
    }

    /// `randI(0, count - 1)` (`i + randI() % (n - i + 1)`, `bin:0x502682..0x50269c`); 0 for no sounds.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the remainder is below `count`, which fits a usize"
    )]
    fn index(&mut self, count: usize) -> usize {
        if count == 0 {
            return 0;
        }

        (self.bits() % count as u64) as usize
    }
}

/// The `Lightning` object's fields and placement (`swamp.mis:1430-1444`, `deadcolony.mis:577-591`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rule {
    /// `strikesPerMinute` (S32 in the engine; `bin:0x501260` default 12).
    pub strikes_per_minute: u32,
    /// `strikeWidth`: the bolt's width in world units (default 2.5).
    pub strike_width: f32,
    /// `strikeRadius`: the half-width of the target query box (default 20).
    pub strike_radius: f32,
    /// `chanceToHitTarget`: `randF() <= chance` strikes the object found (default 0.5).
    pub chance_to_hit_target: f32,
    /// `boltStartRadius`: how far a bolt starts from the strike point in x and y (default 20).
    pub bolt_start_radius: f32,
    /// The object's position, Torque coordinates.
    pub position: Vec3,
    /// The object's scale: the strike box (default `512 512 300`).
    pub scale: Vec3,
    /// `color`, RGBA (default white).
    pub color: [f32; 4],
    /// `fadeColor`, RGBA (default `0.1 0.1 1 1`).
    pub fade_color: [f32; 4],
    /// The drawn-frame rate that re-rolls a bolt's minor nodes while it is not fading, in hertz. The original re-rolls
    /// them at every render call (`Bolt::render` `bin:0x504010`: `if (!isFading) generateMinorNodes()`), so this is the
    /// frame rate of the machine; `HYPOTHESIS` 60.
    pub jitter_hz: f32,
}

impl Rule {
    /// The constructor's values (`bin:0x501260..0x501361`), with `position` zero.
    #[must_use]
    pub const fn stock() -> Self {
        Self {
            strikes_per_minute: 12,
            strike_width: 2.5,
            strike_radius: 20.0,
            chance_to_hit_target: 0.5,
            bolt_start_radius: 20.0,
            position: [0.0, 0.0, 0.0],
            scale: [512.0, 512.0, 300.0],
            color: [1.0, 1.0, 1.0, 1.0],
            fade_color: [0.1, 0.1, 1.0, 1.0],
            jitter_hz: 60.0,
        }
    }

    /// Reads the parameter block the shell writes: [`PARAM_FLOATS`] little-endian `f32`: `strikesPerMinute`,
    /// `strikeWidth`, `strikeRadius`, `chanceToHitTarget`, `boltStartRadius`, position (3), scale (3), `color` (4),
    /// `fadeColor` (4), the jitter rate. `None` when the block is short or the schedule or a scale is not positive.
    #[must_use]
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the shell sends the S32 field as an exact f32"
    )]
    pub fn from_le_bytes(bytes: &[u8]) -> Option<Self> {
        let mut floats = [0.0_f32; PARAM_FLOATS];

        for (slot, chunk) in floats.iter_mut().zip(bytes.as_chunks::<4>().0) {
            *slot = f32::from_le_bytes(*chunk);
        }
        if bytes.len() < PARAM_FLOATS * 4 {
            return None;
        }
        let [
            per_minute,
            width,
            radius,
            chance,
            start,
            px,
            py,
            pz,
            sx,
            sy,
            sz,
            cr,
            cg,
            cb,
            ca,
            fr,
            fg,
            fb,
            fa,
            hz,
        ] = floats;

        if !(per_minute >= 0.0 && sx > 0.0 && sy > 0.0 && sz > 0.0 && hz > 0.0) {
            return None;
        }

        Some(Self {
            strikes_per_minute: per_minute as u32,
            strike_width: width,
            strike_radius: radius,
            chance_to_hit_target: chance,
            bolt_start_radius: start,
            position: [px, py, pz],
            scale: [sx, sy, sz],
            color: [cr, cg, cb, ca],
            fade_color: [fr, fg, fb, fa],
            jitter_hz: hz,
        })
    }
}

/// `msBetweenStrikes = (S32)(60.0 / strikesPerMinute * 1000.0)` (`Lightning::processTick`, `bin:0x504a39..0x504a68`: the
/// U32 field as a double, `fdivr` by `60.0` at `ds:0x72f300`, `fmul` by `1000.0` at `ds:0x7212c0`, `ftol`). The compare
/// that follows is unsigned (`jbe`), so a negative or out-of-range value (`strikesPerMinute = 0` divides to infinity,
/// whose `ftol` is `0x80000000`) is the large number the x87 stores, and the object never strikes.
#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "ftol: the value is checked to lie in the S32 range, and the unsigned compare reads the bits"
)]
pub fn ms_between_strikes(strikes_per_minute: u32) -> u32 {
    let ms = 60.0_f64 / f64::from(strikes_per_minute) * 1000.0;

    if ms.is_finite() && ms < 2_147_483_648.0 {
        ms as u32
    } else {
        0x8000_0000
    }
}

/// The server's strike clock, as the decompiled `processTick` runs it: `mLastThink += TickMs; if (mLastThink >
/// msBetweenStrikes) { strikeRandomPoint(); mLastThink -= msBetweenStrikes; }` (`bin:0x504a61..0x504a79`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StrikeClock {
    /// `mLastThink` (`+0x2a8`), 0 when the object is added.
    last_think: u32,
}

impl StrikeClock {
    /// A clock for an object just added.
    #[must_use]
    pub const fn new() -> Self {
        Self { last_think: 0 }
    }

    /// One server tick: whether a strike fires on it.
    pub fn tick(&mut self, strikes_per_minute: u32) -> bool {
        let ms = ms_between_strikes(strikes_per_minute);

        self.last_think = self.last_think.wrapping_add(TICK_MS);
        if self.last_think > ms {
            self.last_think = self.last_think.wrapping_sub(ms);
            return true;
        }

        false
    }
}

/// How many strikes have fired after `ticks` server ticks: the closed form of [`StrikeClock`]. At most one strike fires
/// per tick, so a schedule shorter than a tick (`ms < 32`) fires on every tick; otherwise strike `m` is due on the first
/// tick `T` with `32 T > m * ms`, which counts `(32 T - 1) / ms` strikes by tick `T`.
#[must_use]
pub fn strikes_by_tick(strikes_per_minute: u32, ticks: u32) -> u32 {
    let ms = u64::from(ms_between_strikes(strikes_per_minute));
    let elapsed = u64::from(ticks) * u64::from(TICK_MS);

    if ticks == 0 {
        return 0;
    }
    if ms < u64::from(TICK_MS) {
        return ticks;
    }

    u32::try_from((elapsed - 1) / ms).unwrap_or(u32::MAX)
}

/// The tick (counted from the object's first `processTick`, 1-based) on which strike `index` (0-based) fires.
#[must_use]
pub fn strike_tick(strikes_per_minute: u32, index: u32) -> u64 {
    let ms = u64::from(ms_between_strikes(strikes_per_minute));

    if ms < u64::from(TICK_MS) {
        return u64::from(index) + 1;
    }

    (u64::from(index) + 1) * ms / u64::from(TICK_MS) + 1
}

/// `strikePoint` of `strikeRandomPoint` (`bin:0x503960..0x503a6d`): two draws in `[0, 1)` scaled by the object's scale,
/// moved by its position and by `-scale / 2` in x and y. Each step is stored as an `f32`, as the original stores it.
#[must_use]
pub fn server_point(seed: [u32; 2], index: u32, rule: &Rule) -> [f32; 2] {
    let mut draws = Draws::new(seed, Purpose::Point, index, 0, 0);
    let u = draws.range(0.0, 1.0);
    let v = draws.range(0.0, 1.0);
    let [sx, sy, _] = rule.scale;
    let [px, py, _] = rule.position;
    let x = u * sx + px;
    let y = v * sy + py;

    [x + (-sx * 0.5), y + (-sy * 0.5)]
}

/// What `LightningStrikeEvent` carries for a coordinate: `writeFloat(f, 10)` is `writeInt((S32)(f * 1023), 10)`, which
/// keeps the low 10 bits, and `readFloat(10)` divides them by `1023` (`bin:0x4548e0`, `bin:0x4548c0`; stock
/// `bitStream.cc:304-318`). The server hands the event its world coordinate (`pEvent->mStart.x = strikePoint.x`,
/// `bin:0x503e1b`), not a fraction of the box, so the client reads `(trunc(world * 1023) mod 1024) / 1023`.
#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    reason = "the engine truncates the product to an S32, keeps its low 10 bits and divides them as an f32"
)]
pub fn wire_unit(world: f32) -> f32 {
    let scale = (1_u32 << POSITIONAL_BITS) - 1;
    let value = (f64::from(world) * f64::from(scale)).trunc() as i64 as i32;
    let bits = (value & ((1 << POSITIONAL_BITS) - 1)) as u32;

    bits as f32 / scale as f32
}

/// The point a client puts the bolt at, from the event's two units (`Lightning::processEvent`, `bin:0x505480`): the unit
/// scaled by the object's scale, moved by its position and by `-scale / 2`. The `z` of the ray is
/// [`ray_heights`]; no target is used here.
#[must_use]
pub fn client_point(wire: [f32; 2], rule: &Rule) -> [f32; 2] {
    let [sx, sy, _] = rule.scale;
    let [px, py, _] = rule.position;
    let x = wire[0] * sx + px;
    let y = wire[1] * sy + py;

    [x + (-sx * 0.5), y + (-sy * 0.5)]
}

/// The top and bottom `z` of the downward ray `processEvent` casts (`gClientContainer.castRay`, mask static collision
/// plus water; `bin:0x50566d`): from `scale.z / 2 + position.z` to `position.z - scale.z / 2`. A miss falls back to the
/// terrain's height at the point (`findHeight`, `bin:0x501be0`), or `0.0` outside the terrain.
#[must_use]
pub fn ray_heights(rule: &Rule) -> (f32, f32) {
    (
        rule.scale[2] * 0.5 + rule.position[2],
        rule.position[2] + (-rule.scale[2] * 0.5),
    )
}

/// Where the thunder sounds (`scheduleThunder`, `bin:0x502590`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Thunder {
    /// Close enough to play at once (`t <= 0.03`).
    Now,
    /// Play after this many seconds (`tRemaining`, counted down by `advanceTime`).
    After(f32),
}

/// `scheduleThunder`: the horizontal distance from the camera to the strike over `330`, as an `f32`; at most `0.03`
/// plays at once. Botzin keeps the strike's `x` and `y` with the thunder and plays it at `(x, y, 0)` (`bin:0x5026e2`,
/// `bin:0x505b87`): stock plays it with no position.
#[must_use]
pub fn thunder_for(camera: [f32; 2], strike: [f32; 2]) -> Thunder {
    let dx = camera[0] - strike[0];
    let dy = camera[1] - strike[1];
    let dist = (f64::from(dx) * f64::from(dx) + f64::from(dy) * f64::from(dy)).sqrt();
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the engine stores the distance as an f32"
    )]
    let dist = dist as f32;
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the engine stores the quotient as an f32"
    )]
    let t = (f64::from(dist) / f64::from(THUNDER_SPEED)) as f32;

    if f64::from(t) > THUNDER_NOW {
        Thunder::After(t)
    } else {
        Thunder::Now
    }
}

/// The thunder sound of strike `index`: `randI(0, numThunders - 1)` (`bin:0x502682..0x50269c`), drawn from the match seed.
#[must_use]
pub fn thunder_pick(seed: [u32; 2], index: u32, sounds: usize) -> usize {
    Draws::new(seed, Purpose::Thunder, index, 0, 0).index(sounds)
}

/// One object a strike may hit: what `strikeRandomPoint` reads of each `DAMAGEABLE_MASK` object found in the query box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Candidate {
    /// The object's world-box minimum.
    pub box_min: Vec3,
    /// The object's world-box maximum.
    pub box_max: Vec3,
    /// The centre the engine uses (`getObjBox().getCenter() * scale`, then the transform).
    pub center: Vec3,
    /// Whether a ray from the top of the strike box to the bottom at the centre's x and y hits this object first
    /// (`gServerContainer.castRay(.., 0xFFFFFFFF)` and `rayInfo.object == obj`).
    pub visible: bool,
    /// A player with no controlling client (`playerInWarmup`): found, but never struck.
    pub warmup: bool,
}

/// The `queryBox` `strikeRandomPoint` builds around the strike point: `strikeRadius` each way in x and y and
/// `scale.z / 2` each way in z around world `z = 0`, not around the object (`strikePoint.z` is 0 there,
/// `bin:0x503a71..0x503b1f`): returns `(min, max)`.
#[must_use]
pub fn query_box(point: [f32; 2], rule: &Rule) -> (Vec3, Vec3) {
    let width = rule.strike_radius * 2.0;
    let half = width * 0.5;
    let z = rule.scale[2] * 0.5;

    (
        [point[0] - half, point[1] - half, -z],
        [point[0] + half, point[1] + half, z],
    )
}

/// Whether two boxes overlap (`Container::findObjects` tests each object's world box against the query box).
#[must_use]
pub fn boxes_overlap(a: (Vec3, Vec3), b: (Vec3, Vec3)) -> bool {
    a.0.iter()
        .zip(a.1.iter())
        .zip(b.0.iter().zip(b.1.iter()))
        .all(|((a_min, a_max), (b_min, b_max))| a_min <= b_max && b_min <= a_max)
}

/// The target of a strike (`strikeRandomPoint`, `bin:0x503b61..0x503dbf`): among the candidates in the query box that
/// the ray hits first, the one whose centre is highest (the first kept on a tie); then `randF() <= chanceToHitTarget`
/// decides, and a player in warmup is skipped. Returns the candidate's index.
#[must_use]
pub fn pick_target(
    seed: [u32; 2],
    index: u32,
    rule: &Rule,
    point: [f32; 2],
    candidates: &[Candidate],
) -> Option<usize> {
    let query = query_box(point, rule);
    let mut highest: Option<(usize, f32)> = None;

    for (at, candidate) in candidates.iter().enumerate() {
        if !boxes_overlap((candidate.box_min, candidate.box_max), query) || !candidate.visible {
            continue;
        }
        let z = candidate.center[2];

        match highest {
            Some((_, best)) if z <= best => {}
            _ => highest = Some((at, z)),
        }
    }

    let (at, _) = highest?;
    // The chance is drawn only when something was found (`bin:0x503cc2`), after the two coordinates.
    let mut draws = Draws::new(seed, Purpose::Point, index, 0, 0);
    let _ = (draws.unit(), draws.unit());
    let chance = draws.unit();

    if chance <= rule.chance_to_hit_target && !candidates.get(at)?.warmup {
        return Some(at);
    }

    None
}

/// What the shell needs of strike `index` to place it, as eight `f32`: the server's point (x, y), the point a client
/// puts the bolt at after the event's ten-bit coordinates (x, y), the ray's top and bottom `z`, and the two units the
/// event carries.
#[must_use]
pub fn strike_geometry(seed: [u32; 2], index: u32, rule: &Rule) -> [f32; 8] {
    let server = server_point(seed, index, rule);
    let wire = [wire_unit(server[0]), wire_unit(server[1])];
    let client = client_point(wire, rule);
    let (top, bottom) = ray_heights(rule);

    [
        server[0], server[1], client[0], client[1], top, bottom, wire[0], wire[1],
    ]
}

/// Writes `floats` as little-endian `f32` at the start of `out`; false when it does not fit.
pub fn write_floats(out: &mut [u8], floats: &[f32]) -> bool {
    let Some(target) = out.get_mut(..floats.len() * 4) else {
        return false;
    };

    for (slot, value) in target.as_chunks_mut::<4>().0.iter_mut().zip(floats) {
        *slot = value.to_le_bytes();
    }

    true
}

/// A bolt node: a point and the unit direction to the end of its line (`LightningBolt::Node`).
#[derive(Clone, Copy, Debug)]
struct Node {
    /// The point.
    point: Vec3,
    /// `dirToMainLine`.
    dir: Vec3,
}

/// `a - b`.
fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// `a + b * k`.
fn add_scaled(a: Vec3, b: Vec3, k: f32) -> Vec3 {
    [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
}

/// `a x b`.
fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// `|v|` with the sum in extended precision, stored as an `f32` (`bin:0x6a5a10`).
fn length(v: Vec3) -> f32 {
    let sum = f64::from(v[0]) * f64::from(v[0])
        + f64::from(v[1]) * f64::from(v[1])
        + f64::from(v[2]) * f64::from(v[2]);

    #[expect(
        clippy::cast_possible_truncation,
        reason = "the engine stores the length as an f32"
    )]
    let stored = sum.sqrt() as f32;

    stored
}

/// `Point3F::normalizeSafe`: a vector shorter than `POINT_EPSILON` (`0.0001`, `ds:0x71c7c0`) is left as it is.
fn normalize_safe(v: Vec3) -> Vec3 {
    let magnitude = length(v);

    if magnitude > 0.0001 {
        let k = 1.0 / magnitude;

        [v[0] * k, v[1] * k, v[2] * k]
    } else {
        v
    }
}

/// `v` turned by `angle` radians about the unit `axis` (`AngAxisF::setMatrix` then `mulP`; the sense of the turn does not
/// matter to [`random_dir`], whose second angle is uniform over the circle).
fn rotate(v: Vec3, axis: Vec3, angle: f32) -> Vec3 {
    let (sin, cos) = sin_cosf(angle);
    let along = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
    let perpendicular = cross(axis, v);

    [
        v[0] * cos + perpendicular[0] * sin + axis[0] * along * (1.0 - cos),
        v[1] * cos + perpendicular[1] * sin + axis[1] * along * (1.0 - cos),
        v[2] * cos + perpendicular[2] * sin + axis[2] * along * (1.0 - cos),
    ]
}

/// `MathUtils::randomDir(axis, thetaMin, thetaMax)` with `phi` in `[0, 360)` (stock `mathUtils.cc:47`): a direction
/// `theta` degrees off `axis`, turned about `axis` by `phi`. The tilt axis is the orientation's x axis
/// (`createOrientFromDir`: `axis x (0, 0, 1)`, or `(0, -1, 0)` when that vanishes).
fn random_dir(axis: Vec3, theta_min: f32, theta_max: f32, draws: &mut Draws) -> Vec3 {
    let mut tilt = cross(axis, [0.0, 0.0, 1.0]);

    if length(tilt) == 0.0 {
        tilt = [0.0, -1.0, 0.0];
    }
    let tilt = normalize_safe(tilt);
    let theta = (theta_max - theta_min) * draws.unit() + theta_min;
    let phi = (360.0 - 0.0) * draws.unit() + 0.0;
    let degrees = core::f32::consts::PI / 180.0;
    let tilted = rotate(axis, tilt, theta * degrees);

    rotate(tilted, axis, phi * degrees)
}

/// `NodeManager::generateNodes` (`bin:0x5027e0`, stock `lightning.cc:963`): `count` nodes from `start` to `end`, each a
/// random step of `[min, min / cos(max_angle)]` along a direction within `max_angle` of the last node's direction to
/// the end.
fn generate_nodes(
    start: Vec3,
    end: Vec3,
    count: usize,
    max_angle: f32,
    draws: &mut Draws,
) -> Vec<Node> {
    let mut nodes: Vec<Node> = Vec::with_capacity(count);
    let overall = length(sub(end, start));
    #[expect(
        clippy::cast_precision_loss,
        reason = "a node count of at most ten is exact"
    )]
    let min_step = overall / (count - 1) as f32;
    let max_step = min_step / cosf(max_angle * core::f32::consts::PI / 180.0);
    let main = normalize_safe(sub(end, start));

    for at in 0..count {
        if at == 0 {
            nodes.push(Node {
                point: start,
                dir: main,
            });
            continue;
        }
        if at == count - 1 {
            nodes.push(Node {
                point: end,
                dir: [0.0, 0.0, 0.0],
            });
            break;
        }
        let Some(last) = nodes.last().copied() else {
            break;
        };
        let length = draws.range(min_step, max_step);
        let direction = random_dir(last.dir, 0.0, max_angle, draws);
        let point = add_scaled(last.point, direction, length);

        nodes.push(Node {
            point,
            dir: normalize_safe(sub(end, point)),
        });
    }

    nodes
}

/// A split bolt: its major nodes and width (`createSplit` makes it with `startRender` set).
#[derive(Clone, Debug)]
struct Split {
    /// The split's width.
    width: f32,
    /// Its major nodes.
    major: Vec<Node>,
}

/// One of a strike's three bolts, before its minor nodes are rolled.
#[derive(Clone, Debug)]
pub struct Bolt {
    /// The bolt's width (`strikeWidth`).
    width: f32,
    /// The ten major nodes.
    major: Vec<Node>,
    /// The splits, in creation order.
    splits: Vec<Split>,
    /// `renderTime`: when the bolt first draws, seconds after the strike.
    render_time: f32,
}

/// `LightningBolt::createSplit` (`bin:0x504b20`): the recursive branch.
fn create_split(
    start: Vec3,
    end: Vec3,
    depth: u32,
    width: f32,
    draws: &mut Draws,
    splits: &mut Vec<Split>,
) {
    if depth == 0 {
        return;
    }
    if draws.unit() > SPLIT_CONTINUE {
        return;
    }
    let width = width.max(SPLIT_MIN_WIDTH);
    let diff = sub(end, start);
    let length = length(diff);
    let diff = normalize_safe(diff);

    splits.push(Split {
        width,
        major: generate_nodes(start, end, SPLIT_MAJOR_NODES, SPLIT_MAJOR_ANGLE, draws),
    });

    let first = random_dir(diff, 10.0, 45.0, draws);
    let first_end = add_scaled(end, first, draws.range(0.5, 1.5) * length);
    let second = random_dir(diff, 10.0, 45.0, draws);
    let second_end = add_scaled(end, second, draws.range(0.5, 1.5) * length);

    create_split(
        end,
        first_end,
        depth - 1,
        width * SPLIT_WIDTH_FACTOR,
        draws,
        splits,
    );
    create_split(
        end,
        second_end,
        depth - 1,
        width * SPLIT_WIDTH_FACTOR,
        draws,
        splits,
    );
}

/// `LightningBolt::startSplits` (`bin:0x505090`): each major segment starts a split with probability `0.3`, pointed
/// `20..40` degrees off the segment for `0.5..1.5` of its length.
fn start_splits(major: &[Node], width: f32, draws: &mut Draws) -> Vec<Split> {
    let mut splits = Vec::new();

    for pair in major.windows(2) {
        let [node, next] = pair else { continue };

        if draws.unit() > SPLIT_CHANCE {
            continue;
        }
        let segment = sub(next.point, node.point);
        let length = length(segment);
        let direction = random_dir(normalize_safe(segment), 20.0, 40.0, draws);
        let end = add_scaled(node.point, direction, draws.range(0.5, 1.5) * length);

        create_split(
            node.point,
            end,
            SPLIT_DEPTH,
            width * SPLIT_WIDTH_FACTOR,
            draws,
            &mut splits,
        );
    }

    splits
}

/// The shape of bolt `bolt` of strike `index` that ends at `end` (`Lightning::processEvent`, `bin:0x505700..0x50584a`):
/// it starts at the top of the box, `boltStartRadius` off the strike point in x and y, takes ten major nodes of up to 30
/// degrees, and splits.
#[must_use]
pub fn build_bolt(seed: [u32; 2], index: u32, bolt: u32, rule: &Rule, end: Vec3) -> Bolt {
    let mut draws = Draws::new(seed, Purpose::Shape, index, bolt, 0);
    let radius = rule.bolt_start_radius;
    let start = [
        end[0] + draws.range(-radius, radius),
        end[1] + draws.range(-radius, radius),
        rule.scale[2] * 0.5 + rule.position[2],
    ];
    let major = generate_nodes(start, end, MAJOR_NODES, MAJOR_ANGLE, &mut draws);
    let splits = start_splits(&major, rule.strike_width, &mut draws);
    let render_time = draws.range(0.0, RENDER_TIME_MAX);

    Bolt {
        width: rule.strike_width,
        major,
        splits,
        render_time,
    }
}

/// Where a bolt is in its life.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Phase {
    /// Before `renderTime`: `Bolt::render` returns at once (`startRender` is false).
    Hidden,
    /// Drawn in `color`, its minor nodes re-rolled each frame.
    Solid,
    /// Drawn in `fadeColor` with this alpha, its minor nodes frozen; the alpha is `1 - percentFade`, at least 0.
    Fading(f32),
}

/// `LightningBolt::update` run over a bolt's `age` seconds (`bin:0x501c70`, stock `lightning.cc:1182`), in the limit of
/// small steps: the clock restarts at `renderTime` (`elapsedTime = 0`, `startRender`), the bolt is solid for `fadeTime`
/// more, then fades with `percentFade = elapsed / lifetime + fadeTime / lifetime`.
#[must_use]
pub fn bolt_phase(age: f32, render_time: f32) -> Phase {
    if age <= render_time {
        return Phase::Hidden;
    }
    let elapsed = age - render_time;

    if elapsed <= BOLT_FADE_TIME {
        return Phase::Solid;
    }
    let percent = elapsed / BOLT_LIFETIME + BOLT_FADE_TIME / BOLT_LIFETIME;

    Phase::Fading((1.0 - percent).max(0.0))
}

/// Whether a strike of this `age` is still alive (`advanceTime` deletes it at `currentAge > deathAge`).
#[must_use]
pub fn strike_alive(age: f32) -> bool {
    age <= STRIKE_DEATH_AGE
}

/// Writes segment records into a byte buffer.
struct Sink<'a> {
    /// The buffer.
    out: &'a mut [u8],
    /// Records written.
    count: usize,
}

impl Sink<'_> {
    /// One segment from `a` to `b`: the points, each with the direction its strip vertex uses, the half width and the
    /// colour. Returns false when the buffer is full.
    fn push(&mut self, a: (Vec3, Vec3), b: (Vec3, Vec3), half_width: f32, color: [f32; 4]) -> bool {
        let from = self.count * RECORD_BYTES;
        let Some(slot) = self.out.get_mut(from..from + RECORD_BYTES) else {
            return false;
        };
        let floats = [
            a.0[0], a.0[1], a.0[2], half_width, b.0[0], b.0[1], b.0[2], 0.0, a.1[0], a.1[1],
            a.1[2], 0.0, b.1[0], b.1[1], b.1[2], 0.0, color[0], color[1], color[2], color[3],
        ];

        for (target, value) in slot.as_chunks_mut::<4>().0.iter_mut().zip(floats) {
            *target = value.to_le_bytes();
        }
        self.count += 1;

        true
    }
}

/// The strip of one bolt line: `renderSegment` draws, for each major segment, its minor nodes except the last (the next
/// segment starts there), and the last point for the final segment (`bin:0x502c10`). The points are one polyline; a
/// node's direction is the way to the next point, the last node's the way from the one before
/// (`segDir = nextPoint - curPoint`, `curPoint - previous`).
fn emit_line(
    major: &[Node],
    minor_nodes: usize,
    minor_angle: f32,
    width: f32,
    draws: &mut Draws,
    color: [f32; 4],
    sink: &mut Sink<'_>,
) {
    let mut points: Vec<Vec3> = Vec::new();
    let last_segment = major.len().saturating_sub(2);

    for (at, pair) in major.windows(2).enumerate() {
        let [from, to] = pair else { continue };
        let minor = generate_nodes(from.point, to.point, minor_nodes, minor_angle, draws);
        let keep = if at == last_segment {
            minor.len()
        } else {
            minor.len().saturating_sub(1)
        };

        points.extend(minor.iter().take(keep).map(|node| node.point));
    }
    let mut directions: Vec<Vec3> = Vec::with_capacity(points.len());

    for pair in points.windows(2) {
        let [a, b] = pair else { continue };

        directions.push(normalize_safe(sub(*b, *a)));
    }
    let tail = directions.last().copied().unwrap_or([0.0, 0.0, 0.0]);

    directions.push(tail);
    let half = width * 0.5;

    for (index, pair) in points.windows(2).enumerate() {
        let [a, b] = pair else { continue };
        let Some(dir_a) = directions.get(index) else {
            continue;
        };
        let Some(dir_b) = directions.get(index + 1) else {
            continue;
        };

        if !sink.push((*a, *dir_a), (*b, *dir_b), half, color) {
            return;
        }
    }
}

/// Writes every segment of strike `index`, `age` seconds after it began, ending at `end`, as [`RECORD_FLOATS`]-float
/// records (little-endian `f32`): the first point (x, y, z, half width), the second point (x, y, z, 0), the first and
/// second directions (xyz, 0 each) and the colour RGBA; the shell turns each record into a camera-facing quad
/// (`renderSegment`: `crossVec = normalize((point - camera) x direction) * width / 2`). Returns the records written, at
/// most what fits.
///
/// Each of the three bolts follows [`bolt_phase`]: hidden before its `renderTime`, then `color`, then `fadeColor` with
/// the fading alpha (`Lightning::renderObject`, `bin:0x504870..0x5048d2`). A solid bolt re-rolls its minor nodes every
/// `1 / jitter_hz` seconds; a fading one keeps the roll it had when it began to fade (`Bolt::render` regenerates only
/// when not fading).
pub fn emit_strike(
    seed: [u32; 2],
    index: u32,
    age: f32,
    rule: &Rule,
    end: Vec3,
    out: &mut [u8],
) -> usize {
    let mut sink = Sink { out, count: 0 };

    for bolt_index in 0..BOLTS_PER_STRIKE {
        let Ok(slot) = u32::try_from(bolt_index) else {
            continue;
        };
        let bolt = build_bolt(seed, index, slot, rule, end);
        let (color, frozen_at) = match bolt_phase(age, bolt.render_time) {
            Phase::Hidden => continue,
            // A bolt that has faded out adds nothing (`glColor4f(.., 0)` with `GL_ONE`), so it is not emitted.
            Phase::Fading(alpha) if alpha <= 0.0 => continue,
            Phase::Solid => (rule.color, age),
            Phase::Fading(alpha) => {
                let [r, g, b, _] = rule.fade_color;

                ([r, g, b, alpha], bolt.render_time + BOLT_FADE_TIME)
            }
        };
        // The drawn-frame number the minor nodes were rolled on.
        let salt = jitter_frame(frozen_at - bolt.render_time, rule.jitter_hz);
        let mut draws = Draws::new(seed, Purpose::Minor, index, slot, salt);

        emit_line(
            &bolt.major,
            MINOR_NODES,
            MINOR_ANGLE,
            bolt.width,
            &mut draws,
            color,
            &mut sink,
        );
        for split in &bolt.splits {
            emit_line(
                &split.major,
                SPLIT_MINOR_NODES,
                SPLIT_MINOR_ANGLE,
                split.width,
                &mut draws,
                color,
                &mut sink,
            );
        }
    }

    sink.count
}

/// The drawn frame a bolt that started `elapsed` seconds ago is on, at `hz` frames per second.
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a non-negative frame count well inside u32"
)]
fn jitter_frame(elapsed: f32, hz: f32) -> u32 {
    (elapsed.max(0.0) * hz) as u32
}

/// The bot a strike ends on, or `None` (`Lightning::strikeRandomPoint`, `bin:0x503b61..0x503dbf`, T-235): the server's
/// strike point for `index` ([`server_point`]), the Players (bots) whose world box meets the query box, kept when the
/// downward ray at their centre meets them first, the highest centre wins, and the `chanceToHitTarget` draw decides
/// ([`pick_target`]). Returns the winner's centre, where every bolt ends (`processEvent`: `strikePoint = objectCenter`).
///
/// What a Player is here: a bot that is `Alive` or `Dead` (a `Destroyed` bot is blown up and a `Parked` one hidden,
/// `HYPOTHESIS`: both leave the container). Its world box is `WorldBox::player_yawed` (the box the engine writes at
/// `Player::setPosition`) and its centre `getObjBox().getCenter()` (`(0, 0, height / 2)` in object space) moved to the
/// position (a z rotation leaves it on the axis). The ray runs from `scale.z / 2 + position.z` to `position.z - scale.z /
/// 2` at the centre's x and y; `ground` gives the `z` of the first terrain or static surface on a segment. The ray meets
/// the bot first when no such surface lies above the bot's box top and no taller bot's box holds the ray's x and y
/// (`HYPOTHESIS`: the engine casts against the shapes' collision meshes and every object, not boxes; items and
/// projectiles would also block).
///
/// A bot with no controlling client is `playerInWarmup` (`bin:0x503cc2..0x503dbf`): found, but never struck. Botzin's
/// scripts give a control object to the turn client only (`controlPlayer`, `script:base/server/game.cs:228`, `:1021-1062`;
/// every other client's control object is its camera, `:526`, `:850-862`), so [`controlled_bot`] is the only bot that can
/// be struck.
#[must_use]
pub fn pick_bot_target(
    state: &MatchState,
    content: &ContentPack,
    seed: [u32; 2],
    index: u32,
    rule: &Rule,
    ground: &dyn Fn(Vec3, Vec3) -> Option<f32>,
) -> Option<Vec3> {
    let controlled = controlled_bot(state);
    let (top, bottom) = ray_heights(rule);
    let mut found: Vec<(u32, WorldBox)> = Vec::with_capacity(state.bots.len());

    for bot in &state.bots {
        if !matches!(bot.life, Life::Alive | Life::Dead) {
            continue;
        }
        let Some(definition) = content.bots.get(&bot.def_id) else {
            continue;
        };

        found.push((
            bot.id,
            WorldBox::player_yawed(bot.position, definition.armor.bounding_box, bot.yaw),
        ));
    }

    let candidates: Vec<Candidate> = found
        .iter()
        .map(|&(id, world)| {
            let center = world.center();
            let blocked = ground([center[0], center[1], top], [center[0], center[1], bottom])
                .is_some_and(|z| z > world.max[2])
                || found.iter().any(|&(other, higher)| {
                    other != id
                        && higher.max[2] > world.max[2]
                        && higher.min[0] <= center[0]
                        && center[0] <= higher.max[0]
                        && higher.min[1] <= center[1]
                        && center[1] <= higher.max[1]
                });

            Candidate {
                box_min: world.min,
                box_max: world.max,
                center,
                visible: !blocked,
                warmup: controlled != Some(id),
            }
        })
        .collect();
    let at = pick_target(
        seed,
        index,
        rule,
        server_point(seed, index, rule),
        &candidates,
    )?;

    candidates.get(at).map(|candidate| candidate.center)
}

/// The bot the turn client controls, the only Player with a controlling client (see [`pick_bot_target`]): the turn
/// client's `Player` from `nextTurn` (`controlPlayer`) until the camera takes the control: a `follow` projectile takes it
/// 800 ms after the shot (`script:base/server/weapon.cs:172`) and `processStageEnd` gives it to the camera
/// (`game.cs:340-352`). So: while the turn starts, runs, releases, and flies with nothing followed. `HYPOTHESIS`: the
/// first 800 ms of a followed flight count as camera control.
#[must_use]
pub fn controlled_bot(state: &MatchState) -> Option<u32> {
    let held = match state.turn.phase {
        TurnPhase::Starting | TurnPhase::Active | TurnPhase::Releasing => true,
        TurnPhase::Flying => state.turn.followed_projectile.is_none(),
        TurnPhase::Pending | TurnPhase::Ending | TurnPhase::Over => false,
    };

    if !held {
        return None;
    }
    let client = turn_client_id(state)?;

    state
        .clients
        .iter()
        .find(|candidate| candidate.id == client)?
        .player
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The `f32`s of little-endian bytes.
    fn floats_of(bytes: &[u8]) -> Vec<f32> {
        bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|chunk| f32::from_le_bytes(*chunk))
            .collect()
    }

    /// Swamp's `Lightning(LightBoltz)` (`swamp.mis:1430-1444`).
    fn swamp() -> Rule {
        Rule {
            strikes_per_minute: 5,
            strike_width: 0.5,
            strike_radius: 30.0,
            chance_to_hit_target: 1.0,
            bolt_start_radius: 20.0,
            position: [13.985, -344.408, 387.7],
            scale: [500.0, 500.0, 800.0],
            ..Rule::stock()
        }
    }

    /// The seed the tests use.
    const SEED: [u32; 2] = [0xB07_2217, 0x5EED];

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// `strikesPerMinute = "5"` is `(S32)(60.0 / 5 * 1000.0)` = 12000 ms (`bin:0x504a39..0x504a5c`); the default 12 is 5000
    /// ms; zero divides to infinity, whose `ftol` is `0x80000000`, so the object never strikes.
    fn ms_between_strikes_is_the_decompiled_expression() {
        assert_eq!(ms_between_strikes(5), 12_000);
        assert_eq!(ms_between_strikes(12), 5_000);
        assert_eq!(ms_between_strikes(7), 8_571);
        assert_eq!(ms_between_strikes(0), 0x8000_0000);
        assert_eq!(ms_between_strikes(u32::MAX), 0);
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// Swamp's schedule through the clock `processTick` runs: the first strike is the first tick whose accumulated time
    /// passes 12000 ms (`32 * 376 = 12032`), then every `12000 / 32 = 375` ticks, the 32 ms carry kept.
    fn swamp_schedule_over_a_seeded_run() {
        let mut clock = StrikeClock::new();
        let mut strikes = Vec::new();

        for tick in 1..=2_000_u32 {
            if clock.tick(5) {
                strikes.push(tick);
            }
        }

        assert_eq!(strikes, [376, 751, 1126, 1501, 1876]);
        for (index, tick) in strikes.iter().enumerate() {
            assert_eq!(
                strike_tick(5, u32::try_from(index).unwrap()),
                u64::from(*tick)
            );
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// The closed forms equal the decompiled clock for every rate from 1 to 4000 a minute (below, at and above one strike
    /// per tick) over 20 000 ticks.
    fn closed_form_equals_the_clock() {
        for per_minute in (1..=4_000_u32).step_by(7).chain([1875, 1876, 1877, 60_000]) {
            let mut clock = StrikeClock::new();
            let mut fired = 0_u32;

            for tick in 1..=20_000_u32 {
                if clock.tick(per_minute) {
                    assert_eq!(
                        u64::from(tick),
                        strike_tick(per_minute, fired),
                        "{per_minute}/min strike {fired}"
                    );
                    fired += 1;
                }
                assert_eq!(
                    strikes_by_tick(per_minute, tick),
                    fired,
                    "{per_minute}/min tick {tick}"
                );
            }
        }
        assert_eq!(strikes_by_tick(5, 0), 0);
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// An object with no schedule (`strikesPerMinute = 0`) never fires.
    fn zero_strikes_per_minute_never_fires() {
        let mut clock = StrikeClock::new();

        assert!((0..100_000).all(|_| !clock.tick(0)));
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// The strike point is `(u, v) * scale + position - scale / 2` for two draws in `[0, 1)`: inside the box, a pure
    /// function of `(seed, index)`, and different for the next strike and the next seed.
    fn server_point_lies_in_the_box_and_is_pure() {
        let rule = swamp();
        let mut seen = Vec::new();

        for index in 0..500 {
            let [x, y] = server_point(SEED, index, &rule);

            assert!((x - 13.985).abs() <= 250.01, "x {x}");
            assert!((y - -344.408).abs() <= 250.01, "y {y}");
            assert_eq!([x, y], server_point(SEED, index, &rule));
            seen.push([x, y]);
        }
        assert_ne!(seen.first(), seen.get(1));
        assert_ne!(server_point(SEED, 0, &rule), server_point([1, 2], 0, &rule));
        // Spread: the points cover all four quadrants of the box.
        for (sx, sy) in [(1.0_f32, 1.0_f32), (1.0, -1.0), (-1.0, 1.0), (-1.0, -1.0)] {
            assert!(
                seen.iter()
                    .any(|p| (p[0] - 13.985) * sx > 0.0 && (p[1] + 344.408) * sy > 0.0)
            );
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// `writeFloat(f, 10)` keeps the low 10 bits of `(S32)(f * 1023)` and `readFloat` divides by 1023: a world
    /// coordinate comes back as a unit in `[0, 1]` (stock `bitStream.cc:304-318`, `bin:0x4548e0`).
    fn wire_unit_keeps_ten_bits() {
        assert_eq!(wire_unit(0.0), 0.0);
        assert_eq!(wire_unit(1.0), 1023.0 / 1023.0);
        // 100.5 * 1023 = 102811.5 -> 102811 = 100 * 1024 + 411
        assert_eq!(wire_unit(100.5), 411.0 / 1023.0);
        // Negative coordinates wrap through two's complement: -1.0 * 1023 = -1023 = ...1111 1100 0001 -> 0x401 low bits 1.
        assert_eq!(wire_unit(-1.0), 1.0 / 1023.0);
        for world in [-300.5_f32, -0.25, 17.3, 262.7, 9_999.9] {
            let unit = wire_unit(world);

            assert!((0.0..=1.0).contains(&unit), "{world} -> {unit}");
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// The client places the bolt at `unit * scale + position - scale / 2` (`processEvent`), inside the box, and the ray
    /// runs from `scale.z / 2 + position.z` down to `position.z - scale.z / 2`.
    fn client_point_and_ray_follow_process_event() {
        let rule = swamp();
        let [x, y] = client_point([0.5, 0.5], &rule);

        assert!((x - 13.985).abs() < 1e-3);
        assert!((y - -344.408).abs() < 1e-3);
        let (top, bottom) = ray_heights(&rule);

        assert!((top - 787.7).abs() < 1e-3);
        assert!((bottom - -12.3).abs() < 1e-3);
        for index in 0..200 {
            let [cx, cy] = client_point(
                [
                    wire_unit(server_point(SEED, index, &rule)[0]),
                    wire_unit(server_point(SEED, index, &rule)[1]),
                ],
                &rule,
            );

            assert!((cx - 13.985).abs() <= 250.0 + 1e-3);
            assert!((cy - -344.408).abs() <= 250.0 + 1e-3);
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// `scheduleThunder`: `t = dist / 330`; at most `0.03` s (9.9 units) plays at once, else after `t`; the distance is
    /// horizontal (`worldPos.z = 0`).
    fn thunder_delay_is_distance_over_330() {
        assert_eq!(thunder_for([0.0, 0.0], [9.0, 0.0]), Thunder::Now);
        assert_eq!(thunder_for([0.0, 0.0], [9.9, 0.0]), Thunder::Now);
        assert_eq!(thunder_for([0.0, 0.0], [330.0, 0.0]), Thunder::After(1.0));
        match thunder_for([100.0, 200.0], [-200.0, 600.0]) {
            Thunder::After(t) => assert!((t - 500.0 / 330.0).abs() < 1e-6),
            Thunder::Now => panic!("500 units away is not at once"),
        }
        assert!(matches!(
            thunder_for([0.0, 0.0], [10.0, 0.0]),
            Thunder::After(_)
        ));
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// The thunder sound is `randI(0, n - 1)`: every one of four sounds is drawn over many strikes, none out of range, and
    /// no sounds means index 0 (the engine schedules nothing then).
    fn thunder_pick_covers_the_sounds() {
        let mut seen = [0_u32; 4];

        for index in 0..400 {
            let pick = thunder_pick(SEED, index, 4);

            *seen.get_mut(pick).unwrap() += 1;
        }
        assert!(seen.iter().all(|count| *count > 40), "{seen:?}");
        assert_eq!(thunder_pick(SEED, 3, 0), 0);
    }

    /// A candidate at `center` with a 2-unit box.
    fn candidate(center: Vec3, visible: bool, warmup: bool) -> Candidate {
        Candidate {
            box_min: center.map(|c| c - 1.0),
            box_max: center.map(|c| c + 1.0),
            center,
            visible,
            warmup,
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// `strikeRandomPoint`'s target rule: the query box is `strikeRadius` each way in x and y and `scale.z / 2` each way
    /// in z around world 0; only a candidate the ray hits first counts; the highest centre wins (the first on a tie);
    /// `chanceToHitTarget = 1` always hits; a player in warmup is found but never struck.
    fn target_is_the_highest_visible_object_in_the_query_box() {
        let rule = swamp();
        let point = [0.0_f32, 0.0_f32];
        let (min, max) = query_box(point, &rule);

        assert_eq!((min, max), ([-30.0, -30.0, -400.0], [30.0, 30.0, 400.0]));
        let found = [
            candidate([10.0, 10.0, 20.0], true, false),
            candidate([12.0, 0.0, 50.0], true, false),
            candidate([-5.0, 5.0, 90.0], false, false),
            candidate([100.0, 0.0, 99.0], true, false),
            candidate([0.0, 0.0, 50.0], true, false),
        ];

        assert_eq!(pick_target(SEED, 0, &rule, point, &found), Some(1));
        assert_eq!(pick_target(SEED, 0, &rule, point, &[]), None);
        let warm = [candidate([0.0, 0.0, 5.0], true, true)];

        assert_eq!(pick_target(SEED, 0, &rule, point, &warm), None);
        let never = Rule {
            chance_to_hit_target: -1.0,
            ..rule
        };

        assert_eq!(pick_target(SEED, 0, &never, point, &found), None);
        let half = Rule {
            chance_to_hit_target: 0.5,
            ..rule
        };
        let hits = (0..400)
            .filter(|index| pick_target(SEED, *index, &half, point, &found).is_some())
            .count();

        assert!((150..250).contains(&hits), "{hits} of 400 at chance 0.5");
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// A bolt starts at the top of the box (`scale.z / 2 + position.z`) within `boltStartRadius` of the strike point,
    /// ends on the strike point, has ten major nodes, and is a pure function of its inputs.
    fn bolt_geometry_follows_process_event() {
        let rule = swamp();
        let end = [30.0, -200.0, 12.5];

        for index in 0..30 {
            for slot in 0..3 {
                let bolt = build_bolt(SEED, index, slot, &rule, end);
                let first = bolt.major.first().unwrap();
                let last = bolt.major.last().unwrap();

                assert_eq!(bolt.major.len(), 10);
                assert_eq!(last.point, end);
                assert!((first.point[0] - end[0]).abs() <= 20.0);
                assert!((first.point[1] - end[1]).abs() <= 20.0);
                assert!((first.point[2] - 787.7).abs() < 1e-3);
                assert!((0.0..=0.25).contains(&bolt.render_time));
                assert_eq!(bolt.width, 0.5);
                assert_eq!(
                    bolt.major.iter().map(|n| n.point).collect::<Vec<_>>(),
                    build_bolt(SEED, index, slot, &rule, end)
                        .major
                        .iter()
                        .map(|n| n.point)
                        .collect::<Vec<_>>()
                );
            }
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// Each major step is `[d / 9, d / 9 / cos 30]` long (`generateNodes`, `d` the start-to-end distance) and its
    /// direction at most 30 degrees off the line to the end from the last node.
    fn major_steps_obey_generate_nodes() {
        let rule = swamp();
        let end = [30.0, -200.0, 12.5];
        let bolt = build_bolt(SEED, 7, 1, &rule, end);
        let start = bolt.major.first().unwrap().point;
        let distance = length(sub(end, start));
        let min = distance / 9.0;
        let max = min / cosf(30.0 * core::f32::consts::PI / 180.0);

        for pair in bolt.major.windows(2).take(8) {
            let (a, b) = (&pair[0], &pair[1]);
            let step = length(sub(b.point, a.point));

            assert!(
                step >= min * 0.999 && step <= max * 1.001,
                "{step} not in [{min}, {max}]"
            );
            let direction = normalize_safe(sub(b.point, a.point));
            let cosine =
                direction[0] * a.dir[0] + direction[1] * a.dir[1] + direction[2] * a.dir[2];

            assert!(
                cosine >= cosf(30.0 * core::f32::consts::PI / 180.0) - 1e-3,
                "{cosine}"
            );
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// Splits: each of the nine major segments starts one with probability `0.3`, so about `2.7` roots a bolt, each
    /// growing a tree of at most `2^4 - 1 = 15`; a split is `max(width, 0.75)` wide and has three major nodes.
    fn splits_follow_start_splits() {
        let rule = swamp();
        let end = [30.0, -200.0, 12.5];
        let mut total = 0_usize;

        for index in 0..200 {
            let bolt = build_bolt(SEED, index, 0, &rule, end);

            assert!(bolt.splits.len() <= 9 * 15);
            for split in &bolt.splits {
                assert_eq!(split.major.len(), 3);
                assert!(split.width >= 0.75 - 1e-6);
            }
            total += bolt.splits.len();
        }
        let mean = f64::from(u32::try_from(total).unwrap()) / 200.0;

        // Roots: 9 * 0.3 = 2.7. A tree of depth d has mean size E(d) = 0.7 * (1 + 2 E(d - 1)): 0.7, 1.68, 3.052, 4.973 for
        // d = 1..4, so a bolt has 2.7 * 4.973 = 13.4 splits on average.
        assert!((11.5..15.5).contains(&mean), "mean splits {mean}");
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// `LightningBolt::update` over a bolt's age: hidden to `renderTime`, solid for `fadeTime` (0.2 s), then fading with
    /// `alpha = 1 - (elapsed / 1.0 + 0.2)`, which reaches 0 at 0.8 s.
    fn bolt_phase_follows_update() {
        assert_eq!(bolt_phase(0.1, 0.2), Phase::Hidden);
        assert_eq!(bolt_phase(0.2, 0.2), Phase::Hidden);
        assert_eq!(bolt_phase(0.25, 0.2), Phase::Solid);
        assert_eq!(bolt_phase(0.4, 0.2), Phase::Solid);
        match bolt_phase(0.2 + 0.5, 0.2) {
            Phase::Fading(alpha) => assert!((alpha - 0.3).abs() < 1e-6),
            other => panic!("{other:?}"),
        }
        assert_eq!(bolt_phase(0.2 + 0.9, 0.2), Phase::Fading(0.0));
        assert!(strike_alive(1.6));
        assert!(!strike_alive(1.61));
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// Emitted records: none before the first bolt starts; solid ones carry `color`, fading ones `fadeColor` with the
    /// alpha; a fading strike's records equal the ones it had at the start of the fade (frozen minor nodes); the same
    /// call twice is the same bytes; a full buffer truncates.
    fn emit_strike_follows_render_object() {
        let rule = swamp();
        let end = [30.0, -200.0, 12.5];
        let mut buffer = vec![0_u8; RECORD_BYTES * 4000];

        assert_eq!(emit_strike(SEED, 3, 0.0, &rule, end, &mut buffer), 0);
        let render_times: Vec<f32> = (0..3)
            .map(|slot| build_bolt(SEED, 3, slot, &rule, end).render_time)
            .collect();
        let latest = render_times.iter().copied().fold(0.0_f32, f32::max);
        let solid = emit_strike(SEED, 3, latest + 0.05, &rule, end, &mut buffer);

        assert!(
            solid >= 28 * 3 - 3,
            "{solid} records for three bolts of 27 segments plus splits"
        );
        let first = floats_of(&buffer[..RECORD_BYTES]);

        assert_eq!(&first[16..20], &[1.0, 1.0, 1.0, 1.0]);
        let again = {
            let mut copy = vec![0_u8; buffer.len()];
            let count = emit_strike(SEED, 3, latest + 0.05, &rule, end, &mut copy);

            (count, copy)
        };

        assert_eq!(again.0, solid);
        assert_eq!(again.1, buffer);

        let age = render_times.first().copied().unwrap() + 0.5;
        let fading = emit_strike(SEED, 3, age, &rule, end, &mut buffer);
        let color = floats_of(&buffer[..RECORD_BYTES])[16..].to_vec();

        assert!(fading > 0);
        // elapsed 0.5 s: alpha = 1 - (0.5 / 1.0 + 0.2) = 0.3
        assert!((color[3] - 0.3).abs() < 1e-5, "alpha {}", color[3]);
        assert_eq!(&color[..3], &[0.1, 0.1, 1.0]);

        let mut small = vec![0_u8; RECORD_BYTES * 5];

        assert_eq!(
            emit_strike(SEED, 3, latest + 0.05, &rule, end, &mut small),
            5
        );
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// A solid bolt re-rolls its minor nodes with the drawn frame; a fading one keeps one roll for the whole fade.
    fn minor_nodes_reroll_only_while_solid() {
        let rule = swamp();
        let end = [30.0, -200.0, 12.5];
        let bolt = build_bolt(SEED, 5, 0, &rule, end);
        let render = bolt.render_time;
        let take = |age: f32| {
            let mut buffer = vec![0_u8; RECORD_BYTES * 4000];
            let count = emit_strike(SEED, 5, age, &rule, end, &mut buffer);

            buffer.truncate(count * RECORD_BYTES);
            buffer
        };

        // Two frames 1/60 s apart while solid differ in their minor nodes (the first bolt's records come first).
        let a = take(render + 0.05);
        let b = take(render + 0.05 + 1.0 / 60.0);

        assert_ne!(a.get(..RECORD_BYTES * 20), b.get(..RECORD_BYTES * 20));
        // While fading, the records of this bolt do not move with the age (alpha aside).
        let strip = |bytes: &[u8]| -> Vec<u8> {
            bytes
                .as_chunks::<RECORD_BYTES>()
                .0
                .iter()
                .flat_map(|record| record.get(..64).unwrap_or(&[]).to_vec())
                .collect()
        };
        let f1 = take(render + 0.2 + 0.1);
        let f2 = take(render + 0.2 + 0.3);

        assert_eq!(strip(&f1).get(..64 * 27), strip(&f2).get(..64 * 27));
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// The parameter block reads back every field; short or non-positive blocks are refused.
    fn rule_reads_its_parameter_block() {
        let rule = swamp();
        let floats = [
            5.0_f32, 0.5, 30.0, 1.0, 20.0, 13.985, -344.408, 387.7, 500.0, 500.0, 800.0, 1.0, 1.0,
            1.0, 1.0, 0.1, 0.1, 1.0, 1.0, 60.0,
        ];
        let bytes: Vec<u8> = floats.iter().flat_map(|f| f.to_le_bytes()).collect();

        assert_eq!(Rule::from_le_bytes(&bytes), Some(rule));
        assert_eq!(Rule::from_le_bytes(&bytes[..bytes.len() - 4]), None);
        let mut bad = floats;

        bad[8] = 0.0;
        let bytes: Vec<u8> = bad.iter().flat_map(|f| f.to_le_bytes()).collect();

        assert_eq!(Rule::from_le_bytes(&bytes), None);
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// Stock constructor values (`bin:0x501260`).
    fn stock_rule_is_the_constructor() {
        let stock = Rule::stock();

        assert_eq!(stock.strikes_per_minute, 12);
        assert_eq!(stock.strike_width, 2.5);
        assert_eq!(stock.scale, [512.0, 512.0, 300.0]);
        assert_eq!(stock.fade_color, [0.1, 0.1, 1.0, 1.0]);
    }
}
