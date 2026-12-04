// The match's warm-up stage (T-503): under the loading overlay, one row of everything this match's roster can show, built
// in front of the match camera and drawn through the real pipeline so the pipelines of every bot, weapon, projectile and
// effect compile before the sim starts. The row is a synthetic snapshot (no sim, no session): the entity driver places it
// as it places a tick's entities, and the cannon triggers start the effects from its events as they start a tick's.
// Nothing here reaches `audio.ts`, so no effect sound plays. Everything is torn down afterwards: the driver's entities,
// the effects' pools, lights and render-side random state, the HUD's feedback and the camera pose.
import type {
  CombatFeedback,
  EntityView,
  EventView,
  RenderSnapshot,
  Vec3
} from '@botzin/snapshot/types';

import { ITEM_BLOW_UPS } from '../../render-kit/effects/blow-up.ts';
import { WEAPON_PROJECTILES } from './data/weapon-presentation.ts';

/** The distance between two props of the row, in metres (Torque units). */
export const STAGE_SPACING = 4;
/** The tick the row's snapshot carries; never a real tick, so the driver's per-tick lists restart on the first real one. */
export const STAGE_TICK = -1;
/** The frames the stage draws, and the milliseconds the effects advance between two of them. */
export const STAGE_FRAMES = 6;
export const STAGE_STEP_MS = 48;
/** The opacity of the stage's faded bots: any value strictly between 0 (hidden) and 1 (no fade). */
export const STAGE_FADE = 0.5;
/**
 * The drone mask of every stage bot: each slot its definition mounts (`droneMounts`; a bit with no mount draws nothing),
 * so every roster drone shape loads and compiles here, opaque and faded, and goes to play with its parked bot view (T-552,
 * measured: the first repair drone compiled four pipelines in play).
 */
export const STAGE_DRONES = 0xff_ff;

/** What a match's roster needs on the stage. */
export type StageRoster = Readonly<{
  /** The distinct bot definitions, in first-seen order. */
  botDefs: readonly string[];
  /**
   * The roster weapons that deploy a shape when they hit (the WallPistol's `EnergyWall`, `deployedShape` in the content),
   * drawn as a `staticShape` with the weapon's id (T-505).
   */
  deployed?: readonly string[];
  /** Warm only the visible roster while the scene is still loading. */
  requiredOnly?: boolean;
  /** The distinct weapons, in first-seen order. */
  weapons: readonly string[];
}>;

/** The stage's snapshot and the events that start its effects. */
export type StageSetup = Readonly<{
  events: readonly EventView[];
  snapshot: RenderSnapshot;
}>;

/** The distinct bot definitions and the union of the weapons of the room's clients. */
export const rosterOf = (
  clients: readonly { botDef: string; items: readonly string[] }[]
): StageRoster => {
  const botDefs = new Set<string>();
  const weapons = new Set<string>();

  for (const client of clients) {
    botDefs.add(client.botDef);
    for (const item of client.items) weapons.add(item);
  }

  return { botDefs: [...botDefs], weapons: [...weapons] };
};

/** A pose at `position`, facing +y, at rest. */
const poseAt = (position: Vec3) => ({ pitch: 0, position, yaw: 0 });

/** An entity of the row with the fields the driver and the triggers do not read left neutral. */
const entityOf = (
  fields: Partial<EntityView> &
    Pick<EntityView, 'defId' | 'id' | 'kind'> & { at: Vec3; to?: Vec3 }
): EntityView => {
  const { at, to, ...rest } = fields;

  return {
    bodyBlend: 1,
    bodyPosition: 0,
    bodySequence: null,
    bodyTimeScale: 1,
    corrected: false,
    curr: poseAt(to ?? at),
    health: fields.kind === 'bot' ? 100 : 0,
    imageState: null,
    life: 'alive',
    maxHealth: fields.kind === 'bot' ? 100 : 0,
    mountedWeapon: null,
    name: '',
    opacity: 1,
    prev: poseAt(at),
    team: null,
    ...rest
  };
};

/** An event of the row, confirmed so the HUD's feedback takes it. */
const eventOf = (id: number, event: EventView['event']): EventView => ({
  confirmed: true,
  event,
  id,
  tick: STAGE_TICK
});

/**
 * The row: one bot per distinct bot definition, each weapon mounted on a bot (more bots of the first definitions carry the
 * weapons beyond the definitions' count), one projectile of each weapon in flight in front of its bot, one care package item
 * per item blow-up, and the events: each weapon's explosion, each bot definition's blow-up, each item's blow-up, one
 * teleport effect, and one heal and one damage feedback. Each bot also stands once more, half faded: a bot a TeleportGun or
 * DecoyProducer fades draws its transparent material copies and a blended projected-shadow bitmap (T-505).
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-stage
export const buildStage = (
  roster: StageRoster,
  itemDefs: readonly string[] = Object.keys(ITEM_BLOW_UPS)
): StageSetup => {
  const entities: EntityView[] = [];
  const events: EventView[] = [];
  const { botDefs, weapons } = roster;
  const botCount =
    botDefs.length === 0 ? 0 : Math.max(botDefs.length, weapons.length);
  // Negative ids so staged entities never collide with real match entities (1..N) placed before the stage runs (T-504).
  let nextId = -100;
  let nextEvent = 1;
  /** A fresh entity id. */
  const claim = () => nextId--;
  /** A fresh event id. */
  const note = (event: EventView['event']) => eventOf(nextEvent++, event);
  const bots: { at: Vec3; defId: string; id: number }[] = [];

  for (let index = 0; index < botCount; index += 1) {
    const defId = botDefs[index % botDefs.length] ?? '';
    const weapon = weapons[index % Math.max(weapons.length, 1)];
    const at: Vec3 = [index * STAGE_SPACING, 0, 0];
    const id = claim();

    bots.push({ at, defId, id });
    entities.push(
      entityOf({
        at,
        defId,
        droneMask: STAGE_DRONES,
        id,
        kind: 'bot',
        mountedWeapon: weapons.length === 0 ? null : (weapon ?? null),
        name: 'Bot ' + String(index + 1)
      })
    );
  }

  // The same bots half faded (`opacity` between 0 and 1 makes the driver build the actor fade, `createActorFade`), behind the
  // opaque ones. three.js gives the projected-shadow override material the faded material's `transparent`, so a fading bot's
  // shadow bitmap needs blended pipelines the opaque row never builds (T-505, measured: 4 late `projected-shadow-view.ts`
  // pipelines on the first teleport).
  for (let index = 0; index < botCount; index += 1) {
    const opaque = bots[index];
    const at: Vec3 = [(botCount + index) * STAGE_SPACING, 0, 0];

    entities.push(
      entityOf({
        at,
        defId: opaque?.defId ?? '',
        droneMask: STAGE_DRONES,
        id: claim(),
        kind: 'bot',
        mountedWeapon:
          weapons.length === 0
            ? null
            : (weapons[index % weapons.length] ?? null),
        name: 'Bot ' + String(botCount + index + 1),
        opacity: STAGE_FADE
      })
    );
  }

  // The projected shadows have `MAX_SHADOWS` (8) slots, taken in placement order: the first bot of each definition and its
  // faded twin go first, so each definition's opaque and blended shadow-bitmap pipelines compile here (T-552, measured:
  // with the faded bots last they never got a slot, and their fade twins' blended bitmap pipelines compiled at the first
  // play frame). Within the opaque and the faded bots the order stays as built.
  const leaders = Math.min(botDefs.length, botCount);
  const opaqueRow = entities.splice(0, botCount);
  const fadedRow = entities.splice(0, botCount);

  for (let index = 0; index < leaders; index += 1) {
    const opaque = opaqueRow[index];
    const faded = fadedRow[index];

    if (opaque !== undefined) entities.push(opaque);
    if (faded !== undefined) entities.push(faded);
  }
  entities.push(...opaqueRow.slice(leaders), ...fadedRow.slice(leaders));

  if (botCount > 0) {
    // `spawnTeleportEffect`'s burst (`RespawnTeleportExplosion`), drawn at each teleport and respawn.
    events.push(
      note({
        kind: 'teleportEffect',
        position: [botCount * STAGE_SPACING, 0, 1]
      })
    );
  }

  // Each deployed shape (the wall gun's energy wall) stands after the faded bots: its model and materials compile here, not
  // when the first wall goes up (T-505).
  const deployed = roster.deployed ?? [];

  deployed.forEach((weapon, index) => {
    const at: Vec3 = [(botCount * 2 + index) * STAGE_SPACING, 0, 0];

    entities.push(
      entityOf({ at, defId: weapon, id: claim(), kind: 'staticShape' })
    );
  });

  const row = Math.max(botCount * 2 + deployed.length, 1);

  weapons.forEach((weapon, index) => {
    const bot = bots[index % Math.max(bots.length, 1)];
    const x = bot?.at[0] ?? index * STAGE_SPACING;
    // The shot flies away from its bot, nose first (+y), and bursts on the ground ahead of it.
    const from: Vec3 = [x, 2, 2];
    const to: Vec3 = [x, 3, 2.5];

    entities.push(
      entityOf({ at: from, defId: weapon, id: claim(), kind: 'projectile', to })
    );
    if (weapon in WEAPON_PROJECTILES) {
      events.push(
        note({
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [x, 6, 0],
          weaponId: weapon
        })
      );
    }
  });

  // Each distinct bot definition blows up once, on the first bot that has it.
  for (const defId of botDefs) {
    const bot = bots.find((candidate) => candidate.defId === defId);

    if (bot !== undefined) {
      events.push(
        note({
          botId: bot.id,
          kind: 'destroyed',
          position: [bot.at[0], bot.at[1], bot.at[2] + 1]
        })
      );
    }
  }

  // The care package: each item it can hand out sits at the end of the row and blows up.
  itemDefs.forEach((defId, index) => {
    const at: Vec3 = [(row + index) * STAGE_SPACING, 0, 0];
    const id = claim();

    entities.push(entityOf({ at, defId, id, kind: 'item' }));
    events.push(
      note({
        itemId: id,
        kind: 'boobyTrapExploded',
        position: [at[0], at[1], at[2] + 0.5]
      })
    );
  });

  const first = bots[0];
  const feedbacks: readonly CombatFeedback[] = ['heal', 'damage'];

  for (const feedback of feedbacks) {
    events.push(
      note({
        amount: 10,
        botId: first?.id ?? 0,
        feedback,
        kind: 'combatFeedback',
        position: [first?.at[0] ?? 0, 0, 3]
      })
    );
  }

  const snapshot: RenderSnapshot = {
    alpha: 1,
    camera: { follow: null },
    cancelledEvents: [],
    confirmedTick: STAGE_TICK,
    entities,
    events,
    hud: {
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
    },
    schemaVersion: 0,
    simMs: 0,
    tick: STAGE_TICK
  };

  return { events, snapshot };
};

/** The centre of the row and its width, in Torque units: what the camera frames. */
export const stageFraming = (setup: StageSetup) => {
  let low = Infinity;
  let high = -Infinity;

  for (const entity of setup.snapshot.entities) {
    const x = entity.curr.position[0];

    low = Math.min(low, x);
    high = Math.max(high, x);
  }

  return low > high
    ? { center: [0, 0, 1] as Vec3, width: STAGE_SPACING }
    : {
        center: [(low + high) / 2, 3, 1] as Vec3,
        width: high - low + STAGE_SPACING
      };
};

/** What the stage draws with and over. */
export type StageDeps = Readonly<{
  /**
   * Points the match camera at the row (centre and width in Torque units) and returns the function that puts its pose
   * back.
   */
  camera: (center: Vec3, width: number) => () => void;
  /** The entity driver's own placement of a snapshot, its release, and the wait for the shapes it started loading. */
  driver: {
    /**
     * Keeps the render objects of the meshes the teardown releases, so the pipelines the stage compiled survive into play
     * (T-552); absent in drivers that free them.
     */
    keepReleased?: (on: boolean) => void;
    loaded: () => Promise<void>;
    place: (snapshot: RenderSnapshot) => void;
    /** Steps the entities by zero seconds, so the row's drones are placed and drawn (T-552); absent in fakes. */
    stepStill?: () => void;
  };
  /** The cannon's effects as the stage starts them, or `undefined` when they did not load. */
  effects:
    | undefined
    | {
        advance: (deltaMs: number) => void;
        /** Back to the state before the stage: pools empty, lights off. */
        end: () => void;
        randomState: { restore: (state: number) => void; save: () => number };
        /** Starts the effects of one tick's events at the snapshot's places, without the sim. */
        start: (setup: StageSetup) => void;
      };
  /** One stage frame over the row's snapshot: the overlays (plates, feedback, radar) and the stack render. */
  frame: (snapshot: RenderSnapshot) => void;
  /** The HUD's combat feedback: the labels of the stage's events, and their removal. */
  hud: {
    clearFeedback: () => void;
    feedback: (events: readonly EventView[]) => void;
  };
  /** Shows every effect layer for the frames drawn inside (`effects.warm`). */
  reveal: (draw: () => void) => void;
  /** True once the warm-up's time is spent. */
  spent: () => boolean;
}>;

/**
 * Builds the row, draws it and tears it down. Resolves when the stage is gone; the caller awaits the GPU after it.
 * Stops without drawing when `signal` aborts or the time is spent, and always leaves the scene as it found it.
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-stage
export const runStage = async (
  deps: StageDeps,
  roster: StageRoster,
  signal: AbortSignal
) => {
  const setup = buildStage(roster, roster.requiredOnly ? [] : undefined);
  const { effects, hud } = deps;
  const random = effects?.randomState.save();
  let restoreCamera: (() => void) | undefined;

  try {
    // The shapes load when first placed; place, wait for them, place again so the second placement dresses them.
    deps.driver.place(setup.snapshot);
    await deps.driver.loaded();
    if (signal.aborted) return;
    deps.driver.place(setup.snapshot);
    deps.driver.stepStill?.();

    const { center, width } = stageFraming(setup);

    restoreCamera = deps.camera(center, width);
    effects?.start(setup);
    hud.feedback(setup.events);
    deps.reveal(() => {
      for (let index = 0; index < STAGE_FRAMES; index += 1) {
        // Even a slow shape download must prime the actual scene-pass attachments once before activation.
        if (signal.aborted || (index > 0 && deps.spent())) return;
        deps.frame(setup.snapshot);
        effects?.advance(STAGE_STEP_MS);
        deps.driver.place(setup.snapshot);
        deps.driver.stepStill?.();
      }
    });
  } finally {
    hud.clearFeedback();
    effects?.end();
    if (random !== undefined) effects?.randomState.restore(random);
    // A placement of no entities drops the row as a tick without them does: plates, labels and views go, pooled views go
    // back to their pools. No `driver.clear()` after it (T-552): the placement already dropped every entity, and a clear
    // also frees the views a driver parks for reuse (worker C's parked bot views), which would free their pipelines.
    // The released meshes keep their render objects, and so their pipelines, for the match's life.
    deps.driver.keepReleased?.(true);
    try {
      deps.driver.place({ ...setup.snapshot, entities: [] });
    } finally {
      deps.driver.keepReleased?.(false);
    }
    restoreCamera?.();
  }
};
