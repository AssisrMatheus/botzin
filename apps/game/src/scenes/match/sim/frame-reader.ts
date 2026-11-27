// The frame reader (T-165, ADR 0024): reads `botzin_sim_frame`'s bytes (`packages/sim/src/frame.rs` pins the layout) in
// place in the module's memory and hands out a `RenderSnapshot`, allocating nothing while the match does not change.
// It replaces the per-tick copy of the snapshot bytes and the MessagePack tail decode of `@botzin/snapshot`'s reader.
//
// Validity (T-331): the entity records (`EntityView`, its `prev` and `curr` poses and their `position` arrays) are pooled, one
// per entity id, and rewritten in place each frame, so a match in motion makes none. They are valid for one tick only:
// read what you need during the call that receives the snapshot, and COPY what you keep across ticks (a position, a
// yaw: `[...pose.position]`, `{ yaw: pose.yaw }`). A reference kept to a record shows the next tick's values.
// `versionOf(id)` counts the frames that changed an entity, for a consumer that used to compare identity.
// Still immutable and reused while equal: the clients and their rows, the team scores, the wind direction, the trays and
// the events (a consumer may keep those). The snapshot and its HUD are two buffers each, used in turn, so the one a caller
// holds is rewritten only after the next one has been handed out (the snapshot) or the next tick's (the HUD).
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

import { FRAME_LAYOUT } from '../../../engine/versions/abi.ts';

/** `BZFR` as a little-endian `u32` (`frame::MAGIC`). */
const FRAME_MAGIC = 0x52_46_5a_42;
/** The frame layout version this reader understands (`frame::VERSION`), declared once for the ABI check. */
const FRAME_VERSION = FRAME_LAYOUT;
const FRAME_HEADER = 32;
const FLAG_TAIL = 1;
const HUD_LEN = 64;
const CLIENT_STRIDE = 24;
const TRAY_STRIDE = 12;
const EVENT_STRIDE = 56;
const NONE_U8 = 0xff;

/** Match feedback selector, event code 13 in the Rust frame. */
const COMBAT_FEEDBACK = [
  'damage',
  'heal',
  'boobyTrap',
  'doubleDamage',
  'healthPack'
] as const;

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
  /** Per entity id, how many frames changed its record (`versionOf`). */
  const versions = new Map<number, number>();
  /** The entities of the last frame, reused while none changed. */
  let entityList: readonly EntityView[] = [];
  /**
   * The frame number each entity id was last read in, to forget the entities that left. A cleared `Set` would be a new
   * table per frame (T-331).
   */
  const stamps = new Map<number, number>();
  let frameNo = 0;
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

  /**
   * Writes the pose at `at` into `target`, in place (T-331): the entity records are pooled plain data, one per id, that the
   * reader rewrites each frame (ADR 0024 reads the frame in place). Returns whether anything changed.
   */
  const writePose = (at: number, target: Mutable<Pose>) => {
    const x = view.getFloat32(at, true);
    const y = view.getFloat32(at + 4, true);
    const z = view.getFloat32(at + 8, true);
    const yaw = view.getFloat32(at + 12, true);
    const pitch = view.getFloat32(at + 16, true);

    if (
      target.yaw === yaw &&
      target.pitch === pitch &&
      target.position[0] === x &&
      target.position[1] === y &&
      target.position[2] === z
    ) {
      return false;
    }

    const position = target.position as [number, number, number];

    position[0] = x;
    position[1] = y;
    position[2] = z;
    target.yaw = yaw;
    target.pitch = pitch;

    return true;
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
    const droneMask = view.getUint8(at + 74);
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

    entityNames.set(id, name);

    if (cached === undefined) {
      const entity: EntityView = {
        bodyBlend,
        bodyPosition,
        bodySequence,
        bodyTimeScale,
        corrected,
        curr: { pitch: 0, position: [0, 0, 0], yaw: 0 },
        defId,
        droneMask,
        health,
        id,
        imageState,
        kind,
        life,
        maxHealth,
        mountedWeapon,
        name: name.text,
        opacity,
        prev: { pitch: 0, position: [0, 0, 0], yaw: 0 },
        team
      };

      writePose(at + 16, entity.prev);
      writePose(at + 36, entity.curr);
      entities.set(id, entity);
      versions.set(id, 1);

      return entity;
    }

    // The record is rewritten in place; `versions` counts the frames in which something in it changed, for a consumer
    // that needs to see a change (T-331, `versionOf`).
    const record = cached as Mutable<EntityView>;
    let changed = writePose(at + 16, record.prev);

    changed = writePose(at + 36, record.curr) || changed;

    if (
      record.name !== name.text ||
      record.droneMask !== droneMask ||
      record.kind !== kind ||
      record.life !== life ||
      record.defId !== defId ||
      record.mountedWeapon !== mountedWeapon ||
      record.imageState !== imageState ||
      record.team !== team ||
      record.corrected !== corrected ||
      record.opacity !== opacity ||
      record.health !== health ||
      record.maxHealth !== maxHealth ||
      record.bodySequence !== bodySequence ||
      record.bodyPosition !== bodyPosition ||
      record.bodyTimeScale !== bodyTimeScale ||
      record.bodyBlend !== bodyBlend
    ) {
      changed = true;
      record.name = name.text;
      record.droneMask = droneMask;
      record.kind = kind;
      record.life = life;
      record.defId = defId;
      record.mountedWeapon = mountedWeapon;
      record.imageState = imageState;
      record.team = team;
      record.corrected = corrected;
      record.opacity = opacity;
      record.health = health;
      record.maxHealth = maxHealth;
      record.bodySequence = bodySequence;
      record.bodyPosition = bodyPosition;
      record.bodyTimeScale = bodyTimeScale;
      record.bodyBlend = bodyBlend;
    }

    if (changed) {
      versions.set(id, (versions.get(id) ?? 0) + 1);
    }

    return cached;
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

    frameNo += 1;

    for (let n = 0; n < count; n += 1) {
      const entity = entityAt(table + n * stride, pool, end);

      if (typeof entity === 'string') {
        return new SnapshotError(`entity ${String(n)} ${entity}`);
      }

      stamps.set(entity.id, frameNo);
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
        if (stamps.get(id) !== frameNo) {
          stamps.delete(id);
          entities.delete(id);
          entityNames.delete(id);
          versions.delete(id);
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
      case 13: {
        const feedback = COMBAT_FEEDBACK[small];

        if (feedback === undefined) return undefined;

        event = {
          amount: view.getUint32(at + 16, true),
          botId: first,
          feedback,
          kind: 'combatFeedback',
          position: vec(24)
        };
        break;
      }
      case 14: {
        event = { kind: 'teleportEffect', position: vec(24) };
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

    // The scratch is written by index and cut to length only on a change: `length = 0` then `push` frees and regrows the
    // backing store every tick (T-331).
    for (let n = 0; n < clients; n += 1) {
      const row = clientAt(clientTable + n * CLIENT_STRIDE, pool, n);

      rowScratch[n] = row;
      sameClients &&= row === clientList[n];
    }

    if (!sameClients) {
      rowScratch.length = clients;
      clientList = [...rowScratch];
      clientNames.length = clients;
    }

    let sameTray = trays === trayList.length;

    for (let n = 0; n < trays; n += 1) {
      const row = trayAt(trayTable + n * TRAY_STRIDE, pool, n);

      trayScratch[n] = row;
      sameTray &&= row === trayList[n];
    }

    if (!sameTray) {
      trayScratch.length = trays;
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

    // Inline, not a `sameVec(vector, wx, wy, wz)` call: a double passed to a call that is not inlined is a heap number (T-331).
    if (
      windDirection[0] !== wx ||
      windDirection[1] !== wy ||
      windDirection[2] !== wz
    ) {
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
    const maxTrajectory = view.getFloat32(tail + 40, true);
    const power = view.getFloat32(tail + 36, true);
    const windSpeed = view.getUint8(tail + 2);
    const roundLimit = view.getUint32(tail + 12, true);
    const roundNum = view.getUint32(tail + 8, true);
    const scoreLimit = view.getInt32(tail + 16, true);
    const turnNum = view.getUint32(tail + 4, true);

    // The number fields are written only when they differ: a store of a double that V8 holds in a tagged field makes a heap
    // number each time, and most of these do not move from tick to tick (T-331, `docs/research/hud-allocation.md`).
    if (hud.maxTrajectory !== maxTrajectory) {
      hud.maxTrajectory = maxTrajectory;
    }

    hud.phase = phase;
    if (hud.power !== power) {
      hud.power = power;
    }
    if (hud.roundLimit !== roundLimit) {
      hud.roundLimit = roundLimit;
    }

    if (hud.roundNum !== roundNum) {
      hud.roundNum = roundNum;
    }

    if (hud.scoreLimit !== scoreLimit) {
      hud.scoreLimit = scoreLimit;
    }

    hud.teamScores = teamScores;
    hud.tray = trayList;
    hud.turnClient = turnClient === NONE_U8 ? null : turnClient;
    if (hud.turnNum !== turnNum) {
      hud.turnNum = turnNum;
    }

    hud.windDirection = windDirection;
    if (hud.windSpeed !== windSpeed) {
      hud.windSpeed = windSpeed;
    }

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

  return {
    read,
    /** How many frames changed the entity's record (0 for an id not in the last frame); equal numbers mean no change since. */
    versionOf: (id: number) => versions.get(id) ?? 0
  };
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

  // Indexed: a `for of` makes an iterator per call in the lower tiers (T-331).
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call in the lower tiers (T-331)
  for (let at = 0; at < events.length; at += 1) {
    const event = events[at];

    // No `?.`/`??` on the id: a tagged value would box (T-331).
    if (event !== undefined && event.id > lastId) {
      fresh += 1;
    }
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
