//! The CPU's perception: a lazy blackboard built per decision (ADR 0061, Decision 5).
//!
//! Each slot is computed at most once per decision, on first read, from the match state, the content and the world;
//! leaves read slots and never the world directly. There is no fog of war (owner, 2026-11-30): every difficulty sees
//! every bot's exact position, health and team, the wind and the turn clock; difficulty changes only how well a leaf
//! estimates and searches. The blackboard holds fixed-size lists, so building and reading it allocates nothing.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, DroneKind};
use botzin_game_schema::state::{CpuDifficulty, CpuState, Life, MatchState, TurnPhase};

use crate::access::{client, turn_client_id};
use crate::world::WorldQuery;

/// The most bots a list holds: ten clients of two bots, with room to spare.
pub const MAX_BOTS: usize = 32;

/// The most bots of one seat a list holds (`playersPerClient` is at most 2).
pub const MAX_OWN_BOTS: usize = 4;

/// What the CPU sees of one bot.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BotView {
    /// Entity id.
    pub id: u32,
    /// Owning client.
    pub client_id: u8,
    /// The owner's team.
    pub team: u8,
    /// Position.
    pub position: Vec3,
    /// Hit points left (`maxDamage - damage`).
    pub health: f32,
    /// Hit points when undamaged (`maxDamage`).
    pub max_health: f32,
    /// Distance to the nearest fall, kill volume or mission-area edge found by the edge probes ([`hazard_probe`];
    /// `f32::MAX` when none is within reach of the probes).
    pub hazard_distance: f32,
    /// The horizontal unit direction toward that hazard (zero when none was found).
    pub hazard_dir: [f32; 2],
    /// Distance from the seat's controlled bot (0 when it has none).
    pub distance: f32,
}

impl BotView {
    /// Whether the probes found a direction toward a hazard (a bot standing in one has none).
    #[must_use]
    pub fn hazard_ahead(&self) -> bool {
        self.hazard_dir[0].abs() + self.hazard_dir[1].abs() > 0.5
    }
}

/// One of the seat's own bots: its view plus its tray.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OwnBot {
    /// What any bot shows.
    pub view: BotView,
    /// The seat controls this bot now.
    pub controlled: bool,
    /// Weapons in the tray (slot count).
    pub slots: u8,
    /// Tray slots (bit `n` for slot `n`) holding a damaging weapon with ammunition ([`super::loadout::is_damaging`]).
    pub damaging: u16,
    /// The tray slot of the mounted weapon.
    pub mounted_slot: Option<u8>,
    /// The tray weapons with ammunition and their roles, in slot order (the first [`MAX_TRAY_VIEW`]).
    pub tray: Fixed<TrayWeapon, MAX_TRAY_VIEW>,
}

/// The most tray weapons the blackboard shows per bot.
pub const MAX_TRAY_VIEW: usize = 6;

/// One tray weapon of an own bot.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TrayWeapon {
    /// Its tray slot.
    pub slot: u8,
    /// Its role ([`super::roles::classify`]).
    pub role: super::roles::WeaponRole,
    /// Ammunition left.
    pub ammo: u16,
    /// The image's `activate` time, ms (equipping it).
    pub activate_ms: u32,
    /// The image's charge rate per second.
    pub power_rate: f32,
}

impl Default for TrayWeapon {
    fn default() -> Self {
        Self {
            slot: u8::MAX,
            role: super::roles::WeaponRole {
                role: super::roles::Role::Inert,
                harm: super::roles::Harm::default(),
                guided: true,
                charged: false,
                deployed_faces: 0,
                keeps_turn: false,
            },
            ammo: 0,
            activate_ms: 0,
            power_rate: 0.0,
        }
    }
}

impl OwnBot {
    /// The first tray weapon of `role` with ammunition the CPU can use.
    #[must_use]
    pub fn weapon_of(&self, role: super::roles::Role) -> Option<TrayWeapon> {
        self.tray
            .as_slice()
            .iter()
            .find(|weapon| weapon.role.role == role && weapon.ammo > 0)
            .copied()
    }

    /// The tray weapon in `slot`.
    #[must_use]
    pub fn weapon_in(&self, slot: u8) -> Option<TrayWeapon> {
        self.tray
            .as_slice()
            .iter()
            .find(|weapon| weapon.slot == slot)
            .copied()
    }

    /// The bot's health share, `0..=1`.
    #[must_use]
    pub fn health_share(&self) -> f32 {
        if self.view.max_health > 0.0 {
            self.view.health / self.view.max_health
        } else {
            0.0
        }
    }
}

/// A fixed list of up to `N` items.
#[derive(Clone, Copy, Debug)]
pub struct Fixed<T: Copy + Default, const N: usize> {
    /// The items, the first `len` valid.
    items: [T; N],
    /// Valid items.
    len: usize,
}

impl<T: Copy + Default, const N: usize> Default for Fixed<T, N> {
    fn default() -> Self {
        Self {
            items: [T::default(); N],
            len: 0,
        }
    }
}

impl<T: Copy + Default, const N: usize> Fixed<T, N> {
    /// Appends `item`; drops it when full.
    pub fn push(&mut self, item: T) {
        if let Some(slot) = self.items.get_mut(self.len) {
            *slot = item;
            self.len += 1;
        }
    }

    /// The items.
    #[must_use]
    pub fn as_slice(&self) -> &[T] {
        self.items.get(..self.len).unwrap_or(&[])
    }

    /// Whether the list is full.
    #[must_use]
    pub const fn is_full(&self) -> bool {
        self.len >= N
    }
}

impl<T: Copy + Default + PartialEq, const N: usize> PartialEq for Fixed<T, N> {
    fn eq(&self, other: &Self) -> bool {
        self.as_slice() == other.as_slice()
    }
}

/// The most field items a list holds.
pub const MAX_ITEMS: usize = 16;

/// A field item (a care package) on the map, as the CPU sees it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ItemView {
    /// Entity id.
    pub id: u32,
    /// Its index in `MatchState.items` (its key is `items[index].item`).
    pub index: usize,
    /// Position.
    pub position: Vec3,
    /// The horizontal distance each own bot would walk to it, in [`Blackboard::own_bots`] order (a straight-line
    /// estimate; no path search).
    pub walk: [f32; MAX_OWN_BOTS],
}

/// The drones the seat's loadout carries.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Drones {
    /// A repair drone.
    pub repair: bool,
    /// A shield drone.
    pub shield: bool,
}

/// The shot search as the blackboard shows it: the subject of the reach tables, the phase, how far it went and the
/// best candidate of each goal kind.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ShotCandidates {
    /// The bot whose heading the tables study (0 before a search).
    pub target_bot: u32,
    /// The phase.
    pub phase: botzin_game_schema::state::CpuSearchPhase,
    /// Work items done in the phase.
    pub traced: u16,
    /// Work items of the phase.
    pub total: u16,
    /// The best candidate of each goal kind.
    pub options: [Option<botzin_game_schema::state::CpuCandidate>;
        botzin_game_schema::state::CPU_GOAL_KINDS],
}

impl ShotCandidates {
    /// Whether the search evaluated every candidate.
    #[must_use]
    pub fn done(&self) -> bool {
        self.phase == botzin_game_schema::state::CpuSearchPhase::Done
    }
}

/// The blackboard of one decision.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
pub struct Blackboard<'a> {
    /// The content pack.
    pub content: &'a ContentPack,
    /// The match state at the start of the tick.
    pub state: &'a MatchState,
    /// The static world.
    pub world: &'a dyn WorldQuery,
    /// The seat's memory at the start of the decision.
    pub cpu: CpuState,
    /// The seat's tuning during this decision.
    pub tuning: super::tuning::Tuning,
    /// The tick being decided for.
    pub tick: u32,
    /// The seat's team.
    team: u8,
    /// Slot: own bots.
    own: Option<Fixed<OwnBot, MAX_OWN_BOTS>>,
    /// Slot: living enemy bots.
    enemies: Option<Fixed<BotView, MAX_BOTS>>,
    /// Slot: living allied bots (other clients of the team).
    allies: Option<Fixed<BotView, MAX_BOTS>>,
    /// Slot: the wind velocity.
    wind: Option<Vec3>,
    /// Slot: the drones.
    drones: Option<Drones>,
    /// Slot: the field items on the map.
    items: Option<Fixed<ItemView, MAX_ITEMS>>,
    /// Slot: the re-check of the seat's intention (`None` without one), valid once `intention_read`.
    intention: Option<super::intention::Verdict>,
    /// Whether the intention slot was computed.
    intention_read: bool,
    /// Slot computations so far, for the at-most-once test.
    #[cfg(test)]
    pub(crate) computed: u32,
}

impl<'a> Blackboard<'a> {
    /// The blackboard of `cpu`'s decision at `tick`.
    #[must_use]
    pub fn new(
        content: &'a ContentPack,
        state: &'a MatchState,
        world: &'a dyn WorldQuery,
        cpu: CpuState,
        tick: u32,
    ) -> Self {
        Self {
            content,
            state,
            world,
            cpu,
            tuning: super::tuning::tuning(cpu.difficulty),
            tick,
            team: client(state, cpu.client_id).map_or(0, |owner| owner.team),
            own: None,
            enemies: None,
            allies: None,
            wind: None,
            drones: None,
            items: None,
            intention: None,
            intention_read: false,
            #[cfg(test)]
            computed: 0,
        }
    }

    /// The seat's client id.
    #[must_use]
    pub const fn seat(&self) -> u8 {
        self.cpu.client_id
    }

    /// The seat's difficulty.
    #[must_use]
    pub const fn difficulty(&self) -> CpuDifficulty {
        self.cpu.difficulty
    }

    /// The seat's team.
    #[must_use]
    pub const fn team(&self) -> u8 {
        self.team
    }

    /// Whether the seat owns the turn and may act (`Active` phase).
    #[must_use]
    pub fn my_turn_active(&self) -> bool {
        my_turn_active(self.state, self.cpu.client_id)
    }

    /// Notes one slot computation (tests count them).
    #[cfg_attr(
        not(test),
        expect(clippy::unused_self, reason = "counts only in tests")
    )]
    const fn note(&mut self) {
        #[cfg(test)]
        {
            self.computed += 1;
        }
    }

    /// Slot: the seat's bots, with health, position and tray.
    pub fn own_bots(&mut self) -> &[OwnBot] {
        if self.own.is_none() {
            self.note();
            let controlled = crate::players::controlled_bot(self.state, self.cpu.client_id);
            let mut list = Fixed::default();

            for found in self
                .state
                .bots
                .iter()
                .filter(|bot| bot.client_id == self.cpu.client_id && bot.life == Life::Alive)
            {
                let view = self.view(found, controlled);
                let mut slots = 0_u8;
                let mut damaging = 0_u16;
                let mut mounted_slot = None;
                let mut tray = Fixed::default();

                for (slot, key) in crate::tray::weapon_slots(self.content, found).enumerate() {
                    let index = u8::try_from(slot).unwrap_or(u8::MAX);

                    slots = slots.saturating_add(1);
                    if found.mounted_weapon.as_deref() == Some(key) {
                        mounted_slot = Some(index);
                    }
                    let ammo_key = crate::image::ammo_item(key);
                    let ammo = found
                        .inventory
                        .iter()
                        .find(|held| held.item == ammo_key)
                        .map_or(0, |held| held.count);
                    let Some(weapon) = self.content.weapons.get(key) else {
                        continue;
                    };

                    if ammo > 0 && super::loadout::is_damaging(weapon) && index < 16 {
                        damaging |= 1 << index;
                    }
                    tray.push(TrayWeapon {
                        slot: index,
                        role: super::roles::classify(weapon),
                        ammo,
                        activate_ms: weapon.image.activate_ms,
                        power_rate: weapon.image.power_rate,
                    });
                }
                list.push(OwnBot {
                    view,
                    controlled: controlled == Some(found.id),
                    slots,
                    damaging,
                    mounted_slot,
                    tray,
                });
            }
            self.own = Some(list);
        }
        self.own.as_ref().map_or(&[], Fixed::as_slice)
    }

    /// The seat's controlled bot, when it is alive.
    pub fn controlled_bot(&mut self) -> Option<OwnBot> {
        self.own_bots().iter().find(|own| own.controlled).copied()
    }

    /// Slot: the drones of the seat's loadout.
    pub fn drones(&mut self) -> Drones {
        if let Some(drones) = self.drones {
            return drones;
        }
        self.note();
        let drones =
            client(self.state, self.cpu.client_id).map_or_else(Drones::default, |owner| Drones {
                repair: self
                    .content
                    .equipped_drone(&owner.items, DroneKind::Repair)
                    .is_some(),
                shield: self
                    .content
                    .equipped_drone(&owner.items, DroneKind::Shield)
                    .is_some(),
            });

        self.drones = Some(drones);
        drones
    }

    /// Slot: the living enemy bots, in state order.
    pub fn enemies(&mut self) -> &[BotView] {
        if self.enemies.is_none() {
            self.note();
            self.enemies = Some(self.collect(true));
        }
        self.enemies.as_ref().map_or(&[], Fixed::as_slice)
    }

    /// Slot: the living allied bots of other clients of the team, in state order.
    pub fn allies(&mut self) -> &[BotView] {
        if self.allies.is_none() {
            self.note();
            let list = self.collect(false);

            self.allies = Some(list);
        }
        self.allies.as_ref().map_or(&[], Fixed::as_slice)
    }

    /// The nearest enemy of the controlled bot; ties break by the lowest client id, then the lowest bot index.
    pub fn nearest_enemy(&mut self) -> Option<BotView> {
        let mut best: Option<BotView> = None;

        for view in self.enemies() {
            let better = best.is_none_or(|kept| {
                view.distance < kept.distance
                    || (view.distance.total_cmp(&kept.distance).is_eq()
                        && view.client_id < kept.client_id)
            });
            if better {
                best = Some(*view);
            }
        }
        best
    }

    /// Slot: the wind velocity, exact for every difficulty (no fog of war: a person reads it on the HUD). How well a
    /// seat accounts for it is the search's estimate ([`super::search::estimated_wind`]).
    pub fn wind(&mut self) -> Vec3 {
        if let Some(wind) = self.wind {
            return wind;
        }
        self.note();
        let wind = crate::flight::wind_vector(&self.state.wind);

        self.wind = Some(wind);
        wind
    }

    /// Slot: the field items (care packages) on the map that can still be picked, in state order, with each own bot's
    /// walking distance (owner, 2026-11-30).
    // spec: docs/specs/game/cpu-players.md#care-packages
    pub fn field_items(&mut self) -> &[ItemView] {
        if self.items.is_none() {
            let mut origins = [None; MAX_OWN_BOTS];

            for (slot, own) in origins.iter_mut().zip(self.own_bots()) {
                *slot = Some(own.view.position);
            }
            self.note();
            let mut list = Fixed::default();

            for (index, item) in self.state.items.iter().enumerate() {
                if item.picked || item.delete_at_ms.is_some() {
                    continue;
                }
                let mut walk = [f32::MAX; MAX_OWN_BOTS];

                for (distance, origin) in walk.iter_mut().zip(origins) {
                    if let Some(from) = origin {
                        *distance = crate::dmath::hypotf(
                            item.position[0] - from[0],
                            item.position[1] - from[1],
                        );
                    }
                }
                list.push(ItemView {
                    id: item.id,
                    index,
                    position: item.position,
                    walk,
                });
            }
            self.items = Some(list);
        }
        self.items.as_ref().map_or(&[], Fixed::as_slice)
    }

    /// Slot: the seat's intention compared with the present ([`super::intention::compare`]), `None` without one.
    // spec: docs/specs/game/cpu-players.md#intentions-across-turns
    pub fn intention_verdict(&mut self) -> Option<super::intention::Verdict> {
        if self.intention_read {
            return self.intention;
        }
        self.note();
        self.intention = self.cpu.intention.map(|intention| {
            super::intention::compare(self.content, self.state, &intention, self.cpu.difficulty)
        });
        self.intention_read = true;
        self.intention
    }

    /// Whether a bot standing at `from` would be in danger over `point` ([`is_hazard`]).
    #[must_use]
    pub fn hazard_at(&self, from: Vec3, point: Vec3) -> bool {
        is_hazard(
            self.content,
            self.state,
            self.world,
            from,
            point[0],
            point[1],
        )
    }

    /// Checks the real placement of a teleport at the bot's current aim and requested charge.
    // spec: docs/specs/game/cpu-players.md#ground-navigation
    pub(super) fn safe_teleport(
        &self,
        found: &botzin_game_schema::state::BotState,
        power: f32,
        goal: Vec3,
    ) -> Option<()> {
        let key = found.mounted_weapon.as_deref()?;
        let weapon = self.content.weapons.get(key)?;
        let shot = crate::trajectory::ShotQuery {
            bot: found.id,
            weapon: key,
            yaw: found.yaw,
            pitch: found.pitch,
            power: super::plan::charge_lattice(power, weapon, self.content.ruleset.tick_ms),
            wind: None,
        };
        let mut prediction = crate::trajectory::ShotPrediction::default();
        crate::trajectory::predict_shot(
            self.content,
            self.state,
            self.world,
            &shot,
            &mut prediction,
        )?;
        let hit = prediction.landing.hit?;
        let impact = crate::world::WorldHit {
            t: 0.0,
            point: hit.point,
            normal: hit.normal,
        }
        .impact_point();
        let mut ctx = crate::tick::Ctx::new(self.content, self.world, self.tick);
        let destination =
            crate::engineering::teleport_destination(self.state, &mut ctx, impact, hit.normal)?;
        let ground = super::navigation::Ground::new(self.content, self.state, self.world, found)?;
        let foot = ground.segment(destination, destination)?;
        (super::search::flat_distance(foot, goal)
            < super::search::flat_distance(found.position, goal))
        .then_some(())
    }

    /// Slot: the full length of a turn in this room (`MatchSettings.turn_time_ms`).
    // spec: docs/specs/game/cpu-players.md#turn-time
    #[must_use]
    pub const fn turn_length_ms(&self) -> u32 {
        self.state.settings.turn_time_ms
    }

    /// Slot: whole ticks left on the turn clock, when it runs.
    // spec: docs/specs/game/cpu-players.md#turn-time
    #[must_use]
    pub fn turn_ticks_left(&self) -> Option<u32> {
        self.turn_time_left_ms()
            .map(|left| left / self.content.ruleset.tick_ms.max(1))
    }

    /// Slot: milliseconds left on the turn clock, when it runs.
    #[must_use]
    pub fn turn_time_left_ms(&self) -> Option<u32> {
        let now = self.tick.saturating_mul(self.content.ruleset.tick_ms);

        self.state
            .schedules
            .end_turn
            .map(|at| at.saturating_sub(now))
    }

    /// Slot: where the previous shot landed relative to its target.
    #[must_use]
    pub const fn last_miss(&self) -> Option<Vec3> {
        self.cpu.last_miss
    }

    /// Slot: the shot search and its candidates (the traces run on the think ticks, [`super::search`]).
    #[must_use]
    pub const fn shot_candidates(&self) -> ShotCandidates {
        ShotCandidates {
            target_bot: self.cpu.search.target_bot,
            phase: self.cpu.search.phase,
            traced: self.cpu.search.next,
            total: self.cpu.search.total,
            options: self.cpu.search.options,
        }
    }

    /// The living bots of other clients: the enemy team's when `enemies`, else the seat's own team's.
    fn collect(&self, enemies: bool) -> Fixed<BotView, MAX_BOTS> {
        let controlled = crate::players::controlled_bot(self.state, self.cpu.client_id);
        let mut list = Fixed::default();

        for found in &self.state.bots {
            if found.life != Life::Alive || found.client_id == self.cpu.client_id {
                continue;
            }
            let team = client(self.state, found.client_id).map_or(0, |owner| owner.team);

            if (team != self.team) == enemies {
                list.push(self.view(found, controlled));
            }
        }
        list
    }

    /// The view of `found`, with distances from the seat's controlled bot.
    fn view(
        &self,
        found: &botzin_game_schema::state::BotState,
        controlled: Option<u32>,
    ) -> BotView {
        let max_health = self
            .content
            .bots
            .get(&found.def_id)
            .map_or(0.0, |def| def.max_damage);
        let origin = controlled
            .and_then(|id| crate::access::bot(self.state, id))
            .map(|own| own.position);

        let (hazard_distance, hazard_dir) =
            hazard_probe(self.content, self.state, self.world, found.position);

        BotView {
            id: found.id,
            client_id: found.client_id,
            team: client(self.state, found.client_id).map_or(0, |owner| owner.team),
            position: found.position,
            health: (max_health - found.damage).max(0.0),
            max_health,
            hazard_distance,
            hazard_dir,
            distance: origin.map_or(0.0, |from| {
                crate::fmath::length(crate::fmath::sub(found.position, from))
            }),
        }
    }
}

/// Whether `seat` owns the turn in the `Active` phase.
#[must_use]
pub fn my_turn_active(state: &MatchState, seat: u8) -> bool {
    state.turn.phase == TurnPhase::Active && turn_client_id(state) == Some(seat)
}

/// The probe distances of [`hazard_probe`], units.
const PROBE_DISTANCES: [f32; 8] = [1.5, 3.0, 5.0, 8.0, 12.0, 18.0, 26.0, 36.0];

/// The ground drop below a bot that counts as a fall, units.
pub const FALL_DROP: f32 = 15.0;

/// Whether a bot at `from` that ends up over `(x, y)` is in danger there: outside the mission area, over ground that
/// lies within a kill volume's box (a fall into it), or above a drop of more than [`FALL_DROP`]. Missing ground counts as a fall.
#[must_use]
pub fn is_hazard(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    from: Vec3,
    x: f32,
    y: f32,
) -> bool {
    let Some(map) = content.maps.get(&state.map_id) else {
        return false;
    };
    let [ax, ay, aw, ah] = map.mission_area.area;

    if x < ax || x > ax + aw || y < ay || y > ay + ah {
        return true;
    }
    let ground = world.ground_height(x, y);

    if ground.is_none_or(|z| z < from[2] - FALL_DROP) {
        return true;
    }
    map.kill_volumes.iter().enumerate().any(|(index, volume)| {
        let found = world
            .kill_boxes()
            .get(index)
            .copied()
            .unwrap_or_else(|| crate::hazard::kill_volume_box(volume));
        let over = x >= found.min[0] && x <= found.max[0] && y >= found.min[1] && y <= found.max[1];

        over && ground.is_some_and(|z| z <= found.max[2] + 1.0)
    })
}

/// The edge probes (spec "Decision and execution": expensive work only behind slots): from `position`, eight
/// headings at growing distances; the nearest probe point that [`is_hazard`] marks gives the distance and the unit
/// direction to the hazard. `(f32::MAX, [0, 0])` when no probe finds one. Directions are tried in a fixed order, so
/// ties keep the first.
#[must_use]
pub fn hazard_probe(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    position: Vec3,
) -> (f32, [f32; 2]) {
    const HEADINGS: [[f32; 2]; 8] = [
        [1.0, 0.0],
        [0.707_106_77, 0.707_106_77],
        [0.0, 1.0],
        [-0.707_106_77, 0.707_106_77],
        [-1.0, 0.0],
        [-0.707_106_77, -0.707_106_77],
        [0.0, -1.0],
        [0.707_106_77, -0.707_106_77],
    ];
    let [px, py, _] = position;

    if is_hazard(content, state, world, position, px, py) {
        return (0.0, [0.0; 2]);
    }
    for distance in PROBE_DISTANCES {
        for [dx, dy] in HEADINGS {
            if is_hazard(
                content,
                state,
                world,
                position,
                px + dx * distance,
                py + dy * distance,
            ) {
                return (distance, [dx, dy]);
            }
        }
    }
    (f32::MAX, [0.0; 2])
}
