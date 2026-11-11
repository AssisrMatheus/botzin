// The frame reader (T-165, ADR 0024): reads `botzin_sim_frame`'s bytes (`packages/sim/src/frame.rs` pins the layout) in
// place in the module's memory and hands out a `RenderSnapshot`, allocating nothing while the match does not change.
// It replaces the per-tick copy of the snapshot bytes and the MessagePack tail decode of `@botzin/snapshot`'s reader.
//
// What it hands out stays valid the way the old reader's fresh objects were, by two rules:
//   - every value a consumer may keep (an entity, a pose, a position, the clients and their rows, the team scores, the
//     wind direction, the events) is immutable: a new object is made only when its values change, and the previous one
//     is reused while they do not (an idle match makes none);
//   - the two containers read every frame (the snapshot and its HUD) are two buffers each, used in turn, so the one a
//     caller holds is rewritten only after the next one has been handed out (the snapshot) or the next tick's (the HUD).
// The shell only reads; it never writes back (INV-STRUCTURE-005, INV-PLATFORM-003).
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type {
  ClientScoreView,
  EntityKind,
  EntityView,
  EventView,
  GameEvent,
  HudView,
  ImageStateName,
  Life,
  Pose,
  RenderSnapshot,
  TrayView,
  TurnPhase,
  Vec3
} from '@botzin/snapshot/types';

import { SnapshotError } from '@botzin/snapshot/snapshot';

/** `BZFR` as a little-endian `u32` (`frame::MAGIC`). */
const FRAME_MAGIC = 0x52_46_5a_42;
/** The frame layout version this reader understands (`frame::VERSION`). */
const FRAME_VERSION = 2;
const FRAME_HEADER = 32;
const FLAG_TAIL = 1;
const HUD_LEN = 64;
const CLIENT_STRIDE = 24;
const TRAY_STRIDE = 12;
const EVENT_STRIDE = 56;
const NONE_U8 = 0xff;

/** The `damaged` record's byte 11 (`packages/sim/src/frame.rs` `damage_kind_code`; T-180). */
const DAMAGE_KINDS = ['direct', 'radius', 'impact', 'environment'] as const;
const NONE_U32 = 0xff_ff_ff_ff;
/** `BZSN` as a little-endian `u32`: the v6 snapshot inside the frame (`packages/snapshot/src/layout.rs`). */
const SNAPSHOT_MAGIC = 0x4e_53_5a_42;
const SNAPSHOT_VERSION = 6;
const SNAPSHOT_HEADER = 48;
const ENTITY_STRIDE = 88;
const NO_SEQUENCE = 0xff_ff;
const FLAG_CORRECTED = 1;
const NAMES = new TextDecoder('utf-8');

const KINDS = [
  'bot',
  'projectile',
  'item'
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

/** The shared empty list of a tail without events or cancellations. */
const NO_EVENTS: readonly EventView[] = Object.freeze([]);
const NO_IDS: readonly number[] = Object.freeze([]);

/** The writable form of a type the reader fills in place. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A cached string and the UTF-8 bytes it was decoded from. */
type Text = { bytes: Uint8Array; text: string };

/** Looks up a table entry by byte code. */
const codeOf = <T>(table: readonly T[], code: number) =>
  code < table.length ? table[code] : undefined;

/** Whether two vectors hold the same numbers. */
const sameVec = (a: Vec3, x: number, y: number, z: number) =>
  a[0] === x && a[1] === y && a[2] === z;

/** A fresh, empty HUD buffer. */
const emptyHud = (): Mutable<HudView> => ({
  ammo: null,
  clients: [],
  clockRemainingMs: null,
  maxTrajectory: 0,
  phase: 'pending',
  power: 0,
  roundLimit: 0,
  roundNum: 0,
  scoreLimit: 0,
  teamScores: [0, 0],
  tray: [],
  turnClient: null,
  turnNum: 0,
  windDirection: [0, 0, 0],
  windSpeed: 0,
  winnerTeam: null
});

/** A fresh, empty snapshot buffer. */
const emptySnapshot = (hud: HudView): Mutable<RenderSnapshot> => ({
  alpha: 0,
  camera: { follow: null },
  cancelledEvents: NO_IDS,
  confirmedTick: 0,
  entities: [],
  events: NO_EVENTS,
  hud,
  schemaVersion: SNAPSHOT_VERSION,
  simMs: 0,
  tick: 0
});

/** Creates a reader of the frames of one session; `keys` are the content keys its content indexes point into. */
export const createFrameReader = (keys: ContentKeys) => {
  let buffer: ArrayBufferLike | undefined;
  let view: DataView = new DataView(new ArrayBuffer(0));
  let bytes: Uint8Array = new Uint8Array(0);
  /** Set once a frame with a tail was read: before that, a frame without one has no HUD to repeat. */
  let haveTail = false;
  const hudA = emptyHud();
  const hudB = emptyHud();
  const snapshotA = emptySnapshot(hudA);
  const snapshotB = emptySnapshot(hudA);
  /** The snapshot buffer handed out last; the other one is filled next. */
  let snapshot = snapshotB;
  /** The HUD buffer of the last tail; the other one is filled by the next tail. */
  let hud = hudA;
  let events: readonly EventView[] = NO_EVENTS;
  let cancelled: readonly number[] = NO_IDS;
  /** The last entity handed out for each id, reused while its record does not change. */
  const entities = new Map<number, EntityView>();
  /** The names behind those entities. */
  const entityNames = new Map<number, Text>();
  /** The entities of the last frame, reused while none changed. */
  let entityList: readonly EntityView[] = [];
  /** The ids seen in the frame being read, to forget the entities that left. */
  const seen = new Set<number>();
  /** The last client rows and their names, reused like the entities. */
  let clientList: readonly ClientScoreView[] = [];
  /** The rows of the tail being read, before they are known to differ from {@link clientList}. */
  const rowScratch: ClientScoreView[] = [];
  const clientNames: Text[] = [];
  /** The last weapon tray and the item names behind it, reused while the tray does not change. */
  let trayList: readonly TrayView[] = [];
  const trayNames: Text[] = [];
  /** The trays of the tail being read, before they are known to differ from {@link trayList}. */
  const trayScratch: TrayView[] = [];
  let teamScores: readonly [number, number] = [0, 0];
  let windDirection: Vec3 = [0, 0, 0];
  /** The previous frame's camera, reused while it follows the same entity. */
  let camera: RenderSnapshot['camera'] = { follow: null };

  /** The string at `start..end` of the frame, reusing `cached` when its bytes are the same. */
  const textAt = (start: number, end: number, cached: Text | undefined) => {
    const length = end - start;

    if (cached?.bytes.length === length) {
      let same = true;

      for (let n = 0; n < length; n += 1) {
        if (cached.bytes[n] !== bytes[start + n]) {
          same = false;
          break;
        }
      }

      if (same) {
        return cached;
      }
    }

    const copy = bytes.slice(start, end);

    return { bytes: copy, text: NAMES.decode(copy) };
  };

  /** The pose at `at`, reusing `cached` when it holds the same five floats. */
  const poseAt = (at: number, cached: Pose | undefined): Pose => {
    const x = view.getFloat32(at, true);
    const y = view.getFloat32(at + 4, true);
    const z = view.getFloat32(at + 8, true);
    const yaw = view.getFloat32(at + 12, true);
    const pitch = view.getFloat32(at + 16, true);

    if (
      cached?.yaw === yaw &&
      cached.pitch === pitch &&
      sameVec(cached.position, x, y, z)
    ) {
      return cached;
    }

    return { pitch, position: [x, y, z], yaw };
  };

  /** Reads the entity record at `at`; returns the entity (reused when unchanged) or an error message. */
  const entityAt = (at: number, pool: number, poolEnd: number) => {
    const id = view.getUint32(at, true);
    const kind = codeOf(KINDS, view.getUint8(at + 4));
    const life = codeOf(LIVES, view.getUint8(at + 5));
    const content = view.getUint16(at + 8, true);
    const defId = (
      kind === 'bot' ? keys.bots : kind === 'item' ? keys.items : keys.weapons
    )[content];
    const weaponCode = view.getUint8(at + 10);
    const mountedWeapon =
      weaponCode === NONE_U8 ? null : (keys.weapons[weaponCode] ?? undefined);
    const stateCode = view.getUint8(at + 11);
    const imageState =
      stateCode === NONE_U8 ? null : codeOf(IMAGE_STATES, stateCode);
    const nameStart = pool + view.getUint32(at + 64, true);
    const nameEnd = nameStart + view.getUint32(at + 68, true);

    if (nameEnd > poolEnd) {
      return 'has a name outside the pool';
    }

    if (
      kind === undefined ||
      life === undefined ||
      defId === undefined ||
      mountedWeapon === undefined ||
      imageState === undefined
    ) {
      return 'has a code out of range';
    }

    const cached = entities.get(id);
    const name = textAt(nameStart, nameEnd, entityNames.get(id));
    const sequenceCode = view.getUint16(at + 72, true);
    const bodySequence = sequenceCode === NO_SEQUENCE ? null : sequenceCode;
    const teamCode = view.getUint8(at + 7);
    const team = teamCode === 0 ? null : teamCode;
    const corrected = (view.getUint8(at + 6) & FLAG_CORRECTED) !== 0;
    const opacity = view.getFloat32(at + 12, true);
    const health = view.getFloat32(at + 56, true);
    const maxHealth = view.getFloat32(at + 60, true);
    const bodyPosition = view.getFloat32(at + 76, true);
    const bodyTimeScale = view.getFloat32(at + 80, true);
    const bodyBlend = view.getFloat32(at + 84, true);
    // A moving entity's new `prev` is usually its last `curr`.
    const prev = poseAt(at + 16, cached?.prev ?? cached?.curr);
    const curr = poseAt(at + 36, cached?.curr);

    entityNames.set(id, name);

    if (
      cached?.prev === prev &&
      cached.curr === curr &&
      cached.name === name.text &&
      cached.kind === kind &&
      cached.life === life &&
      cached.defId === defId &&
      cached.mountedWeapon === mountedWeapon &&
      cached.imageState === imageState &&
      cached.team === team &&
      cached.corrected === corrected &&
      cached.opacity === opacity &&
      cached.health === health &&
      cached.maxHealth === maxHealth &&
      cached.bodySequence === bodySequence &&
      cached.bodyPosition === bodyPosition &&
      cached.bodyTimeScale === bodyTimeScale &&
      cached.bodyBlend === bodyBlend
    ) {
      return cached;
    }

    const entity: EntityView = {
      bodyBlend,
      bodyPosition,
      bodySequence,
      bodyTimeScale,
      corrected,
      curr,
      defId,
      health,
      id,
      imageState,
      kind,
      life,
      maxHealth,
      mountedWeapon,
      name: name.text,
      opacity,
      prev,
      team
    };

    entities.set(id, entity);

    return entity;
  };

  /** Reads the entity table; returns the list (reused when no entity changed) or the failure. */
  const readEntities = (head: number, end: number) => {
    const count = view.getUint16(head + 6, true);
    const table = head + view.getUint32(head + 24, true);
    const stride = view.getUint32(head + 28, true);
    const pool = head + view.getUint32(head + 44, true);

    if (
      table < head + SNAPSHOT_HEADER ||
      stride < ENTITY_STRIDE ||
      table + count * stride > end ||
      pool > end
    ) {
      return new SnapshotError('entity table outside the bytes');
    }

    let same = count === entityList.length;

    seen.clear();

    for (let n = 0; n < count; n += 1) {
      const entity = entityAt(table + n * stride, pool, end);

      if (typeof entity === 'string') {
        return new SnapshotError(`entity ${String(n)} ${entity}`);
      }

      seen.add(entity.id);
      same &&= entityList[n] === entity;
    }

    if (!same) {
      const list: EntityView[] = [];

      for (let n = 0; n < count; n += 1) {
        const entity = entities.get(view.getUint32(table + n * stride, true));

        if (entity !== undefined) {
          list.push(entity);
        }
      }

      entityList = list;

      for (const id of entities.keys()) {
        if (!seen.has(id)) {
          entities.delete(id);
          entityNames.delete(id);
        }
      }
    }

    return entityList;
  };

  /** Reads one event record (a new object: events are rare, and a consumer may keep them). */
  const eventAt = (at: number, pool: number): EventView | undefined => {
    const small = view.getUint8(at + 10);
    const first = view.getUint32(at + 12, true);
    const textStart = pool + view.getUint32(at + 48, true);
    const text = NAMES.decode(
      bytes.subarray(textStart, textStart + view.getUint32(at + 52, true))
    );
    /** The three floats at `offset` in the record. */
    const vec = (offset: number): Vec3 => [
      view.getFloat32(at + offset, true),
      view.getFloat32(at + offset + 4, true),
      view.getFloat32(at + offset + 8, true)
    ];
    let event: GameEvent;

    switch (view.getUint8(at + 8)) {
      case 0: {
        event = {
          clientId: small,
          kind: 'turnStarted',
          turnNum: first,
          turnTimeMs: view.getUint32(at + 16, true)
        };
        break;
      }
      case 1: {
        event = { kind: 'clockWarning' };
        break;
      }
      case 2: {
        event = { botId: first, kind: 'shotFired', weaponId: text };
        break;
      }
      case 3: {
        event = {
          kind: 'explosion',
          normal: vec(36),
          position: vec(24),
          weaponId: text
        };
        break;
      }
      case 4: {
        event = {
          itemId: first,
          kind: 'boobyTrapExploded',
          position: vec(24)
        };
        break;
      }
      case 5: {
        event = { botId: first, kind: 'weaponEquipped', weaponId: text };
        break;
      }
      case 6: {
        event = {
          amount: view.getFloat32(at + 20, true),
          botId: first,
          damageKind: DAMAGE_KINDS[view.getUint8(at + 11)] ?? 'direct',
          damageType: text,
          kind: 'damaged'
        };
        break;
      }
      case 7: {
        event = {
          botId: first,
          killerClient: small === NONE_U8 ? null : small,
          kind: 'killed',
          victimClient:
            view.getUint8(at + 11) === NONE_U8 ? null : view.getUint8(at + 11)
        };
        break;
      }
      case 8: {
        event = { botId: first, kind: 'spawned', position: vec(24) };
        break;
      }
      case 9: {
        event = { kind: 'windChanged', speed: small };
        break;
      }
      case 10: {
        event = { kind: 'gameOver', winnerTeam: small };
        break;
      }
      case 11: {
        event = { botId: first, kind: 'gestureStarted', number: small };
        break;
      }
      case 12: {
        event = { botId: first, kind: 'destroyed', position: vec(24) };
        break;
      }
      default: {
        return undefined;
      }
    }

    return {
      confirmed: view.getUint8(at + 9) === 1,
      event,
      id: view.getUint32(at, true),
      tick: view.getUint32(at + 4, true)
    };
  };

  /** Reads one client row, reusing the previous row at `n` when nothing changed. */
  const clientAt = (at: number, pool: number, n: number) => {
    const cached = clientList[n];
    const nameStart = pool + view.getUint32(at + 16, true);
    const name = textAt(
      nameStart,
      nameStart + view.getUint32(at + 20, true),
      clientNames[n]
    );
    const id = view.getUint8(at);
    const team = view.getUint8(at + 1);
    const numPlayers = view.getUint8(at + 2);
    const flags = view.getUint8(at + 3);
    const isAdmin = (flags & 1) !== 0;
    const connected = (flags & 2) !== 0;
    const score = view.getInt32(at + 4, true);
    const kills = view.getUint32(at + 8, true);
    const order = view.getInt32(at + 12, true);

    clientNames[n] = name;

    if (
      cached?.id === id &&
      cached.team === team &&
      cached.numPlayers === numPlayers &&
      cached.isAdmin === isAdmin &&
      cached.connected === connected &&
      cached.score === score &&
      cached.kills === kills &&
      cached.order === order &&
      cached.name === name.text
    ) {
      return cached;
    }

    return {
      connected,
      id,
      isAdmin,
      kills,
      name: name.text,
      numPlayers,
      order,
      score,
      team
    };
  };

  /** Reads one tray record, reusing the previous tray at `n` when nothing changed. */
  const trayAt = (at: number, pool: number, n: number) => {
    const cached = trayList[n];
    const nameStart = pool + view.getUint32(at + 4, true);
    const name = textAt(
      nameStart,
      nameStart + view.getUint32(at + 8, true),
      trayNames[n]
    );
    const mounted = view.getUint8(at) === 1;
    const ammo = view.getUint16(at + 2, true);

    trayNames[n] = name;

    return cached?.mounted === mounted &&
      cached.ammo === ammo &&
      cached.item === name.text
      ? cached
      : { ammo, item: name.text, mounted };
  };

  /** Reads the tail into the next HUD buffer and the event lists; returns the failure, if any. */
  const readTail = (tail: number, end: number) => {
    const clients = view.getUint16(tail + 56, true);
    const eventCount = view.getUint16(tail + 58, true);
    const cancelledCount = view.getUint16(tail + 60, true);
    const clientTable = tail + HUD_LEN;
    const trays = view.getUint16(tail + 62, true);
    const trayTable = clientTable + clients * CLIENT_STRIDE;
    const eventTable = trayTable + trays * TRAY_STRIDE;
    const cancelledTable = eventTable + eventCount * EVENT_STRIDE;
    const pool = cancelledTable + cancelledCount * 4;
    const phase = codeOf(TURN_PHASES, view.getUint8(tail));

    if (pool > end) {
      return new SnapshotError('tail tables outside the bytes');
    }

    if (phase === undefined) {
      return new SnapshotError('tail has a phase out of range');
    }

    let sameClients = clients === clientList.length;

    rowScratch.length = 0;

    for (let n = 0; n < clients; n += 1) {
      const row = clientAt(clientTable + n * CLIENT_STRIDE, pool, n);

      rowScratch.push(row);
      sameClients &&= row === clientList[n];
    }

    if (!sameClients) {
      clientList = [...rowScratch];
      clientNames.length = clients;
    }

    let sameTray = trays === trayList.length;

    trayScratch.length = 0;

    for (let n = 0; n < trays; n += 1) {
      const row = trayAt(trayTable + n * TRAY_STRIDE, pool, n);

      trayScratch.push(row);
      sameTray &&= row === trayList[n];
    }

    if (!sameTray) {
      trayList = [...trayScratch];
      trayNames.length = trays;
    }

    if (eventCount === 0) {
      events = NO_EVENTS;
    } else {
      const list: EventView[] = [];

      for (let n = 0; n < eventCount; n += 1) {
        const event = eventAt(eventTable + n * EVENT_STRIDE, pool);

        if (event === undefined) {
          return new SnapshotError(
            `event ${String(n)} has a kind out of range`
          );
        }

        list.push(event);
      }

      events = list;
    }

    if (cancelledCount === 0) {
      cancelled = NO_IDS;
    } else {
      const ids: number[] = [];

      for (let n = 0; n < cancelledCount; n += 1) {
        ids.push(view.getUint32(cancelledTable + n * 4, true));
      }

      cancelled = ids;
    }

    const team1 = view.getInt32(tail + 48, true);
    const team2 = view.getInt32(tail + 52, true);

    if (teamScores[0] !== team1 || teamScores[1] !== team2) {
      teamScores = [team1, team2];
    }

    const wx = view.getFloat32(tail + 24, true);
    const wy = view.getFloat32(tail + 28, true);
    const wz = view.getFloat32(tail + 32, true);

    if (!sameVec(windDirection, wx, wy, wz)) {
      windDirection = [wx, wy, wz];
    }

    hud = hud === hudA ? hudB : hudA;

    const turnClient = view.getUint8(tail + 1);
    const winnerTeam = view.getUint8(tail + 3);
    const clock = view.getUint32(tail + 20, true);
    const ammo = view.getUint32(tail + 44, true);

    hud.ammo = ammo === NONE_U32 ? null : ammo;
    hud.clients = clientList;
    hud.clockRemainingMs = clock === NONE_U32 ? null : clock;
    hud.maxTrajectory = view.getFloat32(tail + 40, true);
    hud.phase = phase;
    hud.power = view.getFloat32(tail + 36, true);
    hud.roundLimit = view.getUint32(tail + 12, true);
    hud.roundNum = view.getUint32(tail + 8, true);
    hud.scoreLimit = view.getInt32(tail + 16, true);
    hud.teamScores = teamScores;
    hud.tray = trayList;
    hud.turnClient = turnClient === NONE_U8 ? null : turnClient;
    hud.turnNum = view.getUint32(tail + 4, true);
    hud.windDirection = windDirection;
    hud.windSpeed = view.getUint8(tail + 2);
    hud.winnerTeam = winnerTeam === NONE_U8 ? null : winnerTeam;
    haveTail = true;

    return undefined;
  };

  /**
   * Reads the frame of `length` bytes at `pointer` in `memory` (the module's linear memory). Returns the snapshot or
   * the failure; a failure leaves the reader as it was before the call, apart from cached values.
   */
  const read = (
    memory: ArrayBufferLike,
    pointer: number,
    length: number
  ): RenderSnapshot | SnapshotError => {
    if (buffer !== memory) {
      buffer = memory;
      view = new DataView(memory);
      bytes = new Uint8Array(memory);
    }

    const end = pointer + length;

    if (length < FRAME_HEADER || end > bytes.length) {
      return new SnapshotError('shorter than the frame header');
    }

    if (view.getUint32(pointer, true) !== FRAME_MAGIC) {
      return new SnapshotError('bad frame magic');
    }

    if (view.getUint16(pointer + 4, true) !== FRAME_VERSION) {
      return new SnapshotError('unsupported frame version');
    }

    const flags = view.getUint16(pointer + 6, true);
    const head = pointer + view.getUint32(pointer + 8, true);
    const headEnd = head + view.getUint32(pointer + 12, true);
    const tail = pointer + view.getUint32(pointer + 16, true);
    const tailEnd = tail + view.getUint32(pointer + 20, true);

    if (
      head + SNAPSHOT_HEADER > headEnd ||
      headEnd > end ||
      tail < headEnd ||
      tailEnd > end
    ) {
      return new SnapshotError('frame parts outside the bytes');
    }

    if (view.getUint32(head, true) !== SNAPSHOT_MAGIC) {
      return new SnapshotError('bad magic');
    }

    if (view.getUint16(head + 4, true) !== SNAPSHOT_VERSION) {
      return new SnapshotError('unsupported version');
    }

    const list = readEntities(head, headEnd);

    if (list instanceof SnapshotError) {
      return list;
    }

    if ((flags & FLAG_TAIL) === 0) {
      if (!haveTail) {
        return new SnapshotError('tail unchanged but no previous');
      }
    } else {
      const failure = readTail(tail, tailEnd);

      if (failure !== undefined) {
        return failure;
      }
    }

    const followCode = view.getInt32(head + 40, true);
    const follow = followCode < 0 ? null : followCode;

    if (camera.follow !== follow) {
      camera = { follow };
    }

    snapshot = snapshot === snapshotA ? snapshotB : snapshotA;
    snapshot.alpha = view.getFloat32(head + 16, true);
    snapshot.camera = camera;
    snapshot.cancelledEvents = cancelled;
    snapshot.confirmedTick = view.getUint32(head + 20, true);
    snapshot.entities = list;
    snapshot.events = events;
    snapshot.hud = hud;
    snapshot.simMs = view.getUint32(head + 12, true);
    snapshot.tick = view.getUint32(head + 8, true);

    return snapshot;
  };

  return { read };
};

/**
 * The events of `events` with an id above `lastId`, in order: the list a driver reports as new. It is `events` itself or
 * a shared empty list when it can be, so a tick without new events allocates nothing.
 */
export const freshEventsAfter = (
  events: readonly EventView[],
  lastId: number
): readonly EventView[] => {
  let fresh = 0;

  for (const event of events) {
    fresh += event.id > lastId ? 1 : 0;
  }

  if (fresh === 0) {
    return NO_EVENTS;
  }

  return fresh === events.length
    ? events
    : events.filter((event) => event.id > lastId);
};

/** A frame reader: the value of {@link createFrameReader}. */
export type FrameReader = ReturnType<typeof createFrameReader>;
