// spec: docs/specs/ui/gamepad.md#in-match-mapping
// The pad in a match (design section 3): the pad reader's edges and frames become the controls' pad entries, reached
// through the port. The left stick walks (radial dead zone, rescaled, sent on a change of its 1/16 lattice value), the
// right stick aims (dead zone, power curve, a boost after a held full deflection, sent every frame while deflected as
// mouse pixels), RT holds and releases the trigger, and the buttons map to the keyboard's one-shot bindings. Every entry
// gates itself on the `global` hotkey scope in the controls; Start (the Escape menu) is the one control that is not
// gated. B holds precision (port rule, owner 2026-11-28); Home is unmapped. Per poll this is arithmetic and at most one `look` and one `axes` call.
// A button reaches the match only when the `global` scope was the match's at the poll's first edge and still is: the
// mapping hears every edge before the menu's pad navigation (`onEdge` `first`), so A on the Escape menu's resume control
// closes the menu without also jumping, and a button pressed while a menu, dialog or overlay was open sends nothing on
// its release after the close.
import type { PadControls, PadPort } from './pad-port.ts';

import { createRepeat, REPEAT } from './pad-repeat.ts';
import {
  PAD,
  PAD_CONTROLS,
  type PadEdge,
  type PadState,
  type PadTuning
} from './pad-state.ts';

/** A right-stick deflection, after the dead zone, that counts as full (for the aim boost). */
const FULL_DEFLECTION = 0.95;

/** The shot's rumble: the weak and the strong motor (design section 3). */
const RUMBLE_WEAK = 0.5;
const RUMBLE_STRONG = 0.3;

/** What the match mapping reaches besides the port. */
export type PadMatchHost = {
  /** The Escape menu toggle (`ClassicMatchContext.escape`, or the Escape key on a match page alone). */
  readonly escape: () => void;
  /** Opens the chat line (`ChatContainer.openChat`). */
  readonly openChat: (scope: 'all' | 'team') => void;
  /** Whether this client's own turn is active (a shot then rumbles). */
  readonly ownTurn: () => boolean;
  /** The link to the attached controls. */
  readonly port: PadPort;
  /** Rumbles the active pad (`PadEvents.rumble`). */
  readonly rumble: (durationMs: number, weak: number, strong: number) => void;
  /** Whether the `global` hotkey scope is active (no dialog, menu or chat line owns the input). */
  readonly scopeActive: () => boolean;
  /** The page's pad tuning. */
  readonly tuning: PadTuning;
};

/**
 * A stick axis on the 1/16 lattice the controls round to.
 * @param value the axis
 * @returns the rounded axis
 */
const lattice = (value: number) => Math.round(value * 16) / 16 + 0;

/**
 * Creates the match mapping.
 * @param host the port, the menu toggle, the chat and the tuning
 * @returns `edge` and `frame`, for the pad reader's listeners, and `reset`
 */
export const createPadMatch = (host: PadMatchHost) => {
  const { tuning } = host;
  // [x, y] last sent to `axes`; NaN forces the next send.
  const sent = new Float64Array([Number.NaN, Number.NaN]);
  // [time the right stick reached full deflection, NaN when it is not there].
  const full = new Float64Array([Number.NaN]);
  // The D-pad's fine-aim repeat: 0 left, 1 right.
  const fine = createRepeat(2);
  // Per control: 1 while its press reached the match, so only that press's release does.
  const armed = new Uint8Array(PAD_CONTROLS);
  // [the poll's time, 1 when the `global` scope was active at that poll's first edge].
  const poll = new Float64Array([Number.NaN, 0]);

  /**
   * The attached controls.
   * @returns the pad entries, or null
   */
  const controls = (): null | PadControls => host.port.current();

  /**
   * The left stick: walks the bot, sent only when its lattice value changes.
   * @param state the pad state
   * @param pad the controls
   */
  const walk = (state: PadState, pad: PadControls) => {
    const x = state.axes[0] ?? 0;
    const y = state.axes[1] ?? 0;
    const magnitude = Math.hypot(x, y);
    const dead = tuning.moveDeadZone;
    const scale =
      magnitude <= dead
        ? 0
        : Math.min(1, (magnitude - dead) / (1 - dead)) / magnitude;
    const outX = lattice(x * scale);
    const outY = lattice(-y * scale);
    if (outX === sent[0] && outY === sent[1]) return;
    sent[0] = outX;
    sent[1] = outY;
    pad.axes(outX, outY);
  };

  /**
   * The right stick: aims, as mouse pixels for this poll's `dt`.
   * @param state the pad state
   * @param pad the controls
   */
  const aim = (state: PadState, pad: PadControls) => {
    const x = state.axes[2] ?? 0;
    const y = state.axes[3] ?? 0;
    const magnitude = Math.hypot(x, y);
    const dead = tuning.aimDeadZone;
    if (magnitude <= dead) {
      full[0] = Number.NaN;
      return;
    }
    const now = state.time[0] ?? 0;
    const deflection = Math.min(1, (magnitude - dead) / (1 - dead));
    let boost = 1;
    if (deflection >= FULL_DEFLECTION) {
      if (Number.isNaN(full[0])) full[0] = now;
      const held = now - (full[0] ?? now) - tuning.aimBoostDelayMs;
      if (held > 0)
        boost +=
          (tuning.aimBoost - 1) *
          (tuning.aimBoostRampMs > 0
            ? Math.min(1, held / tuning.aimBoostRampMs)
            : 1);
    } else full[0] = Number.NaN;
    const step =
      (tuning.aimSpeed *
        deflection ** tuning.aimCurve *
        boost *
        (state.time[1] ?? 0)) /
      1000 /
      magnitude;
    if (step > 0) pad.look(x * step, y * step * tuning.aimPitchRatio);
  };

  /**
   * The D-pad's left and right: one mouse pixel per press, repeated while held.
   * @param state the pad state
   * @param pad the controls
   */
  const nudge = (state: PadState, pad: PadControls) => {
    const now = state.time[0] ?? 0;
    for (let side = 0; side < 2; side += 1) {
      const step = fine.step(
        side,
        state.held[side === 0 ? PAD.left : PAD.right] === 1,
        now,
        tuning.fineAimDelayMs,
        tuning.fineAimMs
      );
      if (step === REPEAT.press || step === REPEAT.repeat)
        pad.look(side === 0 ? -1 : 1, 0);
    }
  };

  /**
   * One poll's continuous input.
   * @param state the pad state
   */
  const frame = (state: PadState) => {
    const pad = controls();
    // Out of scope or detached the entries drop the call: send again once the match owns the input.
    if (pad === null || !host.scopeActive()) {
      sent[0] = Number.NaN;
      full[0] = Number.NaN;
      fine.clear();
      return;
    }
    walk(state, pad);
    aim(state, pad);
    nudge(state, pad);
  };

  /**
   * One control edge.
   * @param control the control
   * @param edge the edge
   * @param state the pad state (its poll time marks a new poll)
   */
  const edge = (control: number, edge: PadEdge, state: PadState) => {
    if (edge === 'repeat') return;
    const down = edge === 'press';
    if (control === PAD.start) {
      if (down) host.escape();
      return;
    }
    const time = state.time[0] ?? 0;
    if (time !== poll[0]) {
      poll[0] = time;
      poll[1] = host.scopeActive() ? 1 : 0;
    }
    if (down) armed[control] = poll[1] === 1 && host.scopeActive() ? 1 : 0;
    if (armed[control] === 0) return;
    if (!down) armed[control] = 0;
    const pad = controls();
    if (pad === null) return;
    if (control === PAD.rt) {
      const shot = !down && host.scopeActive() && host.ownTurn();
      pad.fire(down);
      if (shot && tuning.rumble)
        host.rumble(tuning.rumbleMs, RUMBLE_WEAK, RUMBLE_STRONG);
      return;
    }
    if (control === PAD.lt) {
      pad.freeLook(down);
      return;
    }
    if (control === PAD.b) {
      pad.precision(down);
      return;
    }
    if (!down) return;
    if (control === PAD.a) pad.jump();
    else if (control === PAD.lb) pad.cycle(-1);
    else if (control === PAD.rb) pad.cycle(1);
    else if (control === PAD.y) pad.toggleFirstPerson();
    else if (control === PAD.x) pad.toggleTrajectory();
    else if (control === PAD.up) pad.zoom(1);
    else if (control === PAD.down) pad.zoom(-1);
    else if (control === PAD.select) pad.togglePlayerList();
    else if (control === PAD.l3) pad.nextBot();
    else if (control === PAD.r3 && host.scopeActive()) host.openChat('all');
  };

  return {
    edge,
    frame,
    /**
     * Forgets what was sent and held (a new controller attached, the pad left): the next poll sends the stick again,
     * and a button held now sends nothing on its release.
     */
    reset: () => {
      sent[0] = Number.NaN;
      full[0] = Number.NaN;
      fine.clear();
      armed.fill(0);
    }
  };
};

/**
 * Attaches the match mapping to the page's pad events while a player's match is mounted.
 * @param events the page's pad events
 * @param events.onConnection subscribes to connects and disconnects
 * @param events.onEdge subscribes to the edges
 * @param events.onFrame subscribes to the frames
 * @param events.setInMatch marks the match as the pad's owner
 * @param host what the mapping reaches
 * @returns the function that detaches it
 */
export const attachPadMatch = (
  events: {
    readonly onConnection: (
      listener: (connected: boolean) => void
    ) => () => void;
    readonly onEdge: (
      listener: (control: number, edge: PadEdge, state: PadState) => void,
      options?: { readonly first?: boolean }
    ) => () => void;
    readonly onFrame: (listener: (state: PadState) => void) => () => void;
    readonly setInMatch: (on: boolean) => void;
  },
  host: PadMatchHost
) => {
  const mapping = createPadMatch(host);
  events.setInMatch(true);
  // First: the mapping reads the scope before a menu's pad navigation acts on the same press.
  const stopEdge = events.onEdge(mapping.edge, { first: true });
  const stopFrame = events.onFrame(mapping.frame);
  const stopConnection = events.onConnection((connected) => {
    if (connected) return;
    // spec: docs/specs/ui/gamepad.md#in-match-mapping
    // The pad left: whatever it held is released (a held RT fires, as a lost mouse button does).
    host.port.current()?.reset();
    mapping.reset();
  });
  const stopPort = host.port.subscribe(mapping.reset);
  return () => {
    stopEdge();
    stopFrame();
    stopConnection();
    stopPort();
    host.port.current()?.reset();
    events.setInMatch(false);
  };
};
