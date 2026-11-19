// Dev only (T-028): the `?debug&pose=<bot>;<x,y,z>;<yaw>;<sequence>;<rootPos>;<imagePos>[;<pitch>[;<state>[;<imageSequence>[;<imageScale>]]]]`
// seam that places one bot, turns
// it, and holds its animation threads at fixed positions, so a capture of the port can match a read of the original's
// ghost bot (`work/t-028/run`). `scenes/match/debug-seam.ts` and `scenes/match/driver.ts` import this module and is itself imported only behind
// `import.meta.env.DEV` (`Game.tsx`); the production build never contains it (`e2e/pose.ts` greps the build for
// `DEV_POSE_MARKER`).
import type { ImageStateName } from '@botzin/snapshot/types';

import type { TorqueVector } from './dev-camera.ts';

/**
 * An image state a pose may name: the snapshot's own (`@botzin/snapshot/types`) or `moving`, which the original enters
 * while its player moves (`stateTransitionOnMoving`, `script:base/server/weapons/singlecannon.cs:263-271`) and the simulation
 * does not model yet; its sequence is `Deactivate` (`stateSequence["7"]`, same file, line 291).
 */
export type PoseImageState = 'moving' | ImageStateName;

/** The image states the pose may name. */
const IMAGE_STATES = [
  'activate',
  'dryFire',
  'fire',
  'noAmmo',
  'power',
  'preactivate',
  'ready',
  'reload',
  'startFire',
  'moving'
] as const satisfies readonly PoseImageState[];

/** A string that appears in the build only if this module does; the production check looks for it. */
export const DEV_POSE_MARKER = 'botzin-dev-pose-seam';

/** A bot pose and the positions its threads are held at. */
export type DevPose = {
  /** The entity id of the bot. */
  readonly bot: number;
  /** Where the image thread (the weapon's own sequence) is held, 0 to 1 of its clip (`TSThread::pos`). */
  readonly imagePosition: number;
  /** The image thread's time scale the pose reports (a capture of the original may have written it, T-028 attempt 3); `undefined` follows the state. */
  readonly imageScale?: number;
  /** The image sequence the weapon plays, for a state the simulation does not enter; `undefined` follows the state. */
  readonly imageSequence?: string;
  /** The image state the weapon is in; `undefined` follows the match. */
  readonly imageState?: PoseImageState;
  /** The look pitch in radians; `undefined` follows the match. */
  readonly pitch?: number;
  /** The bot's Torque world position. */
  readonly position: TorqueVector;
  /** Where the root thread is held, 0 to 1 of its clip (`TSThread::pos`, `+0xc` of the thread). */
  readonly rootPosition: number;
  /** The body's root-thread sequence name, as `TSShape::findSequence` reads it. */
  readonly rootSequence: string;
  /** The rotation about Torque's +Z in radians (`MatrixF::set(EulerF(0, 0, yaw))`, `bin:0x4a5ab0`). */
  readonly yaw: number;
};

/** Indicates that the `pose` parameter is not `bot;x,y,z;yaw;sequence;rootPos;imagePos`. */
export class DevPoseError extends Error {
  readonly code = 'dev-pose' as const;
  readonly name = 'DevPoseError';

  /** Creates the failure for one rejected parameter. */
  constructor(
    readonly value: string,
    readonly reason: string
  ) {
    super(`pose=${value}: ${reason}`);
  }
}

/** Reads a finite number, or `undefined`. */
const finite = (text: string | undefined) => {
  const value =
    text === undefined || text.trim() === '' ? Number.NaN : Number(text);

  return Number.isFinite(value) ? value : undefined;
};

/** Reads a position held on a thread: a number from 0 to 1, or `undefined`. */
const unit = (text: string | undefined) => {
  const value = finite(text);

  return value !== undefined && value >= 0 && value <= 1 ? value : undefined;
};

/**
 * Parses `<bot>;<x,y,z>;<yaw>;<sequence>;<rootPos>;<imagePos>`: the entity id, the Torque position, the rotation about
 * +Z in radians, the root sequence name, and where the root and the image thread are held (each 0 to 1).
 */
export const parseDevPose = (value: string): DevPose | DevPoseError => {
  const fields = value.split(';');
  const [
    bot,
    position,
    yaw,
    rootSequence,
    rootPosition,
    imagePosition,
    pitchText,
    stateText,
    imageSequenceText,
    imageScaleText
  ] = fields;
  const parts = position?.split(',').map((part) => finite(part)) ?? [];
  const [x, y, z] = parts;
  const id = finite(bot);
  const angle = finite(yaw);
  const root = unit(rootPosition);
  const image = unit(imagePosition);

  const pitch = finite(pitchText);
  const state = stateText?.trim() ?? '';
  const imageState = IMAGE_STATES.find((name) => name === state);
  /** Reads an optional field: its trimmed text, or `undefined` when empty. */
  const optional = (text: string | undefined) =>
    text === undefined || text.trim() === '' ? undefined : text.trim();

  if (
    fields.length < 6 ||
    fields.length > 10 ||
    (optional(imageScaleText) !== undefined &&
      finite(imageScaleText) === undefined) ||
    (optional(pitchText) !== undefined && pitch === undefined) ||
    (state !== '' && imageState === undefined) ||
    id === undefined ||
    !Number.isInteger(id) ||
    parts.length !== 3 ||
    x === undefined ||
    y === undefined ||
    z === undefined ||
    angle === undefined ||
    rootSequence === undefined ||
    rootSequence.trim() === '' ||
    root === undefined ||
    image === undefined
  ) {
    return new DevPoseError(
      value,
      'expected bot;x,y,z;yaw;sequence;rootPos(0..1);imagePos(0..1)[;pitch[;state[;imageSequence[;imageScale]]]]'
    );
  }

  return {
    bot: id,
    imagePosition: image,
    ...(imageState === undefined ? {} : { imageState }),
    ...(finite(imageScaleText) === undefined
      ? {}
      : { imageScale: finite(imageScaleText) }),
    ...(optional(imageSequenceText) === undefined
      ? {}
      : { imageSequence: optional(imageSequenceText) }),
    ...(pitch === undefined ? {} : { pitch }),
    position: [x, y, z],
    rootPosition: root,
    rootSequence: rootSequence.trim(),
    yaw: angle
  };
};

/**
 * A bot's world transform as Torque prints a `MatrixF`: sixteen numbers, row-major, the rotation about +Z and the
 * translation in the last column (`MatrixF::set(EulerF(0, 0, yaw))` then the position, `bin:0x4a5ab0`).
 */
export const torqueMatrix = (position: TorqueVector, yaw: number) => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  return [
    cos,
    0 - sin,
    0,
    position[0],
    sin,
    cos,
    0,
    position[1],
    0,
    0,
    1,
    position[2],
    0,
    0,
    0,
    1
  ] as const;
};
