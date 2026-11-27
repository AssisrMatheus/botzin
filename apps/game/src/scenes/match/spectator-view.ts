// spec: docs/specs/networking/classic-directory.md#live-spectators
// A live spectator's own view controls: a free camera on `C` and the local trajectory preview on `T`. Both are local to
// the spectator's page; neither touches the simulation, the players' inputs or the transport. The preview is on by
// default and ignores the room's difficulty ceiling (the original draws it only up to `TrajectoryHud.maxpercent`, which a
// hard room lowers; a spectator has no turn to protect), so a hard room still shows the whole path.
import type { PerspectiveCamera } from 'three/webgpu';

import { getHotkeyManager } from '@tanstack/hotkeys';

/** What a spectator's HUD shows of the view controls. */
export type SpectatorView = {
  /** The free camera replaces the match camera. */
  readonly freeCamera: boolean;
  /** The trajectory preview is drawn (on by default). */
  readonly trajectory: boolean;
};

/** The keys, by `KeyboardEvent.code`; the HUD names them through its translations. */
export const SPECTATOR_KEYS = {
  backward: 'KeyS',
  boost: 'ShiftLeft',
  down: 'KeyQ',
  forward: 'KeyW',
  freeCamera: 'KeyC',
  left: 'KeyA',
  lookDown: 'ArrowDown',
  lookLeft: 'ArrowLeft',
  lookRight: 'ArrowRight',
  lookUp: 'ArrowUp',
  right: 'KeyD',
  trajectory: 'KeyT',
  up: 'KeyE'
} as const;

/** World units per second of the free camera, and the factor while `boost` is held. */
export const FREE_SPEED = 40;
export const FREE_BOOST = 4;
/** Radians per second of the arrow-key look, and per pixel of a mouse drag. */
export const FREE_LOOK_RATE = 1.6;
export const FREE_DRAG_RATE = 0.004;
/** The longest step one frame may integrate, seconds (a hidden tab must not fling the camera). */
export const FREE_MAX_STEP = 0.1;
/** The pitch limit, just short of straight up. */
export const FREE_PITCH_LIMIT = 1.5;

/** The free camera's pose in scene space: yaw about +Y (0 faces -Z), then pitch up. */
export type FreePose = {
  pitch: number;
  x: number;
  y: number;
  yaw: number;
  z: number;
};

/** The held keys the step reads. */
export type HeldKeys = ReadonlySet<string>;

/**
 * Moves and turns the pose by `seconds` of the held keys, in place: W/S along the view, A/D sideways, E/Q up and down
 * in the world, the arrows turn, Shift multiplies the speed.
 */
export const stepFreePose = (
  pose: FreePose,
  held: HeldKeys,
  seconds: number
) => {
  const dt = Math.min(Math.max(seconds, 0), FREE_MAX_STEP);
  /** The -1, 0 or 1 of two opposed held keys. */
  const axis = (positive: string, negative: string) =>
    (held.has(positive) ? 1 : 0) - (held.has(negative) ? 1 : 0);

  pose.yaw -=
    axis(SPECTATOR_KEYS.lookRight, SPECTATOR_KEYS.lookLeft) *
    FREE_LOOK_RATE *
    dt;
  pose.pitch = clampPitch(
    pose.pitch +
      axis(SPECTATOR_KEYS.lookUp, SPECTATOR_KEYS.lookDown) * FREE_LOOK_RATE * dt
  );
  const speed =
    FREE_SPEED * (held.has(SPECTATOR_KEYS.boost) ? FREE_BOOST : 1) * dt;
  const forward = axis(SPECTATOR_KEYS.forward, SPECTATOR_KEYS.backward);
  const side = axis(SPECTATOR_KEYS.right, SPECTATOR_KEYS.left);
  const cosPitch = Math.cos(pose.pitch);
  // Forward is (-sin yaw cos pitch, sin pitch, -cos yaw cos pitch); right is (cos yaw, 0, -sin yaw).
  pose.x +=
    (-Math.sin(pose.yaw) * cosPitch * forward + Math.cos(pose.yaw) * side) *
    speed;
  pose.y +=
    (Math.sin(pose.pitch) * forward +
      axis(SPECTATOR_KEYS.up, SPECTATOR_KEYS.down)) *
    speed;
  pose.z +=
    (-Math.cos(pose.yaw) * cosPitch * forward - Math.sin(pose.yaw) * side) *
    speed;
};

/** Turns by a mouse drag of `dx`, `dy` pixels. */
export const dragFreePose = (pose: FreePose, dx: number, dy: number) => {
  pose.yaw -= dx * FREE_DRAG_RATE;
  pose.pitch = clampPitch(pose.pitch - dy * FREE_DRAG_RATE);
};

/** Keeps the pitch short of the poles. */
const clampPitch = (pitch: number) =>
  Math.min(FREE_PITCH_LIMIT, Math.max(-FREE_PITCH_LIMIT, pitch));

/** Whether a key event is the page's typing (the chat line), which the view controls must leave alone. */
const typing = (event: KeyboardEvent) => {
  const target = event.target;

  return (
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    (target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA'))
  );
};

/** What the spectator view needs from the scene. */
export type SpectatorViewDeps = {
  readonly camera: PerspectiveCamera;
  /** The frame clock in milliseconds. */
  readonly now?: () => number;
  /** Told after each change of the view (the HUD's copy). */
  readonly onChange: (view: SpectatorView) => void;
};

/** Creates the controls of one spectator match. */
export const createSpectatorView = (deps: SpectatorViewDeps) => {
  const { camera, onChange } = deps;
  const now = deps.now ?? (() => performance.now());
  const held = new Set<string>();
  const pose: FreePose = { pitch: 0, x: 0, y: 0, yaw: 0, z: 0 };
  let view: SpectatorView = { freeCamera: false, trajectory: true };
  let last = 0;

  /** Replaces the view and tells the HUD. */
  const set = (next: SpectatorView) => {
    view = next;
    onChange(next);
  };

  /** Starts the free camera where the match camera is now, looking where it looks. */
  const enterFree = () => {
    const { x, y, z } = camera.position;
    const e = camera.rotation;

    pose.x = x;
    pose.y = y;
    pose.z = z;
    // The match camera has no roll; its Euler order is read as yaw (Y) then pitch (X).
    pose.yaw = e.y;
    pose.pitch = clampPitch(e.x);
    last = now();
  };

  return {
    /** Binds the keys and the mouse drag for the life of the match; returns the remover. */
    attach: (target: Window, canvas: HTMLElement) => {
      const manager = getHotkeyManager();
      let dragging = false;
      /** Toggles on the press; holds the movement keys in free mode. */
      const down = (event: KeyboardEvent) => {
        if (event.repeat || !manager.isScopeActive('global') || typing(event))
          return;
        if (event.code === SPECTATOR_KEYS.freeCamera) {
          if (!view.freeCamera) enterFree();
          held.clear();
          set({ ...view, freeCamera: !view.freeCamera });
        } else if (event.code === SPECTATOR_KEYS.trajectory) {
          set({ ...view, trajectory: !view.trajectory });
        } else if (view.freeCamera) {
          held.add(event.code);
        }
      };
      /** Releases a movement key. */
      const up = (event: KeyboardEvent) => {
        held.delete(event.code);
      };
      /** Starts a drag look in free mode. */
      const press = () => {
        dragging = view.freeCamera && manager.isScopeActive('global');
      };
      /** Ends the drag. */
      const release = () => {
        dragging = false;
      };
      /** Turns the free camera by the drag. */
      const move = (event: MouseEvent) => {
        if (dragging && view.freeCamera)
          dragFreePose(pose, event.movementX, event.movementY);
      };
      /** Drops held keys and drag look when a menu or another window takes input. */
      const reset = () => {
        held.clear();
        dragging = false;
      };
      const scope = manager.scopes.subscribe(() => {
        if (!manager.isScopeActive('global')) reset();
      });

      target.addEventListener('keydown', down);
      target.addEventListener('keyup', up);
      target.addEventListener('blur', reset);
      canvas.addEventListener('mousedown', press);
      target.addEventListener('mouseup', release);
      target.addEventListener('mousemove', move);

      return () => {
        scope.unsubscribe();
        target.removeEventListener('keydown', down);
        target.removeEventListener('keyup', up);
        target.removeEventListener('blur', reset);
        canvas.removeEventListener('mousedown', press);
        target.removeEventListener('mouseup', release);
        target.removeEventListener('mousemove', move);
        held.clear();
      };
    },
    /** Places the camera for this frame while the free camera is on; the rig calls it in place of its own pose. */
    place: () => {
      const time = now();

      stepFreePose(pose, held, (time - last) / 1000);
      last = time;
      camera.position.set(pose.x, pose.y, pose.z);
      camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
      camera.updateMatrixWorld();
    },
    /** The current view. */
    view: () => view
  };
};

/** The spectator view of one match. */
export type SpectatorViewControls = ReturnType<typeof createSpectatorView>;
