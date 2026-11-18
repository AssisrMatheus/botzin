// Which kind of match a page URL asks for (T-066): `?match#r=<room>&s=<secret>` joins the room, `?match&host` makes a
// fresh room and puts its credentials in the address bar for the player to share, and `?match` alone is the local
// hot-seat match of T-059. The secret lives only in the fragment, which browsers never send to a server (INV-NET-003).
import {
  createRoomCredentials,
  formatRoomFragment,
  parseRoomFragment
} from '@botzin/transport/room-url';

/** What the URL asks for. */
export type RoomChoice =
  | { readonly kind: 'host'; readonly roomId: string; readonly secret: string }
  | { readonly kind: 'join'; readonly roomId: string; readonly secret: string }
  | { readonly kind: 'local' };

/**
 * Chooses the match from the fragment and the `host` flag. A fragment that is present but unusable is an error value,
 * never a silent fallback to a local match.
 */
export const chooseRoom = ({
  hash,
  host
}: {
  readonly hash: string;
  readonly host: boolean;
}) => {
  if (hash.length > 1) {
    const parsed = parseRoomFragment(hash);

    return 'ok' in parsed
      ? ({
          kind: 'join',
          roomId: parsed.roomId,
          secret: parsed.secret
        } as const)
      : parsed;
  }

  if (host) {
    return { kind: 'host', ...createRoomCredentials() } as const;
  }

  return { kind: 'local' } as const;
};

/** The page URL a host shares: the same page without `host`, with the room in the fragment. */
export const shareUrl = (
  href: string,
  credentials: { readonly roomId: string; readonly secret: string }
) => {
  const url = new URL(href);

  url.searchParams.delete('host');
  url.hash = formatRoomFragment(credentials);

  return url.toString();
};
