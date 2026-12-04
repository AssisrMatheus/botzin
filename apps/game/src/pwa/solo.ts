import { gameLink } from '../pages/_release-query.ts';
// The offline solo match: a local match (no room fragment, so no directory, signaling or relay) on the release's own
// sim, which the offline download holds. Pure.

/** What a solo match needs. */
export type SoloChoice = {
  /** The player's bot datablock (`Bot01Shape`). */
  readonly botDef: string;
  readonly channel: number;
  readonly items: readonly string[];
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
  const cpu =
    choice.channel === 3 ? 'pro' : choice.channel === 2 ? 'advanced' : 'novice';
  url.searchParams.set(
    'difficulty',
    isSecondGeneration(choice.botDef) ? 'g2' : cpu
  );
  const kit = { botDef: choice.botDef, items: choice.items };
  url.searchParams.set(
    'roster',
    JSON.stringify([
      { ...kit, team: 1 },
      { ...kit, cpu, team: 2 }
    ])
  );
  return url.href;
};
