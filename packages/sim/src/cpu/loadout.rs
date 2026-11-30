//! The CPU seats' loadouts, rolled by the simulation at match start (ADR 0061, Decision 7).
//!
//! Each CPU seat's bot, items and attributes are a pure function of the match seed, the seat's client id, its
//! difficulty and the room's generation, drawn on the seat's own `cpu_loadout` stream
//! ([`crate::rng::draw_keyed`] with `LOADOUT_KEY`), so every peer derives the same loadout before the first
//! tick, two CPUs of one difficulty get different ones, and no other stream moves.

use botzin_game_schema::common::{ATTRIBUTE_BUDGET, ATTRIBUTE_MAX, ATTRIBUTE_MIN, Attributes};
use botzin_game_schema::content::{ContentPack, DroneKind, WeaponDef};
use botzin_game_schema::state::CpuDifficulty;
use serde::Serialize;

use crate::error::SimError;
use crate::rng::draw_keyed;
use crate::setup::ClientSetup;

/// Attribute points added per draw while the budget is spread.
const ATTRIBUTE_STEP: u16 = 10;

/// The most weapons a rolled loadout holds besides its damaging one.
const EXTRA_WEAPONS: usize = 3;

/// Chance, in thousandths, that a rolled loadout carries a drone of each kind.
const DRONE_PER_MILLE: u64 = 500;

/// A rolled loadout: what the shell shows in the warm-up stage.
// spec: docs/specs/game/cpu-players.md#loadout
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loadout {
    /// The seat's client id.
    pub client_id: u8,
    /// Its difficulty.
    pub difficulty: CpuDifficulty,
    /// The bot, a key in `ContentPack.bots`.
    pub bot_def: String,
    /// The items, weapons first (tray order), then drones.
    pub items: Vec<String>,
    /// The attributes, a valid allocation.
    pub attributes: Attributes,
}

/// The seat's `cpu_loadout` stream: draws in order.
struct Draws {
    /// The match seed.
    seed: [u32; 2],
    /// The stream key.
    key: u64,
    /// The next counter.
    counter: u32,
}

impl Draws {
    /// The next 64 random bits.
    fn next(&mut self) -> u64 {
        let value = draw_keyed(self.seed, self.key, self.counter);

        self.counter = self.counter.wrapping_add(1);
        value
    }

    /// A uniform index below `len` (0 when `len` is 0).
    fn index(&mut self, len: usize) -> usize {
        let span = u64::try_from(len).unwrap_or(u64::MAX);

        usize::try_from(((self.next() >> 32) * span) >> 32).unwrap_or(0)
    }

    /// `true` with probability `per_mille / 1000`.
    fn chance(&mut self, per_mille: u64) -> bool {
        ((self.next() >> 32) * 1000) >> 32 < per_mille
    }
}

/// Whether a difficulty may draw equipment of `generation`: Novice and Advanced generation 1 only, Pro 1 or 2.
// spec: docs/specs/game/cpu-players.md#loadout
#[must_use]
pub const fn difficulty_allows(difficulty: CpuDifficulty, generation: u8) -> bool {
    match difficulty {
        CpuDifficulty::Novice | CpuDifficulty::Advanced => generation == 1,
        CpuDifficulty::Pro => generation == 1 || generation == 2,
    }
}

/// Whether a weapon deals damage: a ballistic projectile with direct or radius damage, not an engineering tool, with
/// ammunition.
#[must_use]
pub fn is_damaging(weapon: &WeaponDef) -> bool {
    weapon.engineering.is_none()
        && weapon.projectile.is_ballistic
        && (weapon.projectile.direct_damage > 0.0 || weapon.projectile.radius_damage > 0.0)
        && weapon.ammo.initial > 0
}

/// Rolls the loadout of CPU seat `client_id`. `room_generation` is `$Server::Generation`
/// ([`crate::aim::server_generation`], 0 for every generation). The difficulty's generations hold in every room
/// (owner, 2026-11-30): the room's generation only narrows a draw (a Pro seat in the G2 room rolls generation 2), and
/// where it shares no bot with the difficulty (a Novice or Advanced seat in the G2 room) the seat keeps its own
/// generation and plays at that disadvantage ([`crate::setup`] admits a CPU seat's rolled loadout in any room).
///
/// # Errors
///
/// [`SimError::Setup`] when the content has no bot or no damaging weapon the room allows.
// spec: docs/specs/game/cpu-players.md#loadout
pub fn roll(
    content: &ContentPack,
    seed: [u32; 2],
    client_id: u8,
    difficulty: CpuDifficulty,
    room_generation: u8,
) -> Result<Loadout, SimError> {
    let mut draws = Draws {
        seed,
        key: super::seat_key(super::LOADOUT_KEY, client_id),
        counter: 0,
    };
    let room = |generation: u8| room_generation == 0 || generation == room_generation;
    let strict = |generation: u8| room(generation) && difficulty_allows(difficulty, generation);
    let any_strict_bot = content.bots.values().any(|bot| strict(bot.generation));
    let allowed = |generation: u8| {
        if any_strict_bot {
            strict(generation)
        } else {
            difficulty_allows(difficulty, generation)
        }
    };
    let bots: Vec<(&String, u8)> = content
        .bots
        .iter()
        .filter(|(_, bot)| allowed(bot.generation))
        .map(|(key, bot)| (key, bot.payload_capacity))
        .collect();
    let (bot_def, capacity) = bots
        .get(draws.index(bots.len()))
        .copied()
        .ok_or(SimError::Setup("no bot a CPU seat may play in this room"))?;
    let weapons: Vec<(&String, &WeaponDef)> = content
        .weapons
        .iter()
        .filter(|(_, weapon)| allowed(weapon.generation))
        .collect();
    let damaging: Vec<(&String, &WeaponDef)> = weapons
        .iter()
        .copied()
        .filter(|(_, weapon)| is_damaging(weapon) && weapon.payload <= capacity)
        .collect();
    let (first, first_def) = damaging
        .get(draws.index(damaging.len()))
        .copied()
        .ok_or(SimError::Setup("no damaging weapon a CPU seat may carry"))?;
    let mut items = vec![first.clone()];
    let mut payload = first_def.payload;
    let mut pool: Vec<(&String, &WeaponDef)> = weapons
        .into_iter()
        .filter(|(key, _)| *key != first)
        .collect();

    while items.len() <= EXTRA_WEAPONS && !pool.is_empty() {
        let (key, weapon) = pool.swap_remove(draws.index(pool.len()));

        if payload.saturating_add(weapon.payload) <= capacity {
            payload = payload.saturating_add(weapon.payload);
            items.push(key.clone());
        }
    }
    for kind in [DroneKind::Repair, DroneKind::Shield] {
        let drones: Vec<&String> = content
            .drones
            .iter()
            .filter(|(_, drone)| drone.effect.kind() == kind && allowed(drone.generation))
            .map(|(key, _)| key)
            .collect();

        if draws.chance(DRONE_PER_MILLE)
            && let Some(key) = drones.get(draws.index(drones.len()))
        {
            items.push((*key).clone());
        }
    }
    let attributes = roll_attributes(&mut draws);

    Ok(Loadout {
        client_id,
        difficulty,
        bot_def: bot_def.clone(),
        items,
        attributes,
    })
}

/// Spreads [`ATTRIBUTE_BUDGET`] over the four attributes: each starts at [`ATTRIBUTE_MIN`], then steps of
/// [`ATTRIBUTE_STEP`] go to a drawn attribute below [`ATTRIBUTE_MAX`] until the budget is spent.
fn roll_attributes(draws: &mut Draws) -> Attributes {
    let mut values = [ATTRIBUTE_MIN; 4];
    let mut left = ATTRIBUTE_BUDGET.saturating_sub(ATTRIBUTE_MIN * 4);

    while left > 0 {
        let open: [bool; 4] = values.map(|value| value < ATTRIBUTE_MAX);
        let count = open.iter().filter(|open| **open).count();

        if count == 0 {
            break;
        }
        let pick = draws.index(count);
        let Some(index) = open
            .iter()
            .enumerate()
            .filter(|(_, open)| **open)
            .nth(pick)
            .map(|(index, _)| index)
        else {
            break;
        };
        if let Some(value) = values.get_mut(index) {
            let step = ATTRIBUTE_STEP.min(left).min(ATTRIBUTE_MAX - *value);

            *value += step;
            left -= step;
        }
    }
    let [st, dx, iq, ht] = values;

    Attributes { st, dx, iq, ht }
}

/// The setups with every CPU seat's loadout rolled in (its own `bot_def`, `items` and attributes replaced), and the
/// rolled loadouts in client order.
///
/// # Errors
///
/// As [`roll`].
pub(crate) fn apply(
    content: &ContentPack,
    seed: [u32; 2],
    room_generation: u8,
    clients: &[ClientSetup],
) -> Result<(Vec<ClientSetup>, Vec<Loadout>), SimError> {
    let mut rolled = Vec::new();
    let clients = clients
        .iter()
        .map(|client| {
            let mut setup = client.clone();

            if let Some(difficulty) = client.cpu {
                let loadout = roll(content, seed, client.id, difficulty, room_generation)?;

                setup.bot_def.clone_from(&loadout.bot_def);
                setup.items.clone_from(&loadout.items);
                setup.base_attributes = loadout.attributes;
                rolled.push(loadout);
            }
            Ok(setup)
        })
        .collect::<Result<Vec<_>, SimError>>()?;

    rolled.sort_by_key(|loadout| loadout.client_id);
    Ok((clients, rolled))
}

/// The loadouts of a running match's CPU seats, read back from its clients (what `apply` wrote at the start).
#[must_use]
pub fn of_state(state: &botzin_game_schema::state::MatchState) -> Vec<Loadout> {
    state
        .cpus
        .iter()
        .filter_map(|cpu| {
            let client = crate::access::client(state, cpu.client_id)?;

            Some(Loadout {
                client_id: cpu.client_id,
                difficulty: cpu.difficulty,
                bot_def: client.bot_def.clone(),
                items: client.items.clone(),
                attributes: client.base_attributes,
            })
        })
        .collect()
}
