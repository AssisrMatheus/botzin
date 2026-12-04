// The original's in-match controls as shell I/O (T-140). Sources: `work/scripts/decompiled/base/client/default.bind.cs`
// (`moveMap.bind` lines 580-619, the handler functions above them) and, for how script variables become a `Move`,
// stock `GameConnection::getNextMove` (`vendor/tge14/.../gameConnectionMoves.cc:183-208`; HYPOTHESIS that Botzin's
// binary matches stock, `docs/research/controls.md`). This module only maps devices to input values and quantises
// them like `Move::clamp` does before the send; every rule (turn gate, pitch limits, jump, trigger) stays in the Rust
// sim (INV-STRUCTURE-005, INV-NET-008).
import { getHotkeyManager } from '@tanstack/hotkeys';

import type { PadControls } from '../../shell/input/pad-port.ts';
import type { TouchControls } from '../../shell/touch/touch-port.ts';
import type { ClientInput } from './sim/tick-inputs.ts';

import { devicePreferences } from '../../engine/device-preferences.ts';
import {
  appHotkeys,
  type CommandId
} from '../../shell/shortcuts/app-hotkeys.ts';
import { useHotkey } from '../../shell/shortcuts/bindings.ts';
import { toggleFullscreen } from '../../shell/shortcuts/global-commands.ts';
import { createTouchpadWheel } from './touchpad.ts';

/** The input fields a device produces; the client id is added per client. */
export type ControlSample = Omit<ClientInput, 'clientId'>;

/** Camera and HUD toggles the bindings drive; none of them is a sim input. */
export type ViewState = {
  /** `blimp` hold (`setCameraBlimp`, mouse button 2 or `q`). */
  readonly blimp: boolean;
  /** `setFirstPerson` hold (mouse button 1 or `e`). */
  readonly firstPerson: boolean;
  /** `$pref::Player::CurrentFOV`, changed by `toggleZoomFOV` (`r`). */
  readonly fov: number;
  /** `toggleFreeLook` hold (`z`). */
  readonly freeLook: boolean;
  /** `togglePlayerList` UI state (`F2`). `tab` is `tabPlayers`, a sim command, not UI. */
  readonly playerList: boolean;
  /** `$pref::TrajectoryMode` 0..2, `toggleTrajectoryHud` (`t`). */
  readonly trajectoryMode: 0 | 1 | 2;
};

/** `Move::clamp` axis packing: 5 bits, `(x + 1) * 16` truncated (`docs/research/move-clamp.md`). */
export const quantiseAxis = (value: number) => {
  if (Number.isNaN(value)) {
    return 0;
  }
  const packed = Math.trunc((Math.min(1, Math.max(-1, value)) + 1) * 16);

  return Math.fround((packed - 16) / 16) + 0;
};

/** `Move::clamp` angle packing: low 16 bits of `trunc(angle * 10430.378350470453)`, signed (`move-clamp.md`). */
export const quantiseAngle = (value: number) => {
  const scaled = Math.trunc(value * 10_430.378_350_470_453);
  if (!Number.isFinite(scaled) || Math.abs(scaled) >= 2 ** 31) {
    return 0;
  }
  const signed = ((scaled & 0xff_ff) << 16) >> 16;

  return Math.fround(signed * 0.000_095_873_799_242_852_57) + 0;
};

/** The preferences the bindings read. */
export type ControlPrefs = {
  readonly defaultFov: number;
  readonly keyboardTurnSpeed: number;
  readonly mouseSensitivity: number;
};

/** `defaults.cs:25-26,10`. */
export const defaultControlPrefs: ControlPrefs = {
  defaultFov: 90,
  keyboardTurnSpeed: 0.1,
  mouseSensitivity: 1
};

/** Which `KeyboardEvent.code` triggers which `keyboard` binding of `default.bind.cs:580-619`. */
const trayCodes = [
  'Digit1',
  'Digit2',
  'Digit3',
  'Digit4',
  'Digit5',
  'Digit6',
  'Digit7',
  'Digit8',
  'Digit9',
  'Digit0'
];

/** `equipSlot` value that is the `TabPlayers` command, not a tray slot (`TAB_PLAYERS_SLOT` in `packages/sim/src/players.rs`). */
export const tabPlayersSlot = 255;

/**
 * `equipSlot` base of `commandToServer('playGr', "<nn>")` (`GESTURE_SLOT_BASE` in `packages/sim/src/players.rs`): gesture
 * `n` (1 to 10) travels as `gestureSlotBase + n`. The shortcut profile dispatches the original gesture commands directly. The browser also supports
 * the chat aliases `/1`..`/10` (T-181), which call `gesture`.
 */
export const gestureSlotBase = 234;

/**
 * The first-person rungs of the touch zoom ladder as divisors of the default FOV: the `r` cycle's values (90, 45, 18, 9,
 * 4.5 at the default 90; `toggleZoomFOV`, `default.bind.cs:310-325`).
 */
const TOUCH_ZOOM = [1, 2, 5, 10, 20] as const;

/** The trigger's holder bits: the mouse button, the touch layer's FIRE and the pad's RT. */
const MOUSE_TRIGGER = 1;
const TOUCH_TRIGGER = 2;
const PAD_TRIGGER = 4;

/**
 * The precision holders' bits (owner, 2026-11-28): the keyboard binding, the mouse's back and forward buttons and the
 * pad's B. Precision is on while any bit is set, so one device letting go never releases another's hold.
 * spec: docs/specs/game/scenes/match.md#precision
 */
const PRECISION_KEY = 1;
const PRECISION_BACK = 2;
const PRECISION_FORWARD = 4;
const PRECISION_PAD = 8;

/** The free-look latch of each device entry set. */
const TOUCH_LATCH = 0;
const PAD_LATCH = 1;

/**
 * A stick axis on the 1/16 lattice of `Move::clamp`, rounded to the nearest step and clamped to -1..1.
 * @param value the axis
 * @returns the rounded axis; NaN gives 0
 */
const roundAxis = (value: number) =>
  Number.isFinite(value)
    ? Math.round(Math.min(1, Math.max(-1, value)) * 16) / 16 + 0
    : 0;

/**
 * Whether the match's hotkeys may act: no dialog, menu or chat field owns the input.
 * @returns whether the `global` scope is active
 */
const scopeActive = () => getHotkeyManager().isScopeActive('global');

/** The physical key code; synthetic events (remote automation) may leave it empty, so the key text stands in. */
const codeOf = (event: KeyboardEvent) => {
  if (event.code) {
    return event.code;
  }
  if (/^[a-z]$/iu.test(event.key)) {
    return `Key${event.key.toUpperCase()}`;
  }
  if (/^\d$/u.test(event.key)) {
    return `Digit${event.key}`;
  }

  return event.key === ' ' ? 'Space' : event.key;
};

/** Creates the controller for one keyboard and mouse. */
export const createControls = ({
  mouseSensitivity,
  prefs = defaultControlPrefs,
  tray,
  trayCount = 1
}: {
  readonly mouseSensitivity?: number;
  readonly prefs?: ControlPrefs;
  readonly tray?: () => readonly { readonly mounted: boolean }[];
  /** Number of tray entries `changeWeapon` cycles (`ClientInv.getCount()`). */
  readonly trayCount?: number;
} = {}) => {
  // Script globals, same names as `default.bind.cs`.
  let left = 0;
  let right = 0;
  let forward = 0;
  let backward = 0;
  // The doubles live in a typed-array cell: a captured `let` holding a double is a new heap number per write (T-331).
  // Slot 0 is the accumulated yaw, 1 the pitch, 2 the field of view.
  const cell = new Float64Array([0, 0, prefs.defaultFov]);
  // The rendered horizontal FOV changes per frame while zooming.
  const cameraFov = new Float64Array(1);
  let jumpCount = 0;
  let prevJumpCount = 0;
  let fireCount = 0;
  let prevFireCount = 0;
  let firstPerson = false;
  let blimp = false;
  let freeLook = false;
  let trajectoryMode: 0 | 1 | 2 = 0;
  // `PlayGui::onWake` pushes `PlayerListGui` (`playGui.cs:31`): the list starts open.
  let playerList = true;
  let mounted = 0;
  let sampledMount = 0;
  let pendingEquip: null | number = null;
  // The touch layer's and the pad's analog sticks (x right, y forward), each already on the 1/16 lattice; both are
  // added to the keys in `sample`.
  // spec: docs/specs/ui/touch.md#the-controls-seam
  // spec: docs/specs/ui/gamepad.md#the-pad-seam
  const touchAxes = new Float64Array(2);
  const padAxes = new Float64Array(2);
  // Who holds the trigger, one bit per device (mouse, touch, pad): the count moves only when the first holder presses
  // or the last one releases, so two devices on one trigger never desync its parity.
  let fireHolders = 0;
  // Whether free look is held by a device's latch (touch: two fingers; pad: LT), so its reset releases only that.
  const freeLatch = new Uint8Array(2);
  // The touch scope (FIRE held aims down the sight, as the held `E`): [0] held, [1] and [2] the first-person and blimp
  // latches it replaced, restored when it lets go.
  // spec: docs/specs/ui/touch.md#gestures
  const scopeLatch = new Uint8Array(3);
  // Who holds precision, one bit per device binding (`PRECISION_*`).
  let precisionHolders = 0;

  /** Plays gesture `n` (1 to 10): `commandToServer('playGr', n)` (`game.cs:1175`); other numbers are ignored. */
  const gesture = (n: number) => {
    if (Number.isInteger(n) && n >= 1 && n <= 10) {
      pendingEquip = gestureSlotBase + n;
    }
  };

  /** `getTriggerValue` rule of `getNextMove`: odd count is held, an even change after an even count is a tap. */
  const trigger = (count: number, previous: number) =>
    (count & 1) === 1 || ((previous & 1) === 0 && previous !== count);

  /**
   * `getMouseAdjustAmount`. `$cameraFov` is the FOV last given to `setFov`: the zoomed `CurrentFOV` while first person
   * is held, else the default (`setFirstPerson`, `default.bind.cs:253-264`; `toggleZoomFOV` only calls `setFov` in
   * first person, `:310-325`). While precision is held the amount also takes the player's Precision share (port rule,
   * owner 2026-11-28); `scaled` is false for the touch layer's look, which never takes it.
   * spec: docs/specs/game/scenes/match.md#precision
   */
  const mouseAmount = (value: number, scaled = true) =>
    value *
    (scaled && precisionHolders !== 0
      ? devicePreferences().precision / 100
      : 1) *
    (((cameraFov[0] ?? 0) > 0
      ? (cameraFov[0] ?? 0)
      : firstPerson
        ? (cell[2] ?? 0)
        : prefs.defaultFov) /
      90) *
    (firstPerson ? 0.002 : 0.005) *
    (mouseSensitivity ?? devicePreferences().sensitivity / 100);

  /** `equipItem(slot)` (`default.bind.cs` `bindCmd` 1..0). */
  const equip = (slot: number) => {
    cell[2] = prefs.defaultFov;
    mounted = slot;
    pendingEquip = slot;
  };

  /** `changeWeapon(%val)` wrap rule (`default.bind.cs` `changeWeapon`). */
  const changeWeapon = (delta: number) => {
    const entries = tray?.();
    const index = entries?.findIndex((entry) => entry.mounted) ?? mounted;
    const count = entries?.length ?? trayCount;
    equip(
      index < 0 || count === 0
        ? 0
        : (index + (delta > 0 ? 1 : -1) + count) % count
    );
  };

  /** Key handler; returns true when the binding consumed the key. */
  const key = (code: string, down: boolean, ctrl = false) => {
    const value = down ? 1 : 0;
    switch (code) {
      case 'F2':
        // `togglePlayerList` (`default.bind.cs:42,596`): a toggle on the press.
        if (down) {
          playerList = !playerList;
        }
        return true;
      case 'KeyA':
        left = value;
        return true;
      case 'KeyD':
        right = value;
        return true;
      case 'KeyE':
        firstPerson = down;
        return true;
      case 'KeyQ':
        blimp = down;
        return true;
      case 'KeyR':
        if (down) {
          const zoom = cell[2] ?? 0;
          const halved =
            zoom === prefs.defaultFov / 2 ? prefs.defaultFov / 5 : zoom / 2;

          cell[2] = halved < 4 ? prefs.defaultFov : halved;
        }
        return true;
      case 'KeyS':
        backward = value;
        return true;
      case 'KeyT':
        if (down) {
          trajectoryMode = ((trajectoryMode + 1) % 3) as 0 | 1 | 2;
        }
        return true;
      case 'KeyW':
        forward = value;
        return true;
      case 'KeyZ':
        freeLook = down;
        return true;
      case 'precision':
        holdPrecision(PRECISION_KEY, down);
        return true;
      case 'Space':
        jumpCount += 1;
        return true;
      case 'Tab':
        // `tabPlayers` (`default.bind.cs:54,597`): `commandToServer('TabPlayers')` on the press. The input wire has one
        // command byte per tick, so the command travels as the reserved slot 255 (`packages/sim/src/players.rs`).
        if (down) {
          pendingEquip = tabPlayersSlot;
        }
        return true;
      default: {
        const slot = trayCodes.indexOf(code);
        if (slot < 0) {
          return false;
        }
        // Modified shortcuts dispatch separately through the profile and must never equip a slot.
        if (ctrl) {
          return false;
        }
        if (down) {
          equip(slot);
        }
        return true;
      }
    }
  };

  /**
   * Holds or releases the trigger for one device. The count changes only when the trigger as a whole changes (the
   * first holder presses, the last one releases), so it stays odd exactly while some device holds it.
   * @param holder the device's bit
   * @param down held
   */
  const holdTrigger = (holder: number, down: boolean) => {
    const before = fireHolders !== 0;
    fireHolders = down ? fireHolders | holder : fireHolders & ~holder;
    if (before !== (fireHolders !== 0)) fireCount += 1;
  };

  /**
   * Holds or releases precision for one device binding (owner, 2026-11-28).
   * @param holder the binding's bit
   * @param down held
   */
  const holdPrecision = (holder: number, down: boolean) => {
    precisionHolders = down
      ? precisionHolders | holder
      : precisionHolders & ~holder;
  };

  /**
   * Mouse buttons: 0 trigger, 1 first person, 2 blimp (`default.bind.cs:587-589`); 3 and 4, the back and forward side
   * buttons, hold precision (port rule, owner 2026-11-28).
   */
  const button = (index: number, down: boolean) => {
    if (index === 0) {
      holdTrigger(MOUSE_TRIGGER, down);
    } else if (index === 1) {
      firstPerson = down;
    } else if (index === 2) {
      blimp = down;
    } else if (index === 3) {
      holdPrecision(PRECISION_BACK, down);
    } else if (index === 4) {
      holdPrecision(PRECISION_FORWARD, down);
    }
  };

  /**
   * Relative mouse motion (`yaw`, `pitch`: accumulate until the next move is built).
   * @param dx right
   * @param dy down
   * @param scaled whether the precision share applies; the touch layer passes false
   */
  const mouseMove = (dx: number, dy: number, scaled = true) => {
    cell[0] = (cell[0] ?? 0) + mouseAmount(dx, scaled);
    cell[1] = (cell[1] ?? 0) + mouseAmount(dy, scaled);
  };

  /** Wheel (`mouse zaxis` -> `changeWeapon`); the DOM sign is inverted (wheel up is negative `deltaY`). */
  const wheel = (deltaY: number) => {
    if (deltaY !== 0) {
      changeWeapon(deltaY < 0 ? 1 : -1);
    }
  };

  /** The sample and the view, one object each, rewritten by every call (the callers read them at once). */
  const sampled = {
    axes: [0, 0, 0] as [number, number, number],
    equipSlot: null as null | number,
    fire: false,
    firstPerson: false,
    freeLook: false,
    jump: false,
    pitch: 0,
    yaw: 0
  };
  const shown = {
    blimp: false,
    firstPerson: false,
    fov: 0,
    freeLook: false,
    playerList: true,
    trajectoryMode: 0 as 0 | 1 | 2
  };

  /** Reads the next Move's angles without consuming any input (owner, 2026-12-04). */
  const pending = { pitch: 0, yaw: 0 };
  /** Returns the angles the next tick would sample. */
  const pendingLook = () => {
    pending.yaw = quantiseAngle(cell[0] ?? 0);
    pending.pitch = quantiseAngle(cell[1] ?? 0);
    return pending;
  };

  /** Builds the next move like `getNextMove` and clears the accumulators it clears. */
  const sample = (): ControlSample => {
    sampled.axes[0] = quantiseAxis(
      right - left + (touchAxes[0] ?? 0) + (padAxes[0] ?? 0)
    );
    sampled.axes[1] = quantiseAxis(
      forward - backward + (touchAxes[1] ?? 0) + (padAxes[1] ?? 0)
    );
    sampled.axes[2] = 0;
    sampled.yaw = quantiseAngle(cell[0] ?? 0);
    sampled.pitch = quantiseAngle(cell[1] ?? 0);
    cell[0] = 0;
    cell[1] = 0;
    sampled.firstPerson = firstPerson;
    sampled.freeLook = freeLook;
    sampled.jump = trigger(jumpCount, prevJumpCount);
    sampled.fire = trigger(fireCount, prevFireCount);
    prevJumpCount = jumpCount;
    prevFireCount = fireCount;
    sampledMount = mounted;
    sampled.equipSlot = pendingEquip;
    pendingEquip = null;

    return sampled;
  };

  /** The camera and HUD toggles. */
  const view = (): ViewState => {
    shown.blimp = blimp;
    shown.firstPerson = firstPerson;
    shown.fov = cell[2] ?? 0;
    shown.freeLook = freeLook;
    shown.playerList = playerList;
    shown.trajectoryMode = trajectoryMode;

    return shown;
  };

  /**
   * Clears a device's stick and free-look latch.
   * @param axes the device's stick
   * @param latch the device's free-look latch index
   */
  const releaseDevice = (axes: Float64Array, latch: number) => {
    axes[0] = 0;
    axes[1] = 0;
    if (freeLatch[latch] === 1) {
      freeLatch[latch] = 0;
      freeLook = false;
    }
  };

  /** Clears what the touch layer and the pad hold: their sticks and free-look latches (not the trigger). */
  const releaseDevices = () => {
    releaseDevice(touchAxes, TOUCH_LATCH);
    releaseDevice(padAxes, PAD_LATCH);
  };

  /**
   * The rung of the touch zoom ladder the camera is on: 0 blimp, 1 third person, 2.. first person at `TOUCH_ZOOM[n - 2]`
   * of the default FOV.
   * @returns the rung
   */
  const zoomRung = () => {
    if (blimp) return 0;
    if (!firstPerson) return 1;
    const fov = cell[2] ?? 0;
    const step = TOUCH_ZOOM.findIndex(
      (divisor) => prefs.defaultFov / divisor === fov
    );
    return 2 + Math.max(0, step);
  };

  /**
   * One rung of the zoom ladder (the touch pinch, the touchpad pinch). The camera latches stay until the next rung or
   * a reset.
   * @param direction toward the scope (1) or the map (-1); it stops at both ends
   */
  const zoomStep = (direction: -1 | 1) => {
    const rung = Math.min(
      TOUCH_ZOOM.length + 1,
      Math.max(0, zoomRung() + direction)
    );
    blimp = rung === 0;
    firstPerson = rung >= 2;
    if (rung >= 2) cell[2] = prefs.defaultFov / (TOUCH_ZOOM[rung - 2] ?? 1);
  };

  /**
   * The device-neutral entries of one device (touch design section 8, gamepad design section 3). Unlike `key`, `button`
   * and `mouseMove` they gate themselves on the `global` hotkey scope, as the DOM handlers of `attach` do, so nothing
   * moves the bot while a dialog or the Escape menu owns the input; `reset` and the scope subscription clear what they
   * hold.
   * @param axes the device's own stick, added to the keys in `sample`
   * @param holder the device's trigger bit
   * @param latch the device's free-look latch index
   * @param touchLook whether this is the touch layer, whose look never takes the precision share
   * @returns the entries
   */
  const deviceEntries = (
    axes: Float64Array,
    holder: number,
    latch: number,
    touchLook: boolean
  ): TouchControls => ({
    /**
     * The stick: `x` right, `y` forward, each rounded to the 1/16 lattice here (the packing truncates, so -0.03 would
     * otherwise become -1/16 while +0.03 becomes 0).
     * @param x right, -1 to 1
     * @param y forward, -1 to 1
     */
    axes: (x: number, y: number) => {
      if (!scopeActive()) return;
      axes[0] = roundAxis(x);
      axes[1] = roundAxis(y);
    },
    /**
     * Cycles the tray like the wheel (`changeWeapon`).
     * @param direction next (1) or previous (-1)
     */
    cycle: (direction: -1 | 1) => {
      if (scopeActive()) changeWeapon(direction);
    },
    /**
     * Equips a tray slot (`equipItem`, the digit bindings).
     * @param slot 0 to 9
     */
    equip: (slot: number) => {
      if (scopeActive() && Number.isInteger(slot) && slot >= 0 && slot <= 9)
        equip(slot);
    },
    /**
     * Holds or releases the trigger. Only a change of the trigger as a whole counts, so a second press never toggles
     * the count's parity (the trigger is held while the count is odd).
     * @param down held
     */
    fire: (down: boolean) => {
      if (!scopeActive()) return;
      holdTrigger(holder, down);
    },
    /**
     * Holds or releases free look (`toggleFreeLook`, `z`).
     * @param on held
     */
    freeLook: (on: boolean) => {
      if (!scopeActive() && on) return;
      freeLatch[latch] = on ? 1 : 0;
      freeLook = on;
    },
    /** One jump: a press and a release in one move, like a tapped space bar. */
    jump: () => {
      if (scopeActive()) jumpCount += 2;
    },
    /**
     * Turns and pitches by a drag already scaled to mouse pixels (`getMouseAdjustAmount`).
     * @param dx right
     * @param dy down
     */
    look: (dx: number, dy: number) => {
      if (scopeActive()) mouseMove(dx, dy, !touchLook);
    },
    /** `tabPlayers` (`Tab`): hands the camera to the next bot. */
    nextBot: () => {
      if (scopeActive()) pendingEquip = tabPlayersSlot;
    },
    /** Releases everything the device holds, the trigger included (a charge then fires, as a lost mouse button). */
    reset: () => {
      releaseDevice(axes, latch);
      holdTrigger(holder, false);
      scopeLatch[0] = 0;
      blimp = false;
      firstPerson = false;
    },
    /**
     * Holds or lets go of the first-person scope, as the held `E` (`setFirstPerson`, `default.bind.cs:253-264`); letting
     * go restores the first-person and blimp latches it replaced.
     * @param on held
     */
    scope: (on: boolean) => {
      if (on === (scopeLatch[0] === 1) || (on && !scopeActive())) return;
      if (on) {
        scopeLatch[0] = 1;
        scopeLatch[1] = firstPerson ? 1 : 0;
        scopeLatch[2] = blimp ? 1 : 0;
        firstPerson = true;
        blimp = false;
      } else {
        scopeLatch[0] = 0;
        firstPerson = scopeLatch[1] === 1;
        blimp = scopeLatch[2] === 1;
      }
    },
    /**
     * Sets the player list open or closed: a touch-only device starts it closed (design section 10, OPEN 2).
     * @param open whether the list shows
     */
    setPlayerList: (open: boolean) => {
      playerList = open;
    },
    /** `togglePlayerList` (`F2`), from a tap on the Score or TeamBalance bar or the open list. */
    togglePlayerList: () => {
      if (scopeActive()) key('F2', true);
    },
    /** `toggleTrajectoryHud` (`t`), from a tap on the aim readout. */
    toggleTrajectory: () => {
      if (scopeActive()) key('KeyT', true);
    },
    /**
     * One rung of the zoom ladder: blimp, third person, first person at 90, 45, 18, 9 and 4.5. Toward the scope (1) or
     * toward the map (-1); it stops at both ends. The camera latches stay until the next rung or a reset.
     * @param direction toward the scope (1) or the map (-1)
     */
    zoom: (direction: -1 | 1) => {
      if (scopeActive()) zoomStep(direction);
    }
  });

  // spec: docs/specs/ui/touch.md#the-controls-seam
  const touch = deviceEntries(touchAxes, TOUCH_TRIGGER, TOUCH_LATCH, true);

  // spec: docs/specs/ui/gamepad.md#the-pad-seam
  const padEntries = deviceEntries(padAxes, PAD_TRIGGER, PAD_LATCH, false);
  const pad: PadControls = {
    ...padEntries,
    /**
     * Holds or releases precision (B, owner 2026-11-28).
     * @param down held
     */
    precision: (down: boolean) => {
      if (!down || scopeActive()) holdPrecision(PRECISION_PAD, down);
    },
    /** Releases what the pad holds, its precision included. */
    reset: () => {
      padEntries.reset();
      holdPrecision(PRECISION_PAD, false);
    },
    /** `Y`: third person, or first person at the default FOV (the `e` hold as a toggle). */
    toggleFirstPerson: () => {
      if (!scopeActive()) return;
      if (firstPerson) {
        firstPerson = false;
        return;
      }
      blimp = false;
      firstPerson = true;
      cell[2] = prefs.defaultFov;
    }
  };

  /**
   * Wires DOM events; returns the detach function. The browser's wheel and key defaults are suppressed when bound.
   * With `pointer`, a click on it requests pointer lock, so the mouse keeps turning at the screen edge, and Escape
   * releases it (T-151). The lock is the browser's: `movementX` and `movementY` keep arriving while it is held. A
   * laptop touchpad's swipe and pinch arrive as `wheel` events and are told from a notch by `touchpad.ts`.
   */
  const attach = (
    target: HTMLElement | Window = window,
    pointer?: HTMLElement
  ) => {
    /**
     * Legacy automation sends a code alone to the window. Deliver that edge from the focused
     * element, as a keyboard would, so command matching sees the key and its normal propagation path.
     */
    const completeKey = (event: Event) => {
      const input = event as KeyboardEvent;
      if (input.isTrusted || input.key !== '' || !input.code) return;
      const code = input.code;
      const logical =
        code === 'Space'
          ? ' '
          : code.replace(/^Key(?=[A-Z]$)|^Digit(?=\d$)/u, '');
      const keyName = /^Key[A-Z]$/u.test(code)
        ? logical.toLowerCase()
        : logical;
      const origin = document.activeElement ?? document.body;
      event.stopImmediatePropagation();
      origin.dispatchEvent(
        new KeyboardEvent(input.type, {
          altKey: input.altKey,
          bubbles: true,
          cancelable: true,
          code,
          ctrlKey: input.ctrlKey,
          key: keyName,
          metaKey: input.metaKey,
          repeat: input.repeat,
          shiftKey: input.shiftKey
        })
      );
    };
    target.addEventListener('keydown', completeKey, true);
    target.addEventListener('keyup', completeKey, true);
    const held = new Map<string, string>();
    const buttons = new Set<number>();
    const manager = getHotkeyManager();
    const stops: (() => void)[] = [];
    for (const id of Object.keys(appHotkeys) as CommandId[]) {
      if (
        [
          'Escape',
          'F1',
          'F9',
          'KeyU',
          'KeyY',
          'PageDown',
          'PageUp',
          'sheetTop'
        ].includes(id)
      )
        continue;
      stops.push(
        useHotkey(
          id,
          (event) => {
            if (id === 'fullscreen') {
              toggleFullscreen();
            } else if (id.startsWith('gesture')) {
              gesture(Number(id.slice(7)) || 10);
            } else if (!held.has(codeOf(event))) {
              key(id, true);
              held.set(codeOf(event), id);
            }
          },
          target,
          id === 'fullscreen' ? 'keyup' : 'keydown'
        )
      );
    }
    /** Release the action started by this physical key even if modifiers or focus changed. */
    const onRelease = (event: Event) => {
      const code = codeOf(event as KeyboardEvent);
      const action = held.get(code);
      if (action !== undefined) {
        held.delete(code);
        key(action, false);
      }
    };
    /** A lost keyup or opening a modal must never leave movement or a trigger held. */
    const reset = () => {
      for (const action of held.values()) key(action, false);
      held.clear();
      buttons.clear();
      mounted = sampledMount;
      pendingEquip = null;
      prevJumpCount = jumpCount;
      fireCount = 0;
      prevFireCount = 0;
      fireHolders = 0;
      precisionHolders = 0;
      blimp = false;
      firstPerson = false;
      cell[0] = 0;
      cell[1] = 0;
      releaseDevices();
    };
    const scope = manager.scopes.subscribe(() => {
      if (!manager.isScopeActive('global')) reset();
    });
    /** Escape releases pointer lock before the menu opens on release. */
    const onEscape = (event: Event) => {
      if (
        (event as KeyboardEvent).code === 'Escape' &&
        document.pointerLockElement != null
      )
        document.exitPointerLock();
    };
    /** The relative mouse motion handler. */
    const onMove = (event: Event) => {
      const mouse = event as MouseEvent;
      if (!manager.isScopeActive('global')) return;
      mouseMove(mouse.movementX, mouse.movementY);
    };
    /** The mouse button handler. */
    const onButton = (event: Event) => {
      const mouse = event as MouseEvent;
      // The back and forward side buttons hold precision, so the browser must not navigate on them.
      if (mouse.button === 3 || mouse.button === 4) {
        if (manager.isScopeActive('global')) event.preventDefault();
      }
      if (
        !manager.isScopeActive('global') ||
        (pointer && mouse.target !== pointer && event.type === 'mousedown')
      )
        return;
      const down = event.type === 'mousedown';
      if (down) {
        if (buttons.has(mouse.button)) return;
        if (
          pointer &&
          document.pointerLockElement !== pointer &&
          typeof pointer.requestPointerLock === 'function'
        ) {
          void Promise.resolve(pointer.requestPointerLock()).catch(() => 0);
          if (mouse.button === 0) return;
        }
        buttons.add(mouse.button);
      } else if (!buttons.delete(mouse.button)) {
        return;
      }
      // Torque Win32 winWindow.cc:760-776 numbers right before middle; DOM numbers middle before right.
      const torqueButton =
        mouse.button === 2 ? 1 : mouse.button === 1 ? 2 : mouse.button;
      button(torqueButton, down);
    };
    /** Firefox navigates on the side buttons' `auxclick`, which only its own cancel stops. */
    const onAuxClick = (event: Event) => {
      const mouse = event as MouseEvent;
      if (
        (mouse.button === 3 || mouse.button === 4) &&
        manager.isScopeActive('global')
      )
        event.preventDefault();
    };
    const touchpad = createTouchpadWheel();
    /**
     * The wheel handler: a notch cycles the tray; a touchpad's two-finger swipe turns the camera by its raw deltas, as
     * the same pixels of mouse motion would, and its pinch walks the zoom ladder instead of zooming the page.
     * spec: docs/specs/ui/touch.md#laptop-touchpads
     */
    const onWheel = (event: Event) => {
      if (!manager.isScopeActive('global')) return;
      const input = event as WheelEvent;
      // `classify` reads `deltaMode` before the deltas (Firefox's line-mode rule).
      const kind = touchpad.classify(input);
      if (kind === 'notch') {
        wheel(input.deltaY);
        return;
      }
      event.preventDefault();
      if (kind === 'pan') {
        mouseMove(input.deltaX, input.deltaY);
        return;
      }
      const step = touchpad.pinch(input.deltaY);
      if (step !== 0) zoomStep(step);
    };
    /** The right button holds first person without opening the browser menu. */
    const onContextMenu = (event: Event) => {
      event.preventDefault();
    };
    pointer?.addEventListener('contextmenu', onContextMenu);
    target.addEventListener('keydown', onEscape);
    target.addEventListener('blur', reset);
    target.addEventListener('keyup', onRelease, true);
    target.addEventListener('mousemove', onMove);
    target.addEventListener('mousedown', onButton);
    target.addEventListener('mouseup', onButton);
    target.addEventListener('auxclick', onAuxClick);
    // Not passive: a touchpad's swipe and pinch refuse the page's scroll and zoom.
    target.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      pointer?.removeEventListener('contextmenu', onContextMenu);
      target.removeEventListener('keydown', completeKey, true);
      target.removeEventListener('keyup', completeKey, true);
      target.removeEventListener('keydown', onEscape);
      target.removeEventListener('blur', reset);
      for (const stop of stops) stop();
      scope.unsubscribe();
      reset();
      target.removeEventListener('keyup', onRelease, true);
      target.removeEventListener('mousemove', onMove);
      target.removeEventListener('mousedown', onButton);
      target.removeEventListener('mouseup', onButton);
      target.removeEventListener('auxclick', onAuxClick);
      target.removeEventListener('wheel', onWheel);
    };
  };

  return {
    attach,
    button,
    gesture,
    key,
    mouseMove,
    pad,
    pendingLook,
    sample,
    /** Supplies the actual horizontal FOV while the camera zoom interpolates. */
    setCameraFov: (degrees: number) => {
      cameraFov[0] = degrees;
    },
    touch,
    view,
    wheel
  };
};
