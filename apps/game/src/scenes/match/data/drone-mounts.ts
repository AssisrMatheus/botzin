// Where a bot's drones float and which converted shape each wears. The content pack carries each bot's effective
// `droneShapeName[slot]` and `droneOffset[slot]` after inheritance (`script:base/server/player.cs:737-740`, `830-831`,
// `860-861`, `content.bots[<Bot>].droneMounts`); slot 0 is the repair drone and slot 1 the shield drone, and the snapshot's
// `droneMask` has bit `slot` set while the drone is enabled (`Player::enableDrone`). Packs older than the import have none.

import { gameFileUrl } from '../../../engine/assets/game-files.ts';

/** One drone slot of a bot: the slot, its `.dts` shape and its offset in the bot's own Torque axes (x right, y forward, z up). */
export type DroneMount = {
  readonly offset: readonly [number, number, number];
  readonly shape: string;
  readonly slot: number;
};

/** The shape of a drone: the stock path, its folder (`drones` or `drones_g2`) and a name of word characters. */
const DRONE_SHAPE = /^~\/data\/shapes\/(weapons\/drones(?:_g2)?\/\w+)\.dts$/i;

/** The most slots the player record holds (four 0x28-byte records, `bin:0x4b0dd3`). */
const MAX_SLOTS = 4;

/**
 * The URL of a drone's converted model, or `undefined` for a shape that is not a drone under `weapons/`.
 * @param shape the datablock's `droneShapeName` (`~/data/shapes/weapons/drones/repairdrone.dts`)
 * @returns the URL under the game files (`weapons/drones/repairdrone.ktx2.glb`)
 */
export const droneModelUrl = (shape: string) => {
  const stem = DRONE_SHAPE.exec(shape)?.[1];

  return stem === undefined ? undefined : gameFileUrl(`${stem}.ktx2.glb`);
};

/** Whether `value` is an offset of three finite numbers. */
const isOffset = (value: unknown): value is [number, number, number] =>
  Array.isArray(value) &&
  value.length === 3 &&
  value.every((part) => typeof part === 'number' && Number.isFinite(part));

/**
 * A bot's drone mounts from the content, by slot; a pack without them, or a mount that is malformed or names no drone
 * shape, gives none (the bot is drawn without that drone).
 * @param content the parsed content pack
 * @param defId the bot definition's key
 * @returns the mounts, at most one per slot
 */
export const droneMountsOf = (content: unknown, defId: string) => {
  const bots: unknown =
    typeof content === 'object' && content !== null
      ? Reflect.get(content, 'bots')
      : undefined;
  const bot: unknown =
    typeof bots === 'object' && bots !== null
      ? Reflect.get(bots, defId)
      : undefined;
  const list: unknown =
    typeof bot === 'object' && bot !== null
      ? Reflect.get(bot, 'droneMounts')
      : undefined;
  const mounts: DroneMount[] = [];

  if (!Array.isArray(list)) {
    return mounts;
  }

  for (const raw of list as unknown[]) {
    const slot: unknown =
      typeof raw === 'object' && raw !== null
        ? Reflect.get(raw, 'slot')
        : undefined;
    const shape: unknown =
      typeof raw === 'object' && raw !== null
        ? Reflect.get(raw, 'shape')
        : undefined;
    const offset: unknown =
      typeof raw === 'object' && raw !== null
        ? Reflect.get(raw, 'offset')
        : undefined;

    if (
      typeof slot === 'number' &&
      Number.isInteger(slot) &&
      slot >= 0 &&
      slot < MAX_SLOTS &&
      typeof shape === 'string' &&
      DRONE_SHAPE.test(shape) &&
      isOffset(offset) &&
      !mounts.some((mount) => mount.slot === slot)
    ) {
      mounts.push({ offset, shape, slot });
    }
  }

  return mounts;
};
