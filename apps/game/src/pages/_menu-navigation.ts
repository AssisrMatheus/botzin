// spec: docs/specs/ui/classic-menu.md#match-return
import { RoomLevel } from '@botzin/classic-menu/classic-menu-wasm';

import { matchAddress } from './_match-navigation.ts';
import {
  type MatchAttributes,
  type PageParams,
  readPageParams,
  withAttributes
} from './_page-params.ts';
import { gameLink } from './_release-query.ts';
import { watchLink } from './_spectator-link.ts';

/** Returns the landing page remembered by a menu-launched history entry. */
export const classicLanding = (entry: unknown): string | undefined =>
  typeof entry === 'object' &&
  entry !== null &&
  'classicLanding' in entry &&
  typeof entry.classicLanding === 'string'
    ? entry.classicLanding
    : undefined;

/** Carries a directory assignment into the match shell while keeping the room and inventory mounted. */
export const menuNavigation = (page: Window) => {
  const source = classicLanding(page.history.state);
  const candidate = new URL(source ?? page.location.href, page.location.href);
  const landing =
    candidate.origin === page.location.origin
      ? candidate
      : new URL(page.location.href);
  if (landing.searchParams.get('match')) {
    landing.searchParams.delete('match');
    landing.hash = '';
  }
  const id = landing.searchParams.get('lobby');
  const channel = Object.values(RoomLevel).find(
    (level) => String(level) === landing.searchParams.get('channel')
  );
  if (id !== null) {
    landing.searchParams.delete('lobby');
    for (const key of [
      'channel',
      'inviter',
      'inviteMap',
      'occupancy',
      'banner'
    ])
      landing.searchParams.delete(key);
  }
  return {
    /** Restores the channel page, dropping the just-finished match credentials. */
    home() {
      page.history.replaceState(null, '', landing.href);
    },
    href: landing.href,
    /** The public directory listing requested on entry. */
    invite: id === null ? null : { channel, id },
    /**
     * Makes the fragment available to the usual match boot and returns its validated page inputs. The room seats'
     * attributes come from the room snapshot, never the URL (T-506).
     */
    // spec: docs/specs/game/player-attributes.md#validation
    play(href: string, attributes: MatchAttributes = {}): PageParams {
      const target = new URL(href);
      if (target.origin !== landing.origin)
        throw new Error('Invalid match origin');
      if (
        (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
        landing.searchParams.has('debug')
      )
        target.searchParams.set('debug', '');
      target.searchParams.set(
        'preset',
        import.meta.env.DEV || import.meta.env.MODE === 'debug'
          ? (landing.searchParams.get('preset') ?? 'modern')
          : 'modern'
      );
      const address = matchAddress(target, page);
      page.history.replaceState(
        { classicLanding: landing.href },
        '',
        address.href
      );
      return {
        ...withAttributes(readPageParams(target), attributes),
        invitation: watchLink(address),
        search: address.search
      };
    },
    // spec: docs/specs/ui/classic-menu.md#lobby-invites
    /** Builds an invite on this locale and release, omitting private match and browser settings. */
    shareLobby(
      roomId: string,
      roomChannel: number,
      inviter: string,
      map: string,
      count: number,
      banner: string
    ) {
      const url = gameLink(landing.href);
      const sim = landing.searchParams.get('sim');
      if (sim) url.searchParams.set('sim', sim);
      url.searchParams.set('lobby', roomId);
      url.searchParams.set('channel', String(roomChannel));
      url.searchParams.set('inviter', inviter);
      url.searchParams.set('inviteMap', map);
      url.searchParams.set('occupancy', String(count));
      url.searchParams.set('banner', banner);
      return url.href;
    }
  };
};

/** Navigation capability supplied by the locale page. */
export type MenuNavigation = ReturnType<typeof menuNavigation>;
