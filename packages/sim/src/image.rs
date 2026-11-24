//! The weapon image state machine (`ShapeBase::updateImageState` and `setImageState`).
//!
//! The states and their transitions are the `ShapeBaseImageData` datablock of the MVP weapons
//! (`script:base/server/weapons/singlecannon.cs:255 "stateName[\"0\"] = \"Preactivate\""` to `:311`); the
//! timeouts are content (`image.activateMs`, `startFireMs`, `fireMs`, `reloadMs`). The update order is stock
//! Torque's (`vendor/tge14/…/engine/game/shapeImage.cc:1660`): `delayTime -= dt`, then, once the delay has
//! run out, the ammo transition, the trigger transition and the timeout transition, one state change per
//! update; entering a state first checks the ammo and trigger transitions again (`:1546`).
//!
//! A state timeout is a count of object ticks, not of milliseconds: it expires in the first update whose
//! `delayTime` is 0 or less, which is `ceil(timeout / tickMs)` updates after entry. `HYPOTHESIS` (T-042): the
//! original accumulates `delayTime` in `f32`, so an exact multiple such as 0.8 s = 25 ticks may take one tick
//! more; traces decide.
//!
//! The charge in the `Power` state is cited (T-037, `docs/research/physics.md` "Charge rate"): each object tick adds
//! `statePowerRate x 0.032` (`bin:0x4d51f0`) and clamps to 1, bit for bit as the recorded released powers.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::content::{ContentPack, ImageDef, WeaponDef};
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::{ImageState, ImageStateName, Life, MatchState, TurnPhase};

use crate::access::{bot, bot_mut, ms_to_seconds, turn_client_id};
use crate::error::SimError;
use crate::tick::Ctx;
use crate::turn::{is_client_turn, on_fire, on_start_fire};

/// The inventory key of a weapon's ammunition (`SingleCannonAmmo`).
#[must_use]
pub fn ammo_item(weapon_id: &str) -> String {
    format!("{weapon_id}Ammo")
}

/// The scripts a state entry can run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Script {
    /// `onStartFire` (`stateScript["10"]`).
    StartFire,
    /// `onFire` (`stateScript["4"]`).
    Fire,
}

/// The timeout of `state` in milliseconds, `None` when it has none.
const fn timeout_ms(image: &ImageDef, state: ImageStateName) -> Option<u32> {
    let ms = match state {
        ImageStateName::Activate => image.activate_ms,
        ImageStateName::StartFire => image.start_fire_ms,
        ImageStateName::Fire => image.fire_ms,
        ImageStateName::Reload => image.reload_ms,
        ImageStateName::DryFire => image.dry_fire_ms,
        ImageStateName::Preactivate
        | ImageStateName::Ready
        | ImageStateName::Power
        | ImageStateName::NoAmmo
        | ImageStateName::Moving => 0,
    };

    if ms == 0 { None } else { Some(ms) }
}

/// Object ticks a timeout of `ms` lasts: the first update whose `delayTime` is 0 or less.
const fn ticks_for(ms: u32, tick_ms: u32) -> u32 {
    ms.div_ceil(tick_ms)
}

/// The deadline of `Activate` for a bot mounted at simulation time `now_ms`: the tick that runs it counts one
/// decrement if its image update is still to come (an event inside tick `T`), and a mount before tick 1
/// (the match start, tick 0) waits for tick 1 to begin counting.
#[must_use]
pub fn activate_timeout(content: &ContentPack, weapon: &WeaponDef, now_ms: SimMs) -> Option<SimMs> {
    let tick_ms = content.ruleset.tick_ms;
    let ticks = ticks_for(
        timeout_ms(&weapon.image, ImageStateName::Activate)?,
        tick_ms,
    );
    let first_update = (now_ms / tick_ms).max(1);

    first_update
        .checked_add(ticks.saturating_sub(1))?
        .checked_mul(tick_ms)
}

/// The flags the transitions of one update read (`ShapeBase::updateImageState`, `bin:0x4d51f0`, and the entry check of
/// `setImageState`, `bin:0x4d49f0`).
#[derive(Clone, Copy, Debug)]
pub struct Flags {
    /// The ammunition count is above 0 (`image.ammo`).
    pub has_ammo: bool,
    /// The trigger is held (`image.triggerDown`).
    pub trigger_down: bool,
    /// The slot's moving flag (`image + 0x2c`).
    pub moving: bool,
}

/// The state entered when a flag has the value the state reacts to. The engine checks them in the order loaded, ammo,
/// target, wet, moving, trigger (`bin:0x4d51f0`: `+0x4`, `+0xc`, `+0x14`, `+0x24`, `+0x2c`, `+0x1c` of the state record,
/// each indexed by its flag), then the timeout; the first set transition wins. Stock has no moving step: it is Botzin's
/// (`stateTransitionOnMoving` / `stateTransitionOnIdle`, `bin:0x72a1d0`, `bin:0x72a1b4`). The transitions are the
/// datablock's (`script:base/server/weapons/singlecannon.cs:255-311`): `Activate`, `Ready`, `Power`, `NoAmmo`, `DryFire`
/// and `StartFire` go to `Moving` while the flag is set, `Moving` goes to `Activate` when it is not; `Fire`, `Reload` and
/// `Deactivate` have no moving transition.
#[must_use]
pub const fn flag_transition(state: ImageStateName, flags: Flags) -> Option<ImageStateName> {
    let Flags {
        has_ammo,
        trigger_down,
        moving,
    } = flags;

    match state {
        ImageStateName::Ready | ImageStateName::Reload if !has_ammo => Some(ImageStateName::NoAmmo),
        ImageStateName::NoAmmo if has_ammo => Some(ImageStateName::Reload),
        ImageStateName::Activate
        | ImageStateName::Ready
        | ImageStateName::Power
        | ImageStateName::NoAmmo
        | ImageStateName::DryFire
        | ImageStateName::StartFire
            if moving =>
        {
            Some(ImageStateName::Moving)
        }
        ImageStateName::Moving if !moving => Some(ImageStateName::Activate),
        ImageStateName::Ready if trigger_down => Some(ImageStateName::Power),
        ImageStateName::Power if !trigger_down => Some(ImageStateName::StartFire),
        ImageStateName::Preactivate => Some(ImageStateName::Activate),
        ImageStateName::NoAmmo if trigger_down => Some(ImageStateName::DryFire),
        _ => None,
    }
}

/// `stateTransitionOnTimeout`.
const fn timeout_transition(state: ImageStateName) -> Option<ImageStateName> {
    match state {
        ImageStateName::Activate | ImageStateName::Reload => Some(ImageStateName::Ready),
        ImageStateName::StartFire => Some(ImageStateName::Fire),
        ImageStateName::Fire => Some(ImageStateName::Reload),
        ImageStateName::DryFire => Some(ImageStateName::NoAmmo),
        _ => None,
    }
}

/// What one object tick needs to advance an image.
struct Step<'a> {
    /// The weapon's image datablock.
    image: &'a ImageDef,
    /// The flags the transitions read.
    flags: Flags,
    /// The tick's simulation time.
    now_ms: SimMs,
    /// Milliseconds per tick.
    tick_ms: u32,
}

impl Step<'_> {
    /// `Ready` enters `StartFire` directly when the image has no charge state.
    fn transition(&self, state: ImageStateName) -> Option<ImageStateName> {
        match flag_transition(state, self.flags) {
            Some(ImageStateName::Power) if self.image.power_rate == 0.0 => {
                Some(if self.image.num_projectiles == 0 {
                    ImageStateName::Fire
                } else {
                    ImageStateName::StartFire
                })
            }
            target => target,
        }
    }
}

/// `setImageState`: enters `new_state`, following the immediate ammo and trigger transitions, and records the
/// scripts the entries run.
fn enter(
    image: &mut ImageState,
    new_state: ImageStateName,
    step: &Step<'_>,
    scripts: &mut [Option<Script>; 16],
) {
    let mut next = Some(new_state);
    let mut guard = 0;

    while let Some(state) = next.take() {
        guard += 1;
        if state == ImageStateName::Activate {
            image.at_reload_socket = false;
        } else if state == ImageStateName::Ready && image.state == ImageStateName::Reload {
            image.at_reload_socket = step.image.reload_muzzle_point.is_some()
                || step.image.reload_muzzle_forward.is_some();
        }
        image.state = state;
        if step.image.power_rate == 0.0 {
            // No charge state (datablock +0xf60 == -1): setImageState installs full lastPower.
            // bin:0x4d4a70..0x4d4a7c; MachineGunImage, script:base/server/weapons/machinegun.cs:264
            image.last_power = 1.0;
            image.power = 0.0;
        }
        if guard > 16 {
            break;
        }
        if let Some(target) = step.transition(state) {
            next = Some(target);
            continue;
        }
        image.timeout_at_ms = timeout_ms(step.image, state).map(|ms| {
            step.now_ms
                .saturating_add(ticks_for(ms, step.tick_ms).saturating_mul(step.tick_ms))
        });
        image.charging = state == ImageStateName::Power;
        match state {
            ImageStateName::StartFire => scripts
                .iter_mut()
                .find(|slot| slot.is_none())
                .map_or((), |slot| *slot = Some(Script::StartFire)),
            ImageStateName::Fire => scripts
                .iter_mut()
                .find(|slot| slot.is_none())
                .map_or((), |slot| *slot = Some(Script::Fire)),
            _ => {}
        }
        if image.timeout_at_ms.is_none() {
            // "If there is a zero timeout, and a timeout transition, then go ahead and transition
            // immediately" (`shapeImage.cc:1647`).
            next = timeout_transition(state);
        }
    }
}

/// `updateImageState`: one object tick of the image.
fn update(image: &mut ImageState, step: &Step<'_>, scripts: &mut [Option<Script>; 16]) {
    image.trigger_down = step.flags.trigger_down;
    image.moving = step.flags.moving;
    if image.state == ImageStateName::Power {
        // `power = min(power + statePowerRate x dt, 1)` (`bin:0x4d51f0`, `bin:0x432bc0`), `dt` 0.032 s.
        let gained = step.image.power_rate * ms_to_seconds(step.tick_ms);

        image.power = (image.power + gained).min(1.0);
    }
    let expired = image
        .timeout_at_ms
        .is_none_or(|deadline| step.now_ms >= deadline);

    if !expired {
        return;
    }
    let state = image.state;

    if let Some(target) = step.transition(state) {
        if state == ImageStateName::Power {
            // Entering the fire state (`StartFire`) copies the charge for `getImageLastPower`; entering any state other
            // than the charge state empties the accumulator (`bin:0x4d49f0`, the `+0xf60`/`+0xf64` tests at its top).
            if target == ImageStateName::StartFire {
                image.last_power = image.power;
            }
            image.power = 0.0;
        }
        enter(image, target, step, scripts);
    } else if let Some(target) = timeout_transition(state) {
        enter(image, target, step, scripts);
    }
}

/// One object tick of one image from explicit inputs, with the scripts its new states run discarded: `updateImageState`
/// (`bin:0x4d51f0`) followed by the chain of `setImageState` entries (`bin:0x4d49f0`). `now_ms` is the tick's time and
/// `image.timeout_at_ms` the deadline of the current state, as in [`update_images`]. The replay of a recorded walk
/// (`tests/image_moving_golden.rs`) drives it tick by tick.
pub fn advance_image(
    image: &mut ImageState,
    def: &ImageDef,
    flags: Flags,
    now_ms: SimMs,
    tick_ms: u32,
) {
    let step = Step {
        image: def,
        flags,
        now_ms,
        tick_ms,
    };

    update(image, &step, &mut [None; 16]);
}

/// Advances the image of every living bot by one object tick, applying the trigger of the active client and
/// running the scripts the new states enter (`onStartFire`, `onFire`). Returns the shots that left.
///
/// A client's trigger counts only while it is that client's turn and its bots are unlocked: the other clients
/// control a camera, and `lockPlayers` sets `disableMove`. `HYPOTHESIS` (T-049): `disableMove` also blocks
/// the trigger, as the vehicle's `mDisableMove` blocks its move (`vendor/tge14/…/vehicles/vehicle.cc:1455`).
///
/// # Errors
///
/// [`SimError`] when a bot's weapon is not in the content.
pub fn update_images(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    inputs: &TickInputs,
    now: SimMs,
    shots: &mut Vec<crate::projectile::Shot>,
) -> Result<(), SimError> {
    let content = ctx.content;
    let tick_ms = content.ruleset.tick_ms;
    let active_client = if state.turn.phase == TurnPhase::Active {
        turn_client_id(state)
    } else {
        None
    };
    shots.clear();

    for index in 0..state.bots.len() {
        let Some(id) = state.bots.get(index).map(|bot| bot.id) else {
            continue;
        };
        let Some(current) = bot(state, id) else {
            continue;
        };

        if current.life != Life::Alive {
            continue;
        }
        let controlling = active_client == Some(current.client_id)
            && crate::players::controlled_bot(state, current.client_id) == Some(id)
            && !current.move_locked;
        let input = inputs
            .inputs
            .iter()
            .find(|input| input.client_id == current.client_id);
        let first_person = controlling && input.is_some_and(|input| input.first_person);
        let Some(current) = bot_mut(state, id) else {
            continue;
        };
        current.first_person = first_person;
        let Some(weapon_id) = current.mounted_weapon.as_deref() else {
            continue;
        };
        let (weapon_id, weapon) = content
            .weapons
            .get_key_value(weapon_id)
            .ok_or_else(|| SimError::UnknownWeapon(weapon_id.to_owned()))?;
        let client_id = current.client_id;
        let trigger = controlling && input.is_some_and(|input| input.fire);
        let has_ammo = current.inventory.iter().any(|entry| {
            entry.item.strip_suffix("Ammo") == Some(weapon_id.as_str()) && entry.count > 0
        });
        let step = Step {
            image: &weapon.image,
            flags: Flags {
                has_ammo,
                trigger_down: trigger,
                moving: current.image.moving,
            },
            now_ms: now,
            tick_ms,
        };
        let mut image = current.image;
        let mut scripts = [None; 16];

        update(&mut image, &step, &mut scripts);
        if let Some(target) = bot_mut(state, id) {
            target.image = image;
        }
        for script in scripts.into_iter().flatten() {
            match script {
                Script::StartFire => {
                    if is_client_turn(state, client_id)
                        && let Some(shooter) = bot(state, id)
                    {
                        // A released Move trigger reaches `setImageTrigger` in `updateMove`, after the
                        // current `updateAnimation` (`bin:0x4b054a`, `bin:0x4ac670`). `step_players`
                        // advances the stored state later in our tick, so sample that pending advance.
                        let mut action = shooter.action;
                        let mut playback = shooter.action_playback;
                        let rig = content.player_rig(&shooter.def_id);
                        crate::action::advance_for_bot(
                            &shooter.def_id,
                            rig,
                            &mut action,
                            &mut playback,
                        );
                        let sample = crate::muzzle_aim::sample(
                            content,
                            state,
                            ctx.world,
                            shooter,
                            &weapon.image,
                            &playback,
                        );
                        if let Some(shooter) = bot_mut(state, id) {
                            shooter.image.muzzle_sample = Some(sample);
                        }
                    }
                    if !weapon.disable_end_turn {
                        on_start_fire(state, ctx, now, client_id)?;
                    }
                }
                Script::Fire => {
                    if let Some(shot) = on_fire(state, ctx, now, id)? {
                        shots.push(shot);
                    }
                }
            }
        }
    }
    Ok(())
}
