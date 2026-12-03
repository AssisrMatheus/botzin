import type { RoomProfile } from '@botzin/transport/classic-room';

import {
  SIM_BASE,
  SIM_PAYLOAD_BASE
} from '../engine/versions/build-versions.ts';
import { parseSimRelease } from '../engine/versions/release-files.ts';

/** The registries of a content pack that a room kit names: bots, and every loadout item (weapons, engineering, drones). */
export type ContentRegistries = {
  bots: Record<string, { generation: number }>;
  /** Passive drones (`$ItemType::Drone`); absent from packs older than the drone import. */
  drones?: Record<string, { generation: number }>;
  weapons: Record<string, { generation: number }>;
};

/** The `[id, generation]` pairs of one registry. */
const generations = (registry: Record<string, { generation: number }>) =>
  Object.entries(registry).map(
    ([id, value]) => [id, value.generation] as const
  );

/** The generation of every bot and loadout item of a content pack. Drones are loadout items, never weapons. */
export const capabilitiesOf = (data: ContentRegistries) => ({
  bots: new Map(generations(data.bots)),
  items: new Map([
    ...generations(data.weapons),
    ...generations(data.drones ?? {})
  ])
});

/** Reads the same versioned content registry the simulator uses to validate a client's selected kit. */
export const matchCapabilities = async (sim: string, map: string) => {
  const route =
    sim === 'dev'
      ? '/__dev/sim/dev/' + encodeURIComponent(map)
      : SIM_BASE.replace(/\/$/u, '') + '/' + encodeURIComponent(sim);
  let payload = route;
  if (sim !== 'dev' && SIM_PAYLOAD_BASE !== SIM_BASE) {
    const response = await fetch(route + '/release.json');
    if (!response.ok) throw new Error('Cannot read sim metadata for ' + sim);
    const release = parseSimRelease(await response.json());
    if (release instanceof Error || release.sim !== sim)
      throw new Error('Invalid sim metadata for ' + sim);
    payload =
      SIM_PAYLOAD_BASE.replace(/\/$/u, '') +
      '/' +
      encodeURIComponent(release.payloadVersion ?? sim);
  }
  const response = await fetch(payload + '/content.json');
  if (!response.ok) throw new Error('Cannot read match content for ' + map);
  return capabilitiesOf((await response.json()) as ContentRegistries);
};
/** Refuses unavailable equipment before a peer votes ready. The match performs its own simulation validation. */
export const checkRoomKit = (
  content: Awaited<ReturnType<typeof matchCapabilities>>,
  kit: RoomProfile,
  channel: number
) => {
  const generation = channel === 888 ? 2 : 1;
  for (const [id, registered] of [
    [kit.botDef, content.bots],
    ...kit.items.map((id) => [id, content.items] as const)
  ] as const) {
    if (!registered.has(id))
      throw new Error(id + ' is unavailable in this match build');
    if (registered.get(id) !== generation)
      throw new Error(id + ' belongs to another bot generation');
  }
};
