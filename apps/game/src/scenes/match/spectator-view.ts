// spec: docs/specs/networking/classic-directory.md#live-spectators
// A live spectator's own view controls: a free camera on `C` and the local trajectory preview on `T`. Both are local to
// the spectator's page; neither touches the simulation, the players' inputs or the transport. Outside the free camera the
// spectator uses the player's own controls (`controls.ts`, attached through `attach`'s `player` hook) and the match
// camera; the free camera flies on W/A/S/D with E/Space up and Q/Shift down, turns with the mouse (pointer lock on a
// click, a drag as the fallback) and the arrows, and Digit1..0 (Shift: team B) orbit one of a team's bots until Escape.
// The preview is on by default and ignores the room's difficulty ceiling (the original draws it only up to `TrajectoryHud.maxpercent`, which a
// hard room lowers; a spectator has no turn to protect), so a hard room still shows the whole path.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { getHotkeyManager } from '@tanstack/hotkeys';
import { type PerspectiveCamera, Vector3 } from 'three/webgpu';

/** What a spectator's HUD shows of the view controls. */
export type SpectatorView = {
  /** The free camera replaces the match camera. */
  readonly freeCamera: boolean;
  /** The trajectory preview is drawn (on by default). */
  readonly trajectory: boolean;
};

/** The keys, by `KeyboardEvent.code`; `up` and `down` list every key that moves that way. */
export const SPECTATOR_KEYS = {
  backward: 'KeyS',
  down: ['KeyQ', 'ShiftLeft', 'ShiftRight'],
  forward: 'KeyW',
  freeCamera: 'KeyC',
  left: 'KeyA',
  lookDown: 'ArrowDown',
  lookLeft: 'ArrowLeft',
  lookRight: 'ArrowRight',
  lookUp: 'ArrowUp',
  orbitEnd: 'Escape',
  right: 'KeyD',
  trajectory: 'KeyT',
  up: ['KeyE', 'Space']
} as const;

/** World units per second of the free camera. */
export const FREE_SPEED = 24;
/** Radians per second of the arrow-key look, and per pixel of a mouse movement. */
export const FREE_LOOK_RATE = 1.6;
export const FREE_DRAG_RATE = 0.004;
/** The longest step one frame may integrate, seconds (a hidden tab must not fling the camera). */
export const FREE_MAX_STEP = 0.1;
/** The pitch limit, just short of straight up. */
export const FREE_PITCH_LIMIT = 1.5;
/** The camera's pitch when an orbit starts: looking down on the bot, radians (HYPOTHESIS: a pleasant view, not an original value). */
export const ORBIT_START_PITCH = -0.35;
/** The nearest and farthest an orbit may sit from its bot, world units. */
export const ORBIT_MIN_DISTANCE = 2;
export const ORBIT_MAX_DISTANCE = 200;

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

/** Whether any of `codes` is held. */
const anyHeld = (held: HeldKeys, codes: readonly string[]) => {
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a for-of iterator allocates on the camera path (T-330)
  for (let index = 0; index < codes.length; index += 1) {
    const code = codes[index];

    if (code !== undefined && held.has(code)) return true;
  }

  return false;
};

/**
 * Moves and turns the pose by `seconds` of the held keys, in place: W/S along the view, A/D sideways, E/Space and
 * Q/Shift up and down in the world, the arrows turn. With `orbit` set, W/S change the distance instead and the
 * returned value is the new distance; the position is the caller's.
 */
export const stepFreePose = (
  pose: FreePose,
  held: HeldKeys,
  seconds: number,
  orbit?: number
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
  const speed = FREE_SPEED * dt;
  const forward = axis(SPECTATOR_KEYS.forward, SPECTATOR_KEYS.backward);

  if (orbit !== undefined) {
    return Math.min(
      ORBIT_MAX_DISTANCE,
      Math.max(ORBIT_MIN_DISTANCE, orbit - forward * speed)
    );
  }

  const side = axis(SPECTATOR_KEYS.right, SPECTATOR_KEYS.left);
  const vertical =
    (anyHeld(held, SPECTATOR_KEYS.up) ? 1 : 0) -
    (anyHeld(held, SPECTATOR_KEYS.down) ? 1 : 0);
  const cosPitch = Math.cos(pose.pitch);
  // Forward is (-sin yaw cos pitch, sin pitch, -cos yaw cos pitch); right is (cos yaw, 0, -sin yaw).
  pose.x +=
    (-Math.sin(pose.yaw) * cosPitch * forward + Math.cos(pose.yaw) * side) *
    speed;
  pose.y += (Math.sin(pose.pitch) * forward + vertical) * speed;
  pose.z +=
    (-Math.cos(pose.yaw) * cosPitch * forward - Math.sin(pose.yaw) * side) *
    speed;

  return undefined;
};

/** Turns by a mouse movement of `dx`, `dy` pixels. */
export const dragFreePose = (pose: FreePose, dx: number, dy: number) => {
  pose.yaw -= dx * FREE_DRAG_RATE;
  pose.pitch = clampPitch(pose.pitch - dy * FREE_DRAG_RATE);
};

/** Keeps the pitch short of the poles. */
const clampPitch = (pitch: number) =>
  Math.min(FREE_PITCH_LIMIT, Math.max(-FREE_PITCH_LIMIT, pitch));

/**
 * The `index`th (0-based, by ascending entity id) bot of `team` in the snapshot, or `undefined`. Team A is the snapshot's
 * team 1 and team B its team 2 (`EntityView.team`, the number the plates and scoreboard use). Index loops, no
 * allocation.
 */
export const teamBot = (
  snapshot: RenderSnapshot,
  team: number,
  index: number
) => {
  const { entities } = snapshot;
  let floor = -1;
  let found: (typeof entities)[number] | undefined;

  for (let rank = 0; rank <= index; rank += 1) {
    found = undefined;
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a for-of iterator allocates (T-330)
    for (let at = 0; at < entities.length; at += 1) {
      const entity = entities[at];

      if (
        entity?.kind === 'bot' &&
        entity.team === team &&
        entity.id > floor &&
        (found === undefined || entity.id < found.id)
      ) {
        found = entity;
      }
    }

    if (found === undefined) return undefined;
    floor = found.id;
  }

  return found;
};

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

/** The player's own controls, attached outside the free camera: binds them and returns the detach. */
export type PlayerControlsPort = (
  target: Window,
  canvas: HTMLElement
) => () => void;

/** What the spectator view needs from the scene. */
export type SpectatorViewDeps = {
  readonly camera: PerspectiveCamera;
  /** The frame clock in milliseconds. */
  readonly now?: () => number;
  /** Told after each change of the view (the HUD's copy). */
  readonly onChange: (view: SpectatorView) => void;
  /** How far a bot orbit starts from its bot (`botMaxDist - botMinDist`), world units. */
  readonly orbitDistance?: number;
  /** The height above a bot's feet the orbit looks at, world units. */
  readonly orbitHeight?: number;
};

/** Creates the controls of one spectator match. */
export const createSpectatorView = (deps: SpectatorViewDeps) => {
  const { camera, onChange } = deps;
  const now = deps.now ?? (() => performance.now());
  const startDistance = deps.orbitDistance ?? 16;
  const orbitHeight = deps.orbitHeight ?? 1.5;
  const held = new Set<string>();
  const pose: FreePose = { pitch: 0, x: 0, y: 0, yaw: 0, z: 0 };
  /** The bot the free camera orbits (`id` -1: none), the distance, and the centre last seen. */
  const orbit = { centreX: 0, centreY: 0, centreZ: 0, distance: 0, id: -1 };
  const direction = new Vector3();
  let view: SpectatorView = { freeCamera: false, trajectory: true };
  let last = 0;
  let latest: RenderSnapshot | undefined;

  /** Replaces the view and tells the HUD. */
  const set = (next: SpectatorView) => {
    view = next;
    onChange(next);
  };

  /** Starts the free camera where the match camera is now, looking where it looks. */
  const enterFree = () => {
    camera.getWorldDirection(direction);
    pose.x = camera.position.x;
    pose.y = camera.position.y;
    pose.z = camera.position.z;
    pose.yaw = Math.atan2(-direction.x, -direction.z);
    pose.pitch = clampPitch(Math.asin(Math.max(-1, Math.min(1, direction.y))));
    orbit.id = -1;
    last = now();
  };

  /** Writes the interpolated scene-space centre of `entity` (plus the look height) into `orbit`. */
  const centreOn = (
    entity: NonNullable<ReturnType<typeof teamBot>>,
    alpha: number
  ) => {
    const { curr, prev } = entity;

    // Torque `(x, y, z)` to scene `(x, z, -y)`.
    orbit.centreX =
      prev.position[0] + (curr.position[0] - prev.position[0]) * alpha;
    orbit.centreY =
      prev.position[2] +
      (curr.position[2] - prev.position[2]) * alpha +
      orbitHeight;
    orbit.centreZ = -(
      prev.position[1] +
      (curr.position[1] - prev.position[1]) * alpha
    );
  };

  /** Starts orbiting the `index`th bot of `team`, behind it and above; nothing when there is no such bot. */
  const orbitBot = (team: number, index: number) => {
    const bot = latest === undefined ? undefined : teamBot(latest, team, index);

    if (bot === undefined || latest === undefined) return;
    centreOn(bot, latest.alpha);
    orbit.id = bot.id;
    orbit.distance = startDistance;
    // The bot's heading is the free yaw convention (0 faces -Z); the camera looks the way the bot faces, from behind.
    pose.yaw = bot.curr.yaw;
    pose.pitch = ORBIT_START_PITCH;
  };

  /** Puts the orbit's centre on its bot in `snapshot`; a bot that is gone leaves the last centre. */
  const followOrbit = (snapshot: RenderSnapshot) => {
    const { entities } = snapshot;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a for-of iterator allocates on the camera path (T-330)
    for (let index = 0; index < entities.length; index += 1) {
      const entity = entities[index];

      if (entity?.id === orbit.id) {
        centreOn(entity, snapshot.alpha);

        return;
      }
    }
  };

  return {
    /**
     * Binds the keys and the mouse for the life of the match; returns the remover. `player`, when given, attaches the
     * player's own controls outside the free camera (detached, with their held keys released, while it is on).
     */
    attach: (
      target: Window,
      canvas: HTMLElement,
      player?: PlayerControlsPort
    ) => {
      const manager = getHotkeyManager();
      let dragging = false;
      let detachPlayer: (() => void) | undefined = player?.(target, canvas);
      let swallowEscapeUp = false;
      /** Gives the free camera or the player's controls the input. */
      const route = () => {
        if (view.freeCamera) {
          detachPlayer?.();
          detachPlayer = undefined;
        } else if (player && detachPlayer === undefined) {
          detachPlayer = player(target, canvas);
        }
      };
      /** Ends an orbit with the Escape that is pressed, and keeps that key from opening the menu. */
      const escape = (event: KeyboardEvent) => {
        if (event.code !== SPECTATOR_KEYS.orbitEnd) return;
        if (event.type === 'keyup') {
          if (!swallowEscapeUp) return;
          swallowEscapeUp = false;
        } else if (event.repeat && swallowEscapeUp) {
          // The same press repeating.
        } else if (
          !view.freeCamera ||
          orbit.id < 0 ||
          !manager.isScopeActive('global') ||
          typing(event)
        ) {
          return;
        } else {
          orbit.id = -1;
          swallowEscapeUp = true;
        }

        event.stopImmediatePropagation();
        event.preventDefault();
      };
      /** Toggles on the press; holds the movement keys in free mode. */
      const down = (event: KeyboardEvent) => {
        if (event.repeat || !manager.isScopeActive('global') || typing(event))
          return;
        if (event.code === SPECTATOR_KEYS.freeCamera) {
          if (!view.freeCamera) enterFree();
          held.clear();
          set({ ...view, freeCamera: !view.freeCamera });
          route();
        } else if (event.code === SPECTATOR_KEYS.trajectory) {
          set({ ...view, trajectory: !view.trajectory });
        } else if (view.freeCamera) {
          const digit = /^Digit(\d)$/u.exec(event.code)?.[1];

          if (digit !== undefined) {
            orbitBot(event.shiftKey ? 2 : 1, (Number(digit) + 9) % 10);
          } else {
            held.add(event.code);
            if (event.code === 'Space' || event.code.startsWith('Arrow'))
              event.preventDefault();
          }
        }
      };
      /** Releases a movement key. */
      const up = (event: KeyboardEvent) => {
        held.delete(event.code);
      };
      /** Starts the look in free mode: asks for pointer lock, and a drag turns where the lock is refused. */
      const press = () => {
        if (!view.freeCamera || !manager.isScopeActive('global')) return;
        dragging = true;
        if (
          document.pointerLockElement !== canvas &&
          typeof canvas.requestPointerLock === 'function'
        ) {
          void Promise.resolve(canvas.requestPointerLock()).catch(() => 0);
        }
      };
      /** Ends the drag. */
      const release = () => {
        dragging = false;
      };
      /** Turns the free camera by the mouse, locked or dragged. */
      const move = (event: MouseEvent) => {
        if (
          view.freeCamera &&
          (dragging || document.pointerLockElement === canvas) &&
          manager.isScopeActive('global')
        )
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

      target.addEventListener('keydown', escape, true);
      target.addEventListener('keyup', escape, true);
      target.addEventListener('keydown', down);
      target.addEventListener('keyup', up);
      target.addEventListener('blur', reset);
      canvas.addEventListener('mousedown', press);
      target.addEventListener('mouseup', release);
      target.addEventListener('mousemove', move);

      return () => {
        scope.unsubscribe();
        target.removeEventListener('keydown', escape, true);
        target.removeEventListener('keyup', escape, true);
        target.removeEventListener('keydown', down);
        target.removeEventListener('keyup', up);
        target.removeEventListener('blur', reset);
        canvas.removeEventListener('mousedown', press);
        target.removeEventListener('mouseup', release);
        target.removeEventListener('mousemove', move);
        held.clear();
        detachPlayer?.();
        detachPlayer = undefined;
      };
    },
    /**
     * Places the camera for this frame while the free camera is on; the rig calls it after its own pose, with the frame's
     * snapshot (the bots to select and follow).
     */
    place: (snapshot: RenderSnapshot) => {
      const time = now();
      const seconds = (time - last) / 1000;

      latest = snapshot;
      last = time;
      if (orbit.id >= 0) {
        followOrbit(snapshot);
        orbit.distance =
          stepFreePose(pose, held, seconds, orbit.distance) ?? orbit.distance;
        const cosPitch = Math.cos(pose.pitch);

        // The camera sits `distance` behind its own view direction from the centre.
        pose.x = orbit.centreX + Math.sin(pose.yaw) * cosPitch * orbit.distance;
        pose.y = orbit.centreY - Math.sin(pose.pitch) * orbit.distance;
        pose.z = orbit.centreZ + Math.cos(pose.yaw) * cosPitch * orbit.distance;
      } else {
        stepFreePose(pose, held, seconds);
      }

      // WHY: field stores, not `set(...)`: a call that is not inlined boxes each double per frame (T-330).
      camera.position.x = pose.x;
      camera.position.y = pose.y;
      camera.position.z = pose.z;
      camera.rotation.order = 'YXZ';
      camera.rotation.x = pose.pitch;
      camera.rotation.y = pose.yaw;
      camera.rotation.z = 0;
      camera.updateMatrixWorld();
    },
    /** The current view. */
    view: () => view
  };
};

/** The spectator view of one match. */
export type SpectatorViewControls = ReturnType<typeof createSpectatorView>;
