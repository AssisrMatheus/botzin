import { gameLink } from '../pages/_release-query.ts';
// The offline solo match: a local match (no room fragment, so no directory, signaling or relay) on the release's own
// sim, which the offline download holds. Pure.

/** What a solo match needs. */
export type SoloChoice = {
  /** The player's attributes from the menu; sent to the match page, which validates them (INV-NET-008). */
  readonly attributes?: { dx: number; ht: number; iq: number; st: number };
  /** The player's bot datablock (`Bot01Shape`). */
  readonly botDef: string;
  /** The map id (`world_1`), one the release's sim lists. */
  readonly map: string;
  /** The sim version the offline release holds. */
  readonly sim: string;
};

/** Second-generation bots play the G2 room (`practiceUrl` in `pages/_lobby-launch.ts` reads the same rule). */
const isSecondGeneration = (botDef: string) => botDef.startsWith('BotG2');

/**
 * The page URL of a local solo match: the landing page's path with `?match`, the sim, the map and the player's bot for
 * both seats; no `#` fragment, so the match is the local one (`pages/_page-params.ts` `roomOf`).
 */
// spec: docs/specs/release/offline.md#solo-offline
export const soloMatchUrl = (href: string, choice: SoloChoice) => {
  const url = gameLink(href);
  url.searchParams.set('match', '');
  url.searchParams.set('sim', choice.sim);
  url.searchParams.set('map', choice.map);
  if (isSecondGeneration(choice.botDef))
    url.searchParams.set('difficulty', 'g2');
  url.searchParams.set('roster', choice.botDef);
  if (choice.attributes !== undefined)
    url.searchParams.set('attributes', JSON.stringify(choice.attributes));
  return url.href;
};
