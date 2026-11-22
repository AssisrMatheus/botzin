import { parseBundleManifest } from '../../engine/assets/manifest.ts';

/** Display choices use the directory and sequence names in the converted player and weapon assets. */
export type LobbyChoices = Readonly<{
  bots: readonly string[];
  guns: readonly string[];
  poses: readonly string[];
}>;

/** One party member, including the local player. The order supplied by the container is the lineup order. */
export type LobbyMember = Readonly<{
  bot: string;
  gun: null | string;
  id: string;
  pose: string;
}>;

/** The root idle and the eight ground gestures shared by the converted player shapes. */
// spec: docs/specs/game/scenes/lobby.md#appearance
export const lobbyChoices = (
  manifest: unknown,
  packedPaths?: readonly string[]
): LobbyChoices => {
  const paths = packedPaths ?? devPaths(manifest);
  /** Lists the unique model folders whose full-size converted file the host serves. */
  const folders = (pattern: RegExp) =>
    paths.flatMap((path) => pattern.exec(path)?.[1] ?? []).sort();
  const bots = folders(
    /^(?:\/__dev\/|data\/shapes\/)player\/(\w+)\/player\.ktx2\.glb$/u
  );
  if (bots.length === 0) throw new Error('No converted lobby player models');
  return {
    bots,
    guns: folders(
      /^(?:\/__dev\/|data\/shapes\/)weapons\/(\w+)\/weapon\.ktx2\.glb$/u
    ),
    poses: [
      'root',
      'gr01',
      'gr02',
      'gr03',
      'gr04',
      'gr05',
      'gr06',
      'gr07',
      'gr08'
    ]
  };
};

/** Validates the development shape manifest. */
const devPaths = (manifest: unknown) => {
  const bundle = parseBundleManifest(manifest, 'dev/shapes');
  if (bundle instanceof Error) throw bundle;
  return Object.keys(bundle.files);
};

/** Selects a mission once and reads its authored first spawn in Torque axes. */
// spec: docs/specs/game/scenes/lobby.md#map-and-camera
export const lobbyLocation = (
  content: unknown,
  requested?: string,
  random = Math.random
) => {
  if (
    typeof content !== 'object' ||
    content === null ||
    !('maps' in content) ||
    typeof content.maps !== 'object' ||
    content.maps === null
  )
    throw new Error('Missing lobby missions');
  const maps = Object.keys(content.maps).sort();
  const map = requested ?? maps[Math.floor(random() * maps.length)];
  if (map === undefined || !Object.hasOwn(content.maps, map))
    throw new Error('Unknown lobby mission');
  const mission: unknown = Reflect.get(content.maps, map);
  const spawn: unknown =
    typeof mission === 'object' &&
    mission !== null &&
    'spawns' in mission &&
    Array.isArray(mission.spawns)
      ? mission.spawns[0]
      : undefined;
  const position =
    typeof spawn === 'object' && spawn !== null && 'position' in spawn
      ? spawn.position
      : undefined;
  if (
    !Array.isArray(position) ||
    position.length !== 3 ||
    !position.every(Number.isFinite)
  )
    throw new Error('Missing lobby spawn in ' + map);
  return { map, spawn: position as [number, number, number] };
};
