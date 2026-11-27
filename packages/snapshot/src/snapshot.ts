// The shell's snapshot reader (T-050, ADR 0011 Decision 3, schema v5). It decodes the byte layout the Rust
// writer produces (`packages/snapshot/src/layout.rs` pins the offsets) into plain objects. The shell only reads;
// it never writes a snapshot back (INV-STRUCTURE-005, INV-PLATFORM-003).

import { decode } from '@botzin/codec/msgpack';

import type {
  EntityKind,
  EntityView,
  GameEvent,
  HudView,
  ImageStateName,
  Life,
  Pose,
  RenderSnapshot,
  TurnPhase,
  Vec3
} from './types.ts';

/** `BZSN` as a little-endian `u32`. */
const MAGIC = 0x4e_53_5a_42;
/** The layout version this reader understands. */
const VERSION = 6;
const HEADER_LENGTH = 48;
const ENTITY_STRIDE = 88;
/** "No value" in the `u16` body sequence. */
const NO_SEQUENCE = 0xff_ff;
/** "No value" in the `u8` mounted-weapon and image-state bytes. */
const NONE = 0xff;
const FLAG_CORRECTED = 1;
/** Decodes the UTF-8 names of the name pool. */
const NAMES = new TextDecoder('utf-8');

const KINDS = [
  'bot',
  'projectile',
  'item',
  'staticShape'
] as const satisfies readonly EntityKind[];
const LIVES = [
  'alive',
  'dead',
  'destroyed',
  'parked'
] as const satisfies readonly Life[];
const IMAGE_STATES = [
  'preactivate',
  'activate',
  'ready',
  'power',
  'startFire',
  'fire',
  'reload',
  'noAmmo',
  'dryFire',
  'moving'
] as const satisfies readonly ImageStateName[];
const TURN_PHASES = [
  'pending',
  'starting',
  'active',
  'releasing',
  'flying',
  'ending',
  'over'
] as const satisfies readonly TurnPhase[];

/** The sorted content keys an entity's content index points into (`Object.keys` of the content's maps, sorted). */
export type ContentKeys = {
  readonly bots: readonly string[];
  /** Keys of `fieldItems.defs` (schema content with field items, T-145). */
  readonly items: readonly string[];
  readonly weapons: readonly string[];
};

/** Indicates that bytes are not a snapshot this reader can decode. */
export class SnapshotError extends Error {
  readonly code = 'snapshot' as const;
  readonly name = 'SnapshotError';

  /** Creates the failure with what was wrong. */
  constructor(readonly reason: string) {
    super(`snapshot rejected: ${reason}`);
  }
}

/** Plain-object check that excludes arrays and null. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type Check = (value: unknown) => boolean;

/** Accepts numbers. */
const isNumber: Check = (value) => typeof value === 'number';
/** Accepts strings. */
const isString: Check = (value) => typeof value === 'string';
/** Accepts booleans. */
const isBoolean: Check = (value) => typeof value === 'boolean';
/** Accepts three-number arrays. */
const isVec3: Check = (value) =>
  Array.isArray(value) && value.length === 3 && value.every(isNumber);

/** Accepts null or whatever `check` accepts. */
const orNull =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);

/** Accepts arrays whose every element `check` accepts. */
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);

/** Accepts one of a closed set of strings. */
const oneOf =
  (values: readonly string[]): Check =>
  (value) =>
    typeof value === 'string' && values.includes(value);

/** Accepts objects where each listed field passes its check. */
const shaped =
  (shape: Readonly<Record<string, Check>>): Check =>
  (value) =>
    isRecord(value) &&
    Object.entries(shape).every(([key, check]) => check(value[key]));

const EVENT_SHAPES = {
  boobyTrapExploded: { itemId: isNumber, position: isVec3 },
  clockWarning: {},
  combatFeedback: {
    amount: isNumber,
    botId: isNumber,
    feedback: oneOf([
      'damage',
      'heal',
      'boobyTrap',
      'doubleDamage',
      'healthPack'
    ]),
    position: isVec3
  },
  damaged: {
    amount: isNumber,
    botId: isNumber,
    damageKind: isString,
    damageType: isString
  },
  destroyed: { botId: isNumber, position: isVec3 },
  explosion: { normal: isVec3, position: isVec3, weaponId: isString },
  gameOver: { winnerTeam: isNumber },
  gestureStarted: { botId: isNumber, number: isNumber },
  killed: {
    botId: isNumber,
    killerClient: orNull(isNumber),
    victimClient: orNull(isNumber)
  },
  shotFired: { botId: isNumber, weaponId: isString },
  spawned: { botId: isNumber, position: isVec3 },
  teleportEffect: { position: isVec3 },
  turnStarted: { clientId: isNumber, turnNum: isNumber, turnTimeMs: isNumber },
  weaponEquipped: { botId: isNumber, weaponId: isString },
  windChanged: { speed: isNumber }
} as const satisfies Record<GameEvent['kind'], Readonly<Record<string, Check>>>;

/** Accepts one game event: a known `kind` and that kind's fields. */
const isGameEvent: Check = (value) =>
  isRecord(value) &&
  typeof value.kind === 'string' &&
  Object.hasOwn(EVENT_SHAPES, value.kind) &&
  shaped(EVENT_SHAPES[value.kind as keyof typeof EVENT_SHAPES])(value);

const isHud = shaped({
  ammo: orNull(isNumber),
  clients: listOf(
    shaped({
      connected: isBoolean,
      id: isNumber,
      isAdmin: isBoolean,
      kills: isNumber,
      name: isString,
      numPlayers: isNumber,
      order: isNumber,
      score: isNumber,
      team: isNumber
    })
  ),
  clockRemainingMs: orNull(isNumber),
  maxTrajectory: isNumber,
  phase: oneOf(TURN_PHASES),
  power: isNumber,
  roundLimit: isNumber,
  roundNum: isNumber,
  scoreLimit: isNumber,
  teamScores: listOf(isNumber),
  tray: listOf(shaped({ ammo: isNumber, item: isString, mounted: isBoolean })),
  turnClient: orNull(isNumber),
  turnNum: isNumber,
  windDirection: isVec3,
  windSpeed: isNumber,
  winnerTeam: orNull(isNumber)
});

const isEvents = listOf(
  shaped({
    confirmed: isBoolean,
    event: isGameEvent,
    id: isNumber,
    tick: isNumber
  })
);

/** Decodes the MessagePack tail into the three snapshot parts it carries. */
const readTail = (bytes: Uint8Array) => {
  const decoded = decode(bytes);

  if (!('ok' in decoded)) {
    return new SnapshotError(`tail does not decode: ${decoded.message}`);
  }

  const { value } = decoded;

  if (
    !isRecord(value) ||
    !isHud(value.hud) ||
    !isEvents(value.events) ||
    !listOf(isNumber)(value.cancelledEvents)
  ) {
    return new SnapshotError('tail has the wrong shape');
  }

  // The checks above are the proof the casts rely on: they mirror `HudView`, `EventView` and `number[]`.
  return {
    cancelledEvents: value.cancelledEvents as readonly number[],
    events: value.events as RenderSnapshot['events'],
    hud: value.hud as HudView
  };
};

/** Looks up a table entry by byte code. */
const codeOf = <T>(table: readonly T[], code: number) =>
  code < table.length ? table[code] : undefined;

/** Decodes one snapshot; `previous` supplies the tail when the bytes carry none. */
export const readSnapshot = (
  bytes: Uint8Array,
  keys: ContentKeys,
  previous?: RenderSnapshot
): RenderSnapshot | SnapshotError => {
  if (bytes.length < HEADER_LENGTH) {
    return new SnapshotError('shorter than the header');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (view.getUint32(0, true) !== MAGIC) {
    return new SnapshotError('bad magic');
  }

  const version = view.getUint16(4, true);

  if (version !== VERSION) {
    return new SnapshotError(`unsupported version ${String(version)}`);
  }

  const count = view.getUint16(6, true);
  const table = view.getUint32(24, true);
  const stride = view.getUint32(28, true);
  const tailOffset = view.getUint32(32, true);
  const tailLength = view.getUint32(36, true);
  const poolOffset = view.getUint32(44, true);

  if (
    table < HEADER_LENGTH ||
    stride < ENTITY_STRIDE ||
    table + count * stride > bytes.length ||
    tailOffset + tailLength > bytes.length ||
    poolOffset > tailOffset
  ) {
    return new SnapshotError('entity table or tail outside the bytes');
  }

  /** Reads five f32 starting at `at`. */
  const pose = (at: number): Pose => ({
    pitch: view.getFloat32(at + 16, true),
    position: [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true)
    ] satisfies Vec3,
    yaw: view.getFloat32(at + 12, true)
  });
  const entities: EntityView[] = [];

  for (let n = 0; n < count; n += 1) {
    const at = table + n * stride;
    const kind = codeOf(KINDS, view.getUint8(at + 4));
    const life = codeOf(LIVES, view.getUint8(at + 5));
    const content = view.getUint16(at + 8, true);
    const defId = (
      kind === 'bot' ? keys.bots : kind === 'item' ? keys.items : keys.weapons
    )[content];
    const weaponCode = view.getUint8(at + 10);
    const mountedWeapon =
      weaponCode === NONE ? null : (keys.weapons[weaponCode] ?? undefined);
    const stateCode = view.getUint8(at + 11);
    const imageState =
      stateCode === NONE ? null : codeOf(IMAGE_STATES, stateCode);
    const team = view.getUint8(at + 7);
    const nameStart = poolOffset + view.getUint32(at + 64, true);
    const nameEnd = nameStart + view.getUint32(at + 68, true);

    if (nameEnd > tailOffset) {
      return new SnapshotError(
        `entity ${String(n)} has a name outside the pool`
      );
    }

    if (
      kind === undefined ||
      life === undefined ||
      defId === undefined ||
      mountedWeapon === undefined ||
      imageState === undefined
    ) {
      return new SnapshotError(`entity ${String(n)} has a code out of range`);
    }

    const bodySequence = view.getUint16(at + 72, true);

    entities.push({
      bodyBlend: view.getFloat32(at + 84, true),
      bodyPosition: view.getFloat32(at + 76, true),
      bodySequence: bodySequence === NO_SEQUENCE ? null : bodySequence,
      bodyTimeScale: view.getFloat32(at + 80, true),
      corrected: (view.getUint8(at + 6) & FLAG_CORRECTED) !== 0,
      curr: pose(at + 36),
      defId,
      droneMask: view.getUint8(at + 74),
      health: view.getFloat32(at + 56, true),
      id: view.getUint32(at, true),
      imageState,
      kind,
      life,
      maxHealth: view.getFloat32(at + 60, true),
      mountedWeapon,
      name: NAMES.decode(bytes.subarray(nameStart, nameEnd)),
      opacity: view.getFloat32(at + 12, true),
      prev: pose(at + 16),
      team: team === 0 ? null : team
    });
  }

  const tail =
    tailLength === 0
      ? (previous ?? new SnapshotError('tail unchanged but no previous'))
      : readTail(bytes.subarray(tailOffset, tailOffset + tailLength));

  if (tail instanceof SnapshotError) {
    return tail;
  }

  const follow = view.getInt32(40, true);

  return {
    alpha: view.getFloat32(16, true),
    camera: { follow: follow < 0 ? null : follow },
    cancelledEvents: tail.cancelledEvents,
    confirmedTick: view.getUint32(20, true),
    entities,
    events: tail.events,
    hud: tail.hud,
    schemaVersion: version,
    simMs: view.getUint32(12, true),
    tick: view.getUint32(8, true)
  };
};

/** Creates a reader that remembers the last snapshot, so a skipped tail takes the previous one's. */
export const createSnapshotReader = (keys: ContentKeys) => {
  let previous: RenderSnapshot | undefined;

  /** Decodes the next snapshot and, when it decodes, makes it the one a later skipped tail repeats. */
  const read = (bytes: Uint8Array) => {
    const snapshot = readSnapshot(bytes, keys, previous);

    if (!(snapshot instanceof SnapshotError)) {
      previous = snapshot;
    }

    return snapshot;
  };

  return { read };
};

/** Sorted content keys from a content document: the order the writer's content index uses (ASCII keys). */
export const contentKeys = (content: {
  readonly bots: object;
  readonly fieldItems: { readonly defs: object };
  readonly weapons: object;
}): ContentKeys => ({
  bots: Object.keys(content.bots).toSorted(),
  items: Object.keys(content.fieldItems.defs).toSorted(),
  weapons: [
    ...new Set(
      Object.entries(content.weapons).flatMap(
        ([key, weapon]: [
          string,
          null | { subProjectile?: { name: string } }
        ]) => (weapon?.subProjectile ? [key, weapon.subProjectile.name] : [key])
      )
    )
  ].toSorted()
});
