import { formatRoomFragment } from '@botzin/transport/room-url';

import type { LobbyLaunch } from '../lobby-network/client.ts';
import type { MenuCatalog } from '../shell/lobby/catalog.ts';

/** Creates the match link from the directory's agreed roster. Cosmetic display choices stay in the lobby. */
// spec: docs/specs/networking/lobby.md#room-key-agreement
export const lobbyMatchUrl = (
  href: string,
  catalog: MenuCatalog,
  assignment: LobbyLaunch,
  sim: string
) => {
  const url = new URL(href);
  const seats = assignment.teamSize * 2;
  if (
    assignment.roster.length !== seats ||
    !Number.isInteger(assignment.slot) ||
    assignment.slot < 0 ||
    assignment.slot >= seats
  ) {
    throw new Error('Invalid match roster');
  }
  const ordered = assignment.roster.toSorted((a, b) => a.slot - b.slot);
  const roster = ordered.map((player, slot) => {
    if (
      player.slot !== slot ||
      player.team !== Number(slot >= assignment.teamSize)
    ) {
      throw new Error('Invalid match roster');
    }
    const bot = catalog.bots.find((choice) => choice.id === player.bot);
    if (bot === undefined) throw new Error('Unknown match bot');
    return bot;
  });
  if (!catalog.maps.some((map) => map.id === assignment.map)) {
    throw new Error('Unknown match map');
  }
  url.search = '';
  url.searchParams.set('match', '');
  url.searchParams.set('sim', sim);
  url.searchParams.set('map', assignment.map);
  url.searchParams.set('slot', String(assignment.slot));
  if (roster.some((bot) => bot.generation !== roster[0]?.generation))
    throw new Error('Incompatible bot generations');
  if (roster[0]?.generation === 2) url.searchParams.set('difficulty', 'g2');
  url.searchParams.set('roster', roster.map((bot) => bot.definition).join(','));
  if (assignment.relayUrl !== null)
    url.searchParams.set('relay', assignment.relayUrl);
  url.hash = formatRoomFragment(assignment);
  return url.href;
};

/** Local practice uses the same content catalog and remains available without directory service. */
export const practiceUrl = (
  href: string,
  map: string,
  bot: MenuCatalog['bots'][number],
  sim: string
) => {
  const url = new URL(href);
  url.hash = '';
  url.search = '';
  url.searchParams.set('match', '');
  url.searchParams.set('sim', sim);
  url.searchParams.set('map', map);
  if (bot.generation === 2) url.searchParams.set('difficulty', 'g2');
  url.searchParams.set('roster', bot.definition);
  return url.href;
};
