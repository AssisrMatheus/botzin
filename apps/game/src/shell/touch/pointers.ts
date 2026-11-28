// spec: docs/specs/ui/touch.md#gestures
// The touch gesture recogniser: a pure state machine over typed arrays. The layer feeds it each pointer's id, stage
// position and time; it decides what the pointer is by the zone it landed in (`touch-layout.ts`) and drives a sink: the
// floating stick (left of the free canvas, on this client's own active turn, not while FIRE is held), one-finger look
// everywhere else on the free canvas, FIRE held and released, CANCEL while FIRE is held, a double tap to jump, a pinch along the zoom ladder, a two-finger pan for free
// look, and taps, swipes and long presses on the HUD's own boxes. Four fixed pointer slots, no `Map`, no object per
// event: a move does arithmetic and calls the sink, nothing else (owner rule: no allocation and no signal write per
// `pointermove`).
import { inZone, ZONE, type ZoneId } from './touch-layout.ts';

/** What a pointer does for its whole life, set on its press. */
export const ROLE = {
  /** A slot with no pointer. */
  empty: 0,
  /** FIRE: held while down, released on lift. */
  fire: 3,
  /** Nothing (MENU acts on its own click; the radar, the wind and the bars take no gesture). */
  ignore: 6,
  /** One-finger look, or one finger of a pinch or a pan. */
  look: 2,
  /** The floating stick. */
  stick: 1,
  /** A tap, a swipe or a long press on a HUD box. */
  tap: 5
} as const;

/** The tunable thresholds; `touch-levers.ts` writes them in debug builds. */
export type RecognizerConfig = {
  /** Radial dead zone of the stick, a share of its radius. */
  deadZone: number;
  /** Most time between a tap's lift and the next press for a double tap, in ms. */
  doubleTapMs: number;
  /** Most distance between the two taps of a double tap, in px. */
  doubleTapPx: number;
  /** A held press that long, without moving, is a long press, in ms. */
  longPressMs: number;
  /** Look gain: mouse pixels per finger pixel. */
  lookGain: number;
  /** Most distance change a pan may have when it starts, in px. */
  panPinchMax: number;
  /** Centroid travel that makes two fingers a pan, in px. */
  panStart: number;
  /** Distance change that makes two fingers a pinch, in px. */
  pinchStart: number;
  /** Distance ratio per zoom rung. */
  pinchStep: number;
  /** Travel before the first look delta, in px. */
  slop: number;
  /** The stick's radius: full deflection, in px. */
  stickRadius: number;
  /** Least horizontal travel of a swipe on the tray, in px. */
  swipePx: number;
  /** Longest press that is still a tap (for the double tap), in ms. */
  tapMs: number;
  /** Most travel of a tap, in px. */
  tapPx: number;
};

/** A role. */
export type Role = (typeof ROLE)[keyof typeof ROLE];

/** The design's defaults (section 3 thresholds, section 8 levers). */
export const DEFAULT_RECOGNIZER: Readonly<RecognizerConfig> = {
  deadZone: 0.15,
  doubleTapMs: 300,
  doubleTapPx: 40,
  longPressMs: 500,
  lookGain: 0.5,
  panPinchMax: 12,
  panStart: 16,
  pinchStart: 24,
  pinchStep: 1.3,
  slop: 8,
  stickRadius: 56,
  swipePx: 24,
  tapMs: 250,
  tapPx: 10
};

/** What the recogniser drives. The layer forwards the control entries to the match's controls through the port. */
export type TouchSink = {
  /** The stick's output on the 1/16 lattice: x right, y forward. */
  readonly axes: (x: number, y: number) => void;
  /** CANCEL was pressed while FIRE was held: FIRE's finger is let go without a release; the layer drops the charge. */
  readonly cancel: () => void;
  /** Holds or releases the trigger. */
  readonly fire: (down: boolean) => void;
  /** FIRE's pressed look. */
  readonly firePressed: (on: boolean) => void;
  /** Holds or releases free look. */
  readonly freeLook: (on: boolean) => void;
  /** One jump. */
  readonly jump: () => void;
  /** A long press on a HUD box. */
  readonly longPress: (zone: ZoneId, x: number, y: number) => void;
  /** Look by mouse pixels. */
  readonly look: (dx: number, dy: number) => void;
  /** The stick goes. */
  readonly stickHide: () => void;
  /** The knob's offset from the base's centre, in px (inside the radius). */
  readonly stickKnob: (dx: number, dy: number) => void;
  /** The stick appears with its base's centre here. */
  readonly stickShow: (x: number, y: number) => void;
  /** A horizontal swipe on a HUD box: right is 1. */
  readonly swipe: (zone: ZoneId, direction: -1 | 1) => void;
  /** A tap on a HUD box. */
  readonly tap: (zone: ZoneId, x: number, y: number) => void;
  /** One zoom rung: spread toward the scope (1), pinch toward the map (-1). */
  readonly zoom: (direction: -1 | 1) => void;
};

/** How many fingers the recogniser follows at once. */
const SLOTS = 4;

/** Pinch state: undecided, pinch, pan. */
const PAIR = { pan: 2, pinch: 1, undecided: 0 } as const;

/**
 * A stick axis on the 1/16 lattice of `Move::clamp`, rounded to the nearest step.
 * @param value the axis, -1 to 1
 * @returns the rounded axis
 */
export const round16 = (value: number) => Math.round(value * 16) / 16 + 0;

/**
 * Creates a recogniser over a layout.
 * @param sink what it drives
 * @param layout the zones (`touchLayout`), read on every press
 * @param config the thresholds; the object is read on every event, so a lever's change applies at once
 * @returns the recogniser
 */
export const createRecognizer = (
  sink: TouchSink,
  layout: Float32Array,
  config: RecognizerConfig = { ...DEFAULT_RECOGNIZER }
) => {
  const ids = new Int32Array(SLOTS).fill(-1);
  const roles = new Uint8Array(SLOTS);
  const zones = new Uint8Array(SLOTS);
  // Per slot: whether it passed the slop, and whether a long press already took it.
  const moved = new Uint8Array(SLOTS);
  const taken = new Uint8Array(SLOTS);
  const startX = new Float32Array(SLOTS);
  const startY = new Float32Array(SLOTS);
  const lastX = new Float32Array(SLOTS);
  const lastY = new Float32Array(SLOTS);
  const startT = new Float64Array(SLOTS);
  // The last tap on the free canvas: lift time, x, y; time -Infinity when none.
  const lastTap = new Float64Array([Number.NEGATIVE_INFINITY, 0, 0]);
  // The two-finger pair: mode, the two slots, the anchor distance a rung is measured from, the start distance and
  // centroid, the last centroid.
  const pair = new Float64Array(8);
  pair[1] = -1;
  pair[2] = -1;
  // [0] FIRE shown, [1] own active turn (the double tap jumps), [2] stick enabled.
  const flags = new Uint8Array(3);
  // The stick: [2], [3] the anchor its output is measured from (the thumb's first point).
  const stick = new Float32Array(4);

  /**
   * The slot of a pointer id.
   * @param id the pointer id
   * @returns the slot, or -1
   */
  const slotOf = (id: number) => {
    for (let slot = 0; slot < SLOTS; slot += 1)
      if (ids[slot] === id) return slot;
    return -1;
  };

  /**
   * The slot whose finger holds FIRE.
   * @returns the slot, or -1
   */
  const fireSlot = () => {
    for (let slot = 0; slot < SLOTS; slot += 1)
      if (ids[slot] !== -1 && roles[slot] === ROLE.fire) return slot;
    return -1;
  };

  /**
   * The zone a press lands in, by priority: MENU, CANCEL (while FIRE is held), FIRE (when shown), the canvas controls, the HUD's tap boxes, the
   * bars, the stick's zone (when enabled), then the free canvas.
   * @param x the stage x
   * @param y the stage y
   * @returns the zone
   */
  const zoneAt = (x: number, y: number): ZoneId => {
    if (inZone(layout, ZONE.menu, x, y)) return ZONE.menu;
    if (fireSlot() !== -1 && inZone(layout, ZONE.cancelHit, x, y))
      return ZONE.cancelHit;
    if (flags[0] === 1 && inZone(layout, ZONE.fireHit, x, y))
      return ZONE.fireHit;
    if (inZone(layout, ZONE.radar, x, y)) return ZONE.radar;
    if (inZone(layout, ZONE.wind, x, y)) return ZONE.wind;
    if (inZone(layout, ZONE.leaderboard, x, y)) return ZONE.leaderboard;
    if (inZone(layout, ZONE.score, x, y)) return ZONE.score;
    if (inZone(layout, ZONE.chat, x, y)) return ZONE.chat;
    if (inZone(layout, ZONE.inventory, x, y)) return ZONE.inventory;
    if (inZone(layout, ZONE.aim, x, y)) return ZONE.aim;
    if (inZone(layout, ZONE.top, x, y)) return ZONE.top;
    if (inZone(layout, ZONE.bottom, x, y)) return ZONE.bottom;
    // While FIRE is held the left side aims (looks) instead of walking: moving would cancel the charge.
    if (flags[2] === 1 && fireSlot() === -1 && inZone(layout, ZONE.move, x, y))
      return ZONE.move;
    return ZONE.free;
  };

  /**
   * The role of a press in a zone.
   * @param zone the zone
   * @returns the role
   */
  const roleOf = (zone: ZoneId): Role => {
    switch (zone) {
      case ZONE.aim:
      case ZONE.chat:
      case ZONE.inventory:
      case ZONE.leaderboard:
      case ZONE.score:
        return ROLE.tap;
      case ZONE.fireHit:
        return ROLE.fire;
      case ZONE.free:
        return ROLE.look;
      case ZONE.move:
        return ROLE.stick;
      default:
        return ROLE.ignore;
    }
  };

  /**
   * Writes the stick's output for a thumb position: the radial dead zone rescaled, clamped to 1, each axis on the lattice.
   * @param x the thumb's stage x
   * @param y the thumb's stage y
   */
  const driveStick = (x: number, y: number) => {
    const radius = config.stickRadius;
    const dx = x - (stick[2] ?? 0);
    const dy = y - (stick[3] ?? 0);
    const distance = Math.hypot(dx, dy);
    const magnitude = Math.min(1, distance / radius);
    const scaled =
      magnitude <= config.deadZone
        ? 0
        : Math.min(1, (magnitude - config.deadZone) / (1 - config.deadZone));
    const unitX = distance > 0 ? dx / distance : 0;
    const unitY = distance > 0 ? dy / distance : 0;
    sink.axes(round16(unitX * scaled), round16(-unitY * scaled));
    const knob = Math.min(distance, radius);
    sink.stickKnob(unitX * knob, unitY * knob);
  };

  /**
   * The other look slot of a two-finger pair, or -1.
   * @param slot one slot
   * @returns another slot whose pointer looks, or -1
   */
  const otherLook = (slot: number) => {
    for (let other = 0; other < SLOTS; other += 1)
      if (other !== slot && ids[other] !== -1 && roles[other] === ROLE.look)
        return other;
    return -1;
  };

  /**
   * The distance between the pair's fingers.
   * @param a one slot
   * @param b the other
   * @returns the distance
   */
  const spread = (a: number, b: number) =>
    Math.hypot(
      (lastX[a] ?? 0) - (lastX[b] ?? 0),
      (lastY[a] ?? 0) - (lastY[b] ?? 0)
    );

  /** Ends the pair: a pan releases free look; both fingers stop acting until they lift. */
  const endPair = () => {
    if (pair[0] === PAIR.pan) sink.freeLook(false);
    const a = pair[1] ?? -1;
    const b = pair[2] ?? -1;
    if (a >= 0 && ids[a] !== -1) roles[a] = ROLE.ignore;
    if (b >= 0 && ids[b] !== -1) roles[b] = ROLE.ignore;
    pair[0] = PAIR.undecided;
    pair[1] = -1;
    pair[2] = -1;
  };

  /**
   * Undoes what a slot's pointer holds (the stick's output, the trigger, a pan's free look); the pointer then does
   * nothing more until it lifts.
   * @param slot the slot
   */
  const undo = (slot: number) => {
    const role = roles[slot];
    if (role === ROLE.stick) {
      sink.axes(0, 0);
      sink.stickHide();
    } else if (role === ROLE.fire) {
      sink.firePressed(false);
      sink.fire(false);
    }
    if (slot === pair[1] || slot === pair[2]) endPair();
    roles[slot] = ROLE.ignore;
  };

  /**
   * Frees a slot after its pointer lifted or was cancelled, undoing what it held.
   * @param slot the slot
   */
  const release = (slot: number) => {
    undo(slot);
    ids[slot] = -1;
    roles[slot] = ROLE.empty;
  };

  return {
    /**
     * A finger went down.
     * @param id the pointer id
     * @param x the stage x
     * @param y the stage y
     * @param time the time in ms
     * @returns the zone it landed in, or -1 when every slot is taken
     */
    down: (id: number, x: number, y: number, time: number): -1 | ZoneId => {
      if (slotOf(id) !== -1) return -1;
      const slot = slotOf(-1);
      if (slot === -1) return -1;
      const zone = zoneAt(x, y);
      let role = roleOf(zone);
      // One stick and one FIRE at a time.
      for (let other = 0; other < SLOTS; other += 1)
        if (
          ids[other] !== -1 &&
          roles[other] === role &&
          (role === ROLE.stick || role === ROLE.fire)
        )
          role = ROLE.ignore;
      ids[slot] = id;
      roles[slot] = role;
      zones[slot] = zone;
      moved[slot] = 0;
      taken[slot] = 0;
      startX[slot] = x;
      startY[slot] = y;
      lastX[slot] = x;
      lastY[slot] = y;
      startT[slot] = time;
      if (role === ROLE.stick) {
        // The base appears under the thumb, kept a radius inside the zone; the output is measured from the thumb.
        const at = ZONE.move * 4;
        const radius = config.stickRadius;
        const x0 = (layout[at] ?? 0) + radius;
        const x1 = (layout[at + 1] ?? 0) - radius;
        const y0 = (layout[at + 2] ?? 0) + radius;
        const y1 = (layout[at + 3] ?? 0) - radius;
        const baseX = x0 <= x1 ? Math.min(x1, Math.max(x0, x)) : (x0 + x1) / 2;
        const baseY = y0 <= y1 ? Math.min(y1, Math.max(y0, y)) : (y0 + y1) / 2;
        stick[2] = x;
        stick[3] = y;
        sink.stickShow(baseX, baseY);
        sink.stickKnob(0, 0);
        sink.axes(0, 0);
      } else if (role === ROLE.fire) {
        // A walking thumb lets go first: moving would cancel the charge the press starts (the sim's rule).
        for (let other = 0; other < SLOTS; other += 1)
          if (ids[other] !== -1 && roles[other] === ROLE.stick) undo(other);
        sink.firePressed(true);
        sink.fire(true);
      } else if (zone === ZONE.cancelHit) {
        // FIRE's finger stops acting without a release (a release would fire); the layer drops the charge.
        const fire = fireSlot();
        if (fire !== -1) roles[fire] = ROLE.ignore;
        sink.firePressed(false);
        sink.cancel();
      } else if (role === ROLE.look) {
        const other = otherLook(slot);
        if (other !== -1 && pair[1] === -1) {
          // A second finger on the free canvas: the two are a pinch or a pan, decided by what moves first.
          pair[0] = PAIR.undecided;
          pair[1] = other;
          pair[2] = slot;
          const distance = spread(other, slot);
          pair[3] = distance;
          pair[4] = distance;
          pair[5] = ((lastX[other] ?? 0) + x) / 2;
          pair[6] = ((lastY[other] ?? 0) + y) / 2;
        } else if (other !== -1) {
          roles[slot] = ROLE.ignore;
        } else if (
          time - (lastTap[0] ?? 0) <= config.doubleTapMs &&
          Math.hypot(x - (lastTap[1] ?? 0), y - (lastTap[2] ?? 0)) <=
            config.doubleTapPx &&
          flags[1] === 1
        ) {
          // The second press of a double tap jumps at once (design section 3 row 5).
          lastTap[0] = Number.NEGATIVE_INFINITY;
          // This press is spent: its lift starts no new double tap.
          taken[slot] = 1;
          sink.jump();
        }
      }
      return zone;
    },
    /**
     * Any held press past the long-press time becomes a long press (the layer calls this from one timer).
     * @param time the current time in ms
     */
    expire: (time: number) => {
      for (let slot = 0; slot < SLOTS; slot += 1) {
        if (
          ids[slot] === -1 ||
          roles[slot] !== ROLE.tap ||
          moved[slot] === 1 ||
          taken[slot] === 1 ||
          time - (startT[slot] ?? 0) < config.longPressMs
        )
          continue;
        taken[slot] = 1;
        sink.longPress(
          zones[slot] as ZoneId,
          startX[slot] ?? 0,
          startY[slot] ?? 0
        );
      }
    },
    /**
     * A finger moved.
     * @param id the pointer id
     * @param x the stage x
     * @param y the stage y
     */
    move: (id: number, x: number, y: number) => {
      const slot = slotOf(id);
      if (slot === -1) return;
      const previousX = lastX[slot] ?? x;
      const previousY = lastY[slot] ?? y;
      lastX[slot] = x;
      lastY[slot] = y;
      if (
        moved[slot] === 0 &&
        Math.hypot(x - (startX[slot] ?? x), y - (startY[slot] ?? y)) >
          config.slop
      )
        moved[slot] = 1;
      const role = roles[slot];
      if (role === ROLE.stick) {
        driveStick(x, y);
        return;
      }
      if (role !== ROLE.look) return;
      if (slot === pair[1] || slot === pair[2]) {
        const a = pair[1] ?? 0;
        const b = pair[2] ?? 0;
        const distance = spread(a, b);
        const centreX = ((lastX[a] ?? 0) + (lastX[b] ?? 0)) / 2;
        const centreY = ((lastY[a] ?? 0) + (lastY[b] ?? 0)) / 2;
        if (pair[0] === PAIR.undecided) {
          const change = Math.abs(distance - (pair[4] ?? 0));
          const travel = Math.hypot(
            centreX - (pair[5] ?? 0),
            centreY - (pair[6] ?? 0)
          );
          if (change >= config.pinchStart) {
            pair[0] = PAIR.pinch;
          } else if (travel >= config.panStart && change < config.panPinchMax) {
            pair[0] = PAIR.pan;
            sink.freeLook(true);
          }
        }
        if (pair[0] === PAIR.pinch) {
          const anchor = pair[3] ?? distance;
          if (anchor > 0 && distance / anchor >= config.pinchStep) {
            pair[3] = anchor * config.pinchStep;
            sink.zoom(1);
          } else if (anchor > 0 && anchor / distance >= config.pinchStep) {
            pair[3] = anchor / config.pinchStep;
            sink.zoom(-1);
          }
        } else if (pair[0] === PAIR.pan) {
          // The pair's centroid moves by half of each finger's step.
          sink.look(
            ((x - previousX) / 2) * config.lookGain,
            ((y - previousY) / 2) * config.lookGain
          );
        }
        return;
      }
      // Nothing until the finger passes the slop; the step that passes it counts.
      if (moved[slot] === 0) return;
      sink.look(
        (x - previousX) * config.lookGain,
        (y - previousY) * config.lookGain
      );
    },
    /** Drops every pointer and everything held (the layer unmounts, a dialog opens, a mouse was paired). */
    reset: () => {
      for (let slot = 0; slot < SLOTS; slot += 1)
        if (ids[slot] !== -1) release(slot);
      lastTap[0] = Number.NEGATIVE_INFINITY;
    },
    /**
     * The layer's state changed: whether FIRE shows, whether this is the client's own active turn (the double tap
     * jumps) and whether the stick may appear (the `touch.stick` lever on the own turn). A stick held when it goes is
     * released.
     * @param fireShown FIRE shows
     * @param ownTurn the double tap jumps
     * @param stickEnabled the stick may appear (default: on the own turn)
     */
    setFlags: (
      fireShown: boolean,
      ownTurn: boolean,
      stickEnabled = ownTurn
    ) => {
      flags[0] = fireShown ? 1 : 0;
      flags[1] = ownTurn ? 1 : 0;
      flags[2] = stickEnabled ? 1 : 0;
      for (let slot = 0; slot < SLOTS; slot += 1) {
        if (ids[slot] === -1) continue;
        if (
          (roles[slot] === ROLE.stick && !stickEnabled) ||
          (roles[slot] === ROLE.fire && !fireShown)
        )
          undo(slot);
      }
    },
    /**
     * A finger lifted or was cancelled.
     * @param id the pointer id
     * @param x the stage x
     * @param y the stage y
     * @param time the time in ms
     * @param cancelled `pointercancel`: no tap, no swipe
     */
    up: (id: number, x: number, y: number, time: number, cancelled = false) => {
      const slot = slotOf(id);
      if (slot === -1) return;
      const role = roles[slot];
      const dx = x - (startX[slot] ?? x);
      const dy = y - (startY[slot] ?? y);
      const travel = Math.hypot(dx, dy);
      const held = time - (startT[slot] ?? time);
      const zone = zones[slot] as ZoneId;
      const wasPaired = slot === pair[1] || slot === pair[2];
      release(slot);
      if (cancelled) return;
      if (role === ROLE.tap && taken[slot] === 0) {
        if (
          zone === ZONE.inventory &&
          Math.abs(dx) >= config.swipePx &&
          Math.abs(dx) > Math.abs(dy)
        )
          sink.swipe(zone, dx > 0 ? 1 : -1);
        else if (travel < config.tapPx)
          sink.tap(zone, startX[slot] ?? x, startY[slot] ?? y);
      } else if (role === ROLE.look && !wasPaired) {
        if (taken[slot] === 0 && travel < config.tapPx && held < config.tapMs) {
          lastTap[0] = time;
          lastTap[1] = x;
          lastTap[2] = y;
        } else {
          lastTap[0] = Number.NEGATIVE_INFINITY;
        }
      }
    }
  };
};

/** A recogniser. */
export type Recognizer = ReturnType<typeof createRecognizer>;
