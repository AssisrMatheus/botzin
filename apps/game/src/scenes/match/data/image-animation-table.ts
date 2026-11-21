// Which animation sequence a weapon image state and a mounted weapon play (T-065). The mapping is data read from the
// original's scripts, not a rule: the simulation decides the image state (INV-STRUCTURE-005), this module only names
// the clip each state selects and how fast it plays.
//
// Two separate sets of threads exist in the original:
//   * The IMAGE thread plays on the weapon's own shape (`weapon.dts`). `stateSequence[n]` of the image datablock names
//     the sequence of state n; entering a state restarts it, scaled to the state's timeout; a state with no
//     `stateSequence` leaves the thread as it was (`shapeImage.cc:1591-1615`, stock TGE 1.4).
//   * The BODY threads play on the bot's shape and do not change per state: `Player::setItemAnim` sets the root thread
//     `shot<itemType>root` and the arm thread `shot<itemType>look` when a weapon is equipped
//     (`script:base/server/player.cs:1506-1513`, called by `equipItem` at `:1445`), and `root`/`look` when none is
//     (`setNormalAnim`, `player.cs:1517-1521`). The arm thread does not run: its time scale is 0 and its position is
//     the look pitch, `(pitch - min) / (max - min)` (`player.cc:1772-1777`, `setTimeScale(armThread, 0)` at `:930`).
import type { ImageStateName } from '@botzin/snapshot/types';

/** The sequence each snapshot image state plays on the weapon shape; a missing state keeps the running clip. */
export type ImageSequences = Partial<Record<ImageStateName, string>>;

/** The `itemType` of a weapon image; it picks the body's `shot<itemType>root` and `shot<itemType>look`. */
export type ItemType = 'backpack' | 'launcher' | 'pistol' | 'rifle';

/** The player shape mount point index (`mountPoint` of `ShapeBaseImageData`: `0` -> `Mount0`, `1` -> `Mount1`). */
export type MountPoint = 0 | 1;

/** What one weapon's image datablock says about animation, mounting and its projectile shape. */
export type WeaponImage = {
  readonly itemType: ItemType;
  /** Which player mount node the image attaches to (`mountPoint` in `ShapeBaseImageData`). */
  readonly mountPoint: MountPoint;
  /** The projectile shape path under `data/shapes/` without `.dts` (`projectileShapeName`), when the weapon fires one. */
  readonly projectileShape?: string;
  readonly sequences: ImageSequences;
  /** The weapon's shape folder under `data/shapes/` (`shapeFile` of the image datablock). */
  readonly shape: string;
};

/**
 * 24 of the 29 image datablocks: `stateSequence` of Activate, Fire, Reload, NoAmmo and Moving (`Deactivate`, the same in
 * all 29 datablocks: `stateSequence["7"]`). Example `script:base/server/weapons/singlecannon.cs:258-295`. The simulation
 * does not enter Deactivate (the item is never unmounted in the MVP).
 */
const STANDARD = {
  activate: 'Activate',
  fire: 'Fire',
  moving: 'Deactivate',
  noAmmo: 'NoAmmo',
  reload: 'Reload'
} as const satisfies ImageSequences;

/** `dualcannong2.cs`, `lightdualcannong2.cs`: the Fire state's sequence is `Firing`. */
const FIRING = { ...STANDARD, fire: 'Firing' } as const;

/** `vulcangun.cs:222,235`, `lightvulcangun.cs`: StartFire and Fire both play `Firing`. */
const VULCAN = { ...FIRING, startFire: 'Firing' } as const;

/** `decoyproducer.cs`: only Activate, Deactivate, Moving and NoAmmo have a sequence. */
const ACTIVATE_ONLY = {
  activate: 'Activate',
  moving: 'Deactivate',
  noAmmo: 'NoAmmo'
} as const satisfies ImageSequences;

/**
 * Every weapon image of the original (29), by the item's name, which is the key the content and the snapshot use.
 * Source: `script:base/server/weapons/<name>.cs`, the `ShapeBaseImageData` (`itemType`, `mountPoint`, `shapeFile`,
 * `stateSequence`) and `ProjectileData` (`projectileShapeName`) of each item.
 */
export const WEAPON_IMAGES = {
  AssaultPistol: {
    itemType: 'pistol',
    mountPoint: 0,
    projectileShape: 'weapons/vulcan/projectile',
    sequences: STANDARD,
    shape: 'weapons/pistol'
  },
  AssaultRifle: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/assaultrifle/projectile',
    sequences: STANDARD,
    shape: 'weapons/assaultrifle'
  },
  CyclonePistol: {
    itemType: 'pistol',
    mountPoint: 0,
    projectileShape: 'weapons/assaultrifle/projectile',
    sequences: STANDARD,
    shape: 'weapons/cyclonepistol'
  },
  DecoyProducer: {
    itemType: 'pistol',
    mountPoint: 0,
    sequences: ACTIVATE_ONLY,
    shape: 'weapons/decoyproducer'
  },
  DualCannon: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/singlecannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/dualcannon'
  },
  DualCannonG2: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/dualcannon_g2/projectile',
    sequences: FIRING,
    shape: 'weapons/dualcannon_g2'
  },
  FlakCannon: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/singlecannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/flakcannon'
  },
  GluePistol: {
    itemType: 'pistol',
    mountPoint: 0,
    projectileShape: 'weapons/assaultrifle/projectile',
    sequences: STANDARD,
    shape: 'weapons/gluepistol'
  },
  GrenadeLauncher: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/grenadelauncher/projectile',
    sequences: STANDARD,
    shape: 'weapons/grenadelauncher'
  },
  GuidedMissile: {
    itemType: 'launcher',
    mountPoint: 0,
    projectileShape: 'weapons/guidedmissile/projectile',
    sequences: STANDARD,
    shape: 'weapons/guidedmissile'
  },
  GuidedTeleport: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/teleport_g2/projectile',
    sequences: STANDARD,
    shape: 'weapons/teleport_g2'
  },
  LightDualCannon: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/lightdualcannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/lightdualcannon'
  },
  LightDualCannonG2: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/dualcannon_g2/projectile',
    sequences: FIRING,
    shape: 'weapons/lightdualcannon_g2'
  },
  LightFlakCannon: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/singlecannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/lightflakcannon'
  },
  LightRocketLauncher: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/lightrocketlauncher/projectile',
    sequences: STANDARD,
    shape: 'weapons/lightrocketlauncher'
  },
  LightRollingGrenade: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/grenadelauncher/projectile',
    sequences: STANDARD,
    shape: 'weapons/lightrollinggrenade'
  },
  LightSniperRifle: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/assaultrifle/projectile',
    sequences: STANDARD,
    shape: 'weapons/lightsniperrifle'
  },
  LightSubFlakCannon: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/flakcannon_g2/projectile',
    sequences: STANDARD,
    shape: 'weapons/lightflakcannon_g2'
  },
  LightVulcanGun: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/vulcan/projectile',
    sequences: VULCAN,
    shape: 'weapons/lightvulcan'
  },
  MachineGun: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/machinegun/projectile',
    sequences: STANDARD,
    shape: 'weapons/machinegun'
  },
  NovaGun: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/grenadelauncher/projectile',
    sequences: STANDARD,
    shape: 'weapons/novagun'
  },
  RocketLauncher: {
    itemType: 'backpack',
    mountPoint: 1,
    projectileShape: 'weapons/rocketlauncher/projectile',
    sequences: STANDARD,
    shape: 'weapons/rocketlauncher'
  },
  RollingGrenade: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/grenadelauncher/projectile',
    sequences: STANDARD,
    shape: 'weapons/rollinggrenade'
  },
  SingleCannon: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/singlecannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/singlecannon'
  },
  SniperRifle: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/assaultrifle/projectile',
    sequences: STANDARD,
    shape: 'weapons/sniperrifle'
  },
  SubFlakCannon: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/flakcannon_g2/projectile',
    sequences: STANDARD,
    shape: 'weapons/flakcannon_g2'
  },
  TeleportGun: {
    itemType: 'pistol',
    mountPoint: 0,
    projectileShape: 'weapons/singlecannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/teleport'
  },
  VulcanGun: {
    itemType: 'rifle',
    mountPoint: 0,
    projectileShape: 'weapons/vulcan/projectile',
    sequences: VULCAN,
    shape: 'weapons/vulcan'
  },
  WallPistol: {
    itemType: 'pistol',
    mountPoint: 0,
    projectileShape: 'weapons/singlecannon/projectile',
    sequences: STANDARD,
    shape: 'weapons/wall'
  }
} as const satisfies Record<string, WeaponImage>;

/**
 * Secondary projectile datablocks whose shape differs from their parent weapon's primary projectile
 * (`script:base/server/weapons/subflakcannon.cs:111`, `script:base/server/weapons/lightsubflakcannon.cs:111`).
 */
const SUB_PROJECTILE_SHAPES: Readonly<Record<string, string>> = {
  LightSubFlakCannonSubProjectile: 'weapons/flakcannon_g2/subprojectile',
  SubFlakCannonSubProjectile: 'weapons/flakcannon_g2/subprojectile'
};

/** The player mount node name (`Mount0` or `Mount1`) for a weapon key (`ShapeBaseImageData.mountPoint`). */
export const mountNodeOf = (weapon: null | string): 'Mount0' | 'Mount1' =>
  weaponImageOf(weapon)?.mountPoint === 1 ? 'Mount1' : 'Mount0';

/**
 * The projectile shape path under `data/shapes/` (without `.dts`) for a projectile entity's `defId` (either a weapon
 * key or a sub-projectile datablock name), or `undefined` when the datablock names no projectile shape.
 */
export const projectileShapeOf = (defId: null | string): string | undefined => {
  if (defId === null) {
    return undefined;
  }

  const image = weaponImageOf(defId);

  if (image !== undefined) {
    return image.projectileShape;
  }

  return Object.hasOwn(SUB_PROJECTILE_SHAPES, defId)
    ? SUB_PROJECTILE_SHAPES[defId]
    : undefined;
};

/**
 * Whether the mounted weapon is drawn in an image state. The original draws no weapon in `Moving`: the image slot of a
 * running bot reads `Moving` (`work/t-028` pose 3, `docs/research/bot-weapon-rendering.md`) and the same frame shows the bot
 * without it. Every other state draws it (`ShapeBase::renderMountedImage` has no state test in stock, `shapeBase.cc:2404`,
 * and the binary's copy at `bin:0x4c73f3..0x4c7413` tests only the datablock, the shape instance and the detail level).
 * `HYPOTHESIS`: the mechanism that hides it in `Moving` is not read; the rule is the observation.
 */
export const weaponVisible = (state: ImageStateName | null) =>
  state !== 'moving';

/** The `root` and `look` sequence names `Player::setNormalAnim` sets when nothing is equipped (`player.cs:1517-1521`). */
const NORMAL = { arm: 'look', root: 'root' } as const;

/** Stock arm range: `mArmRange(-80 deg, +80 deg)` (`player.cc:107`); `minLookAngle -1.4` in `player.cs:594` agrees. */
const ARM_RANGE = { max: (80 * Math.PI) / 180, min: -(80 * Math.PI) / 180 };

/** The image thread of one bot: the state it last entered and the sequence it is playing. */
export type ImageThread = {
  /** The sequence playing (or held at its last frame), `undefined` before any state had one. */
  readonly sequence: string | undefined;
  /**
   * The state whose `stateSequence` started that sequence: its timeout scales the clip (`shapeImage.cc:1595`), however
   * many states have been entered since (T-028: a weapon shape that loaded after `activate` had ended scaled `Activate`
   * by the `ready` state's missing timeout).
   */
  readonly sequenceState: ImageStateName | null;
  readonly state: ImageStateName | null;
  readonly weapon: null | string;
};

/** The weapon image of a content key, or `undefined` for a key this table does not know (an external value). */
export const weaponImageOf = (
  weapon: null | string
): undefined | WeaponImage =>
  weapon !== null && Object.hasOwn(WEAPON_IMAGES, weapon)
    ? WEAPON_IMAGES[weapon as keyof typeof WEAPON_IMAGES]
    : undefined;

/** The body sequence names of each weapon met, made once: a bot asks for them every frame (T-329). */
const BODY_SEQUENCES = new Map<
  string,
  { readonly arm: string; readonly root: string }
>();

/** The body's root and arm sequence names for a mounted weapon (`setItemAnim`) or none (`setNormalAnim`). */
export const bodySequences = (weapon: null | string) => {
  const image = weaponImageOf(weapon);

  if (image === undefined || weapon === null) {
    return NORMAL;
  }

  let names = BODY_SEQUENCES.get(weapon);

  if (names === undefined) {
    names = {
      arm: `shot${image.itemType}look`,
      root: `shot${image.itemType}root`
    };
    BODY_SEQUENCES.set(weapon, names);
  }

  return names;
};

/** The sequence a weapon plays on entering `state`, or `undefined` when the state has none (the clip is kept). */
export const imageSequence = (
  weapon: null | string,
  state: ImageStateName
): string | undefined => weaponImageOf(weapon)?.sequences[state];

/** Playback speed of a state's sequence: `duration / timeout`, or 1 without a timeout (`shapeImage.cc:1595`). */
export const imageTimeScale = (durationS: number, timeoutMs: number) =>
  timeoutMs > 0 ? durationS / (timeoutMs / 1000) : 1;

/** The content key of each state's timeout; one table, so a state entry makes no object (T-329). */
const TIMEOUT_KEYS: Partial<Record<ImageStateName, string>> = {
  activate: 'activateMs',
  dryFire: 'dryFireMs',
  fire: 'fireMs',
  reload: 'reloadMs',
  startFire: 'startFireMs'
};

/** The state's timeout in the content (`ImageDef`), 0 for the states that wait for the trigger or the ammo. */
export const imageTimeoutMs = (
  content: unknown,
  weapon: null | string,
  state: ImageStateName
) => {
  const weapons =
    typeof content === 'object' && content !== null && 'weapons' in content
      ? content.weapons
      : undefined;
  const entry =
    typeof weapons === 'object' &&
    weapons !== null &&
    weapon !== null &&
    Object.hasOwn(weapons, weapon)
      ? (weapons as Record<string, unknown>)[weapon]
      : undefined;
  const image =
    typeof entry === 'object' && entry !== null && 'image' in entry
      ? (entry.image as Record<string, unknown>)
      : undefined;
  const key = TIMEOUT_KEYS[state];
  const value = key === undefined ? undefined : image?.[key];

  return typeof value === 'number' ? value : 0;
};

/**
 * Where a paused look thread sits for a look pitch, 0 to 1 (`Player::updateLookAnimation`, `player.cc:1772`). The clamp is
 * written without `Math.min`/`Math.max` (they box their arguments in a lower tier); `+ 0` turns a clamped -0 into +0 as
 * `Math.max(0, -0)` does, and NaN stays NaN (T-329).
 */
export const armPosition = (pitch: number) => {
  const position = (pitch - ARM_RANGE.min) / (ARM_RANGE.max - ARM_RANGE.min);

  return (position < 0 ? 0 : position > 1 ? 1 : position) + 0;
};

/** The thread the arm and the `look` sequences rest at while the other one follows the pitch (`bin:0x71c89c`, 0.5f). */
const LOOK_REST = 0.5;

/**
 * Where Botzin's `updateLookAnimation` (`bin:0x4a4180`) puts its two paused look threads. The binary's player has two:
 * the arm thread (`Player+0x8c0`, `shot<itemType>look`) and a `look` thread (`Player+0x8c4`, `look`, created beside
 * it in `onNewDataBlock`, `bin:0x4a3af0`, from the datablock's `lookAction`). Both are blend sequences. When the action
 * thread plays the root action (`Player+0x8a8 == 0`) the arm thread follows the pitch and the `look` thread rests at
 * 0.5; for any other action (run, fall, a gesture) they swap. Stock keeps one arm thread and always scrubs it
 * (`player.cc:1772`), so the swap is Botzin's. The static read of `0x71c89c` is `0x3f000000`.
 */
export const lookPositions = (pitch: number, rootAction: boolean) => {
  const follow = armPosition(pitch);

  return rootAction
    ? { arm: follow, look: LOOK_REST }
    : { arm: LOOK_REST, look: follow };
};

/** A thread position the look rule sets. */
type Positioned = { readonly cell: Float64Array };

/**
 * {@link lookPositions} written onto the two threads, for a bot that poses every frame: the same rule, no object made
 * (T-329).
 */
export const placeLookThreads = (
  pitch: number,
  rootAction: boolean,
  arm: Positioned,
  look: Positioned
) => {
  pitchCell[0] = pitch;
  placeLookThreadsFrom(pitchCell, rootAction, arm, look);
};

/** The pitch cell of {@link placeLookThreads}. */
const pitchCell = new Float64Array(1);

/**
 * {@link placeLookThreads} with the pitch in `pitch[0]`: a pitch read from a pooled pose record is an unboxed double, and
 * passing it to a call that is not inlined boxes it; a typed cell does not (T-329). The same rule.
 */
export const placeLookThreadsFrom = (
  pitch: Float64Array,
  rootAction: boolean,
  arm: Positioned,
  look: Positioned
) => {
  const follow = armPosition(pitch[0] ?? 0);

  // One store per branch: `rootAction ? follow : LOOK_REST` merges the computed double with a constant, which the optimised
  // code boxes before the store (T-329).
  if (rootAction) {
    arm.cell[0] = follow;
    look.cell[0] = LOOK_REST;
  } else {
    arm.cell[0] = LOOK_REST;
    look.cell[0] = follow;
  }
};

/**
 * Advances the image thread to the snapshot's state. Only entering a different state (or a different weapon) changes
 * it, and `entered` says to restart the clip; a state with no sequence keeps the previous one, as the original does.
 */
export const stepImageThread = (
  previous: ImageThread | undefined,
  weapon: null | string,
  state: ImageStateName | null
): { entered: boolean; thread: ImageThread } => {
  if (previous?.weapon === weapon && previous.state === state) {
    return { entered: false, thread: previous };
  }

  const thread = newImageThread();

  return {
    entered: stepImageThreadInto(previous, weapon, state, thread),
    thread
  };
};

/** An {@link ImageThread} that {@link stepImageThreadInto} rewrites. */
export type MutableImageThread = {
  -readonly [K in keyof ImageThread]: ImageThread[K];
};

/** A blank thread record, for {@link stepImageThreadInto}. */
export const newImageThread = (): MutableImageThread => ({
  sequence: undefined,
  sequenceState: null,
  state: null,
  weapon: null
});

/**
 * {@link stepImageThread}'s entry into a different state or weapon, written into `target` (never `previous`): the animator
 * keeps two records and alternates them, so entering a state makes no object (T-329). Returns `entered`.
 */
export const stepImageThreadInto = (
  previous: ImageThread | undefined,
  weapon: null | string,
  state: ImageStateName | null,
  target: MutableImageThread
) => {
  const sequence = state === null ? undefined : imageSequence(weapon, state);
  const kept = previous?.weapon === weapon ? previous : undefined;

  target.sequence = sequence ?? kept?.sequence;
  target.sequenceState =
    sequence === undefined ? (kept?.sequenceState ?? null) : state;
  target.state = state;
  target.weapon = weapon;

  return sequence !== undefined;
};
