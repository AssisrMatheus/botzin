//! Copies of a whole [`MatchState`] into a state that already exists, allocating nothing once warm (T-305).
//!
//! The rollback ring saves and restores a state every tick, and the shell's tick keeps the previous state for
//! interpolation. `MatchState::clone_from` (the field-wise `Clone` of `botzin-game-schema`) already reuses every
//! `String` and `Vec` it finds, but it still drops what the source lacks and allocates what the target lacks: a
//! projectile, field item, bot, client or inventory entry that one state has and the other does not, and an
//! `Option` with text (a mounted weapon, a last hit) that is set in one and empty in the other. A [`StateCopier`]
//! keeps those leftovers as spares and hands them back when the next copy needs one, so the copies stop allocating
//! once they hold as many of each as the largest states copied so far.
//!
//! A text that has to grow is given room for at least 32 bytes, so a reused buffer grows once at most instead of each
//! time it takes a longer content key. The result is the state `clone_from` gives, field for field. Each copy below
//! names every field of its struct without `..`, so a field added to the state does not compile until it is copied
//! here.

use botzin_game_schema::state::{
    BotState, ClientState, FieldItemState, InventoryEntry, LastDamage, MatchState, ProjectileState,
};

/// The least capacity a copied text is given when it must grow, so a reused buffer grows once at most for every content
/// key (they are shorter) instead of each time it takes a longer one.
const TEXT_CAPACITY: usize = 32;

/// How many spares of each kind a copier keeps; more are dropped, as `TickBuffers` drops text beyond its pool.
const SPARES: usize = 64;

/// The spare elements and texts of earlier copies, reused by later ones. It holds no simulation state: a spare is
/// overwritten before it is read.
#[derive(Debug)]
pub struct StateCopier {
    /// Clients a copy removed.
    clients: Vec<ClientState>,
    /// Bots a copy removed.
    bots: Vec<BotState>,
    /// Projectiles a copy removed.
    projectiles: Vec<ProjectileState>,
    /// Field items a copy removed.
    items: Vec<FieldItemState>,
    /// Inventory entries a copy removed.
    inventory: Vec<InventoryEntry>,
    /// Texts a copy removed: mounted weapons and client item keys.
    texts: Vec<String>,
    /// Last hits a copy cleared.
    damages: Vec<LastDamage>,
}

impl Default for StateCopier {
    /// A copier with room for 64 spares of each kind.
    fn default() -> Self {
        Self::new()
    }
}

impl StateCopier {
    /// A copier with room for 64 spares of each kind and none held yet.
    #[must_use]
    pub fn new() -> Self {
        Self {
            clients: Vec::with_capacity(SPARES),
            bots: Vec::with_capacity(SPARES),
            projectiles: Vec::with_capacity(SPARES),
            items: Vec::with_capacity(SPARES),
            inventory: Vec::with_capacity(SPARES),
            texts: Vec::with_capacity(SPARES),
            damages: Vec::with_capacity(SPARES),
        }
    }

    /// Makes `into` equal to `from`, reusing the storage `into` and the spares hold.
    pub fn copy(&mut self, into: &mut MatchState, from: &MatchState) {
        let Self {
            clients: spare_clients,
            bots: spare_bots,
            projectiles: spare_projectiles,
            items: spare_items,
            inventory: spare_inventory,
            texts: spare_texts,
            damages: spare_damages,
        } = self;
        let MatchState {
            schema_version,
            content_version,
            map_id,
            tick,
            rng,
            settings,
            run_stage,
            turn,
            schedules,
            limits,
            team_mix,
            winner_team,
            wind,
            playing_order,
            clients,
            spawn_use,
            bots,
            projectiles,
            items,
            walls,
            next_entity_id,
            scenario_wind,
            loop_turn_client,
            cpus,
        } = into;

        *schema_version = from.schema_version;
        copy_text(content_version, &from.content_version);
        copy_text(map_id, &from.map_id);
        *tick = from.tick;
        *rng = from.rng;
        *settings = from.settings;
        *run_stage = from.run_stage;
        *turn = from.turn;
        *schedules = from.schedules;
        *limits = from.limits;
        *team_mix = from.team_mix;
        *winner_team = from.winner_team;
        *wind = from.wind;
        playing_order.clone_from(&from.playing_order);
        copy_vec(clients, &from.clients, spare_clients, |into, from| {
            copy_client(into, from, spare_texts);
        });
        spawn_use.clone_from(&from.spawn_use);
        copy_vec(bots, &from.bots, spare_bots, |into, from| {
            copy_bot(into, from, spare_texts, spare_inventory, spare_damages);
        });
        copy_vec(
            projectiles,
            &from.projectiles,
            spare_projectiles,
            copy_projectile,
        );
        copy_vec(items, &from.items, spare_items, copy_item);
        walls.clone_from(&from.walls);
        *next_entity_id = from.next_entity_id;
        *loop_turn_client = from.loop_turn_client;
        *scenario_wind = from.scenario_wind;
        cpus.clone_from(&from.cpus);
    }
}

/// Makes `into` equal to `from`; a buffer too small for `from` grows to at least [`TEXT_CAPACITY`].
fn copy_text(into: &mut String, from: &str) {
    if into.capacity() < from.len() {
        into.clear();
        into.reserve(from.len().max(TEXT_CAPACITY));
    }
    into.clear();
    into.push_str(from);
}

/// A value a copy can keep as a spare.
trait Spare: Sized {
    /// A new value equal to `source`, for a copy that found no spare (the warm-up). Its texts get room for
    /// [`TEXT_CAPACITY`] bytes, so the value can later be reused for a longer key without growing.
    fn fresh(source: &Self) -> Self;
}

impl Spare for String {
    /// A copy of `source` with room for [`TEXT_CAPACITY`] bytes.
    fn fresh(source: &Self) -> Self {
        let mut text = Self::with_capacity(source.len().max(TEXT_CAPACITY));

        text.push_str(source);
        text
    }
}

impl Spare for InventoryEntry {
    /// A copy with a roomy item key.
    fn fresh(source: &Self) -> Self {
        Self {
            item: String::fresh(&source.item),
            count: source.count,
        }
    }
}

impl Spare for LastDamage {
    /// A copy with a roomy damage type.
    fn fresh(source: &Self) -> Self {
        Self {
            amount: source.amount,
            source_client: source.source_client,
            damage_type: String::fresh(&source.damage_type),
            kind: source.kind,
        }
    }
}

impl Spare for ProjectileState {
    /// A copy with a roomy weapon key.
    fn fresh(source: &Self) -> Self {
        Self {
            id: source.id,
            weapon_id: String::fresh(&source.weapon_id),
            owner_client: source.owner_client,
            owner_bot: source.owner_bot,
            position: source.position,
            velocity: source.velocity,
            launch_position: source.launch_position,
            spawned_at_ms: source.spawned_at_ms,
            pending_inheritance: source.pending_inheritance,
            guided_velocity: source.guided_velocity,
            counter: source.counter,
            exploded_at_ms: source.exploded_at_ms,
            follow: source.follow,
        }
    }
}

impl Spare for FieldItemState {
    /// A copy with a roomy item key.
    fn fresh(source: &Self) -> Self {
        Self {
            id: source.id,
            created_at_ms: source.created_at_ms,
            item: String::fresh(&source.item),
            position: source.position,
            velocity: source.velocity,
            at_rest: source.at_rest,
            at_rest_counter: source.at_rest_counter,
            picked: source.picked,
            delete_at_ms: source.delete_at_ms,
        }
    }
}

impl Spare for ClientState {
    /// A clone: a client joins once per match, so its texts keep their exact size.
    fn fresh(source: &Self) -> Self {
        source.clone()
    }
}

impl Spare for BotState {
    /// A clone: a bot entity is made once (a respawn reuses a parked one), so its texts keep their exact size.
    fn fresh(source: &Self) -> Self {
        source.clone()
    }
}

/// Keeps `value` as a spare while there is room, so the spare list never grows past its capacity.
fn keep<T>(spare: &mut Vec<T>, value: T) {
    if spare.len() < spare.capacity() {
        spare.push(value);
    }
}

/// Makes `into` equal to `from`: elements past `from`'s length become spares, the shared prefix is copied in place
/// with `copy`, and the missing tail is copied into spares (made with [`Spare::fresh`] only when none is left).
fn copy_vec<T: Spare>(
    into: &mut Vec<T>,
    from: &[T],
    spare: &mut Vec<T>,
    mut copy: impl FnMut(&mut T, &T),
) {
    while into.len() > from.len() {
        if let Some(extra) = into.pop() {
            keep(spare, extra);
        }
    }
    let shared = into.len();

    for (target, source) in into.iter_mut().zip(from) {
        copy(target, source);
    }
    for source in from.iter().skip(shared) {
        let element = match spare.pop() {
            Some(mut reused) => {
                copy(&mut reused, source);
                reused
            }
            None => T::fresh(source),
        };

        into.push(element);
    }
}

/// Makes `into` equal to `from` with `copy`, keeping a cleared value as a spare and filling an empty one from the
/// spares (made with [`Spare::fresh`] only when none is left).
fn copy_option<T: Spare>(
    into: &mut Option<T>,
    from: Option<&T>,
    spare: &mut Vec<T>,
    copy: impl FnOnce(&mut T, &T),
) {
    match (into.as_mut(), from) {
        (Some(target), Some(source)) => copy(target, source),
        (None, Some(source)) => {
            *into = Some(match spare.pop() {
                Some(mut reused) => {
                    copy(&mut reused, source);
                    reused
                }
                None => T::fresh(source),
            });
        }
        (Some(_), None) => {
            if let Some(cleared) = into.take() {
                keep(spare, cleared);
            }
        }
        (None, None) => {}
    }
}

/// Makes the client `into` equal to `from`.
fn copy_client(into: &mut ClientState, from: &ClientState, spare_texts: &mut Vec<String>) {
    let ClientState {
        id,
        team,
        is_admin,
        connected,
        ready,
        base_attributes,
        name_base,
        bot_def,
        items,
        score,
        kills,
        num_spawns,
        spawn_history,
        bots,
        parked_bots,
        player,
        player_num,
    } = into;

    *id = from.id;
    *team = from.team;
    *is_admin = from.is_admin;
    *connected = from.connected;
    *ready = from.ready;
    *base_attributes = from.base_attributes;
    copy_text(name_base, &from.name_base);
    copy_text(bot_def, &from.bot_def);
    copy_vec(items, &from.items, spare_texts, |into, from| {
        copy_text(into, from);
    });
    *score = from.score;
    *kills = from.kills;
    *num_spawns = from.num_spawns;
    spawn_history.clone_from(&from.spawn_history);
    bots.clone_from(&from.bots);
    parked_bots.clone_from(&from.parked_bots);
    *player = from.player;
    *player_num = from.player_num;
}

/// Makes the bot `into` equal to `from`.
fn copy_bot(
    into: &mut BotState,
    from: &BotState,
    spare_texts: &mut Vec<String>,
    spare_inventory: &mut Vec<InventoryEntry>,
    spare_damages: &mut Vec<LastDamage>,
) {
    let BotState {
        id,
        client_id,
        slot,
        def_id,
        name,
        life,
        damage,
        damage_display,
        decoy_source,
        engineering_fade,
        position,
        velocity,
        yaw,
        pitch,
        eye_angles,
        first_person,
        move_locked,
        mounted_weapon,
        inventory,
        image,
        last_damage,
        last_impulse_client,
        destroy_at_ms,
        remove_at_ms,
        fade_until_ms,
        in_liquid,
        liquid_damage_at_ms,
        recovering,
        recover_ticks,
        reverse_pending,
        repair_reserve,
        jump_delay,
        jump_surface_last_contact,
        jump_surface_normal,
        action,
        action_playback,
    } = into;

    *id = from.id;
    *client_id = from.client_id;
    *slot = from.slot;
    copy_text(def_id, &from.def_id);
    copy_text(name, &from.name);
    *life = from.life;
    *damage = from.damage;
    *decoy_source = from.decoy_source;
    *engineering_fade = from.engineering_fade;
    *damage_display = from.damage_display;
    *position = from.position;
    *velocity = from.velocity;
    *yaw = from.yaw;
    *pitch = from.pitch;
    *eye_angles = from.eye_angles;
    *first_person = from.first_person;
    *move_locked = from.move_locked;
    copy_option(
        mounted_weapon,
        from.mounted_weapon.as_ref(),
        spare_texts,
        |into, from| copy_text(into, from),
    );
    copy_vec(inventory, &from.inventory, spare_inventory, copy_entry);
    *image = from.image;
    copy_option(
        last_damage,
        from.last_damage.as_ref(),
        spare_damages,
        copy_damage,
    );
    *last_impulse_client = from.last_impulse_client;
    *destroy_at_ms = from.destroy_at_ms;
    *remove_at_ms = from.remove_at_ms;
    *fade_until_ms = from.fade_until_ms;
    *in_liquid = from.in_liquid;
    *liquid_damage_at_ms = from.liquid_damage_at_ms;
    *recovering = from.recovering;
    *recover_ticks = from.recover_ticks;
    *reverse_pending = from.reverse_pending;
    *repair_reserve = from.repair_reserve;
    *jump_delay = from.jump_delay;
    *jump_surface_last_contact = from.jump_surface_last_contact;
    *jump_surface_normal = from.jump_surface_normal;
    *action = from.action;
    *action_playback = from.action_playback;
}

/// Makes the inventory entry `into` equal to `from`.
fn copy_entry(into: &mut InventoryEntry, from: &InventoryEntry) {
    let InventoryEntry { item, count } = into;

    copy_text(item, &from.item);
    *count = from.count;
}

/// Makes the last hit `into` equal to `from`.
fn copy_damage(into: &mut LastDamage, from: &LastDamage) {
    let LastDamage {
        amount,
        source_client,
        damage_type,
        kind,
    } = into;

    *amount = from.amount;
    *source_client = from.source_client;
    copy_text(damage_type, &from.damage_type);
    *kind = from.kind;
}

/// Makes the projectile `into` equal to `from`.
fn copy_projectile(into: &mut ProjectileState, from: &ProjectileState) {
    let ProjectileState {
        id,
        weapon_id,
        owner_client,
        owner_bot,
        position,
        velocity,
        launch_position,
        spawned_at_ms,
        pending_inheritance,
        guided_velocity,
        counter,
        exploded_at_ms,
        follow,
    } = into;

    *id = from.id;
    copy_text(weapon_id, &from.weapon_id);
    *owner_client = from.owner_client;
    *owner_bot = from.owner_bot;
    *position = from.position;
    *velocity = from.velocity;
    *launch_position = from.launch_position;
    *spawned_at_ms = from.spawned_at_ms;
    *pending_inheritance = from.pending_inheritance;
    *guided_velocity = from.guided_velocity;
    *counter = from.counter;
    *exploded_at_ms = from.exploded_at_ms;
    *follow = from.follow;
}

/// Makes the field item `into` equal to `from`.
fn copy_item(into: &mut FieldItemState, from: &FieldItemState) {
    let FieldItemState {
        id,
        created_at_ms,
        item,
        position,
        velocity,
        at_rest,
        at_rest_counter,
        picked,
        delete_at_ms,
    } = into;

    *id = from.id;
    *created_at_ms = from.created_at_ms;
    copy_text(item, &from.item);
    *position = from.position;
    *velocity = from.velocity;
    *at_rest = from.at_rest;
    *at_rest_counter = from.at_rest_counter;
    *picked = from.picked;
    *delete_at_ms = from.delete_at_ms;
}
