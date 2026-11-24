// spec: docs/specs/ui/classic-menu.md#match-return
import { createSignal, onCleanup } from 'solid-js';

import {
  type ChatLine,
  createClassicNetwork,
  type RoomListing,
  type RoomMode,
  type RoomProfile,
  type RoomSettings,
  type RoomSnapshot
} from '../../classic-network/client.ts';
import { BUILD_RELEASE } from '../../engine/versions/build-versions.ts';

/** One live connection to the room directory. */
export type MenuSession = ReturnType<typeof menuSession>;

/** The room directory connection and its live membership, owned by a single menu mount. */
export function menuSession(
  href: string,
  onLaunch: (url: string) => void,
  onFailure: (error: unknown) => void,
  onLost: () => void,
  onRoom: (room: null | RoomSnapshot) => void
) {
  const requestedSim = new URL(href).searchParams.get('sim');
  const configuredSim = import.meta.env.PUBLIC_BOTZIN_SIM_VERSION;
  const client = createClassicNetwork({
    href,
    versions: {
      assets: BUILD_RELEASE.assets,
      client: BUILD_RELEASE.client,
      sim:
        (requestedSim === '' ? null : requestedSim) ??
        (configuredSim === '' ? undefined : configuredSim) ??
        'dev'
    }
  });
  const [channelChat, setChannelChat] = createSignal<readonly ChatLine[]>([]);
  const [rooms, setRooms] = createSignal<readonly RoomListing[]>([]);
  const [room, setRoom] = createSignal<null | RoomSnapshot>(null);
  const [selected, setSelected] = createSignal<null | string>(null);
  const lifetime = new AbortController();
  let epoch = 0;
  let channel: null | number = null;
  let busy = false;
  let launched: null | string = null;

  /** Applies an ordered directory response. Match credentials are consumed only by this page. */
  const accept = (next: null | RoomSnapshot) => {
    if (lifetime.signal.aborted) return;
    onRoom(next);
    setRoom(next);
    if (next?.matchUrl && launched !== next.matchUrl) {
      launched = next.matchUrl;
      onLaunch(launched);
    }
  };
  /** Refreshes the active channel or room without letting a late reply return to an old screen. */
  const refresh = async () => {
    if (busy || lifetime.signal.aborted || launched) return;
    const expected = epoch;
    busy = true;
    try {
      if (room()) {
        const next = await client.poll();
        if (expected === epoch) accept(next);
      } else if (channel !== null) {
        const [found, chat] = await Promise.all([
          client.list(channel),
          client.channelMessages(channel)
        ]);
        if (expected === epoch) {
          setRooms(found);
          setChannelChat(chat);
          if (!found.some((entry) => entry.id === selected()))
            setSelected(null);
        }
      }
    } catch (error) {
      if (expected === epoch) {
        if (
          error instanceof Error &&
          ['Membership expired', 'Room expired'].includes(error.message)
        ) {
          accept(null);
          onLost();
        }
        onFailure(error);
      }
    } finally {
      busy = false;
    }
  };
  const timer = window.setInterval(() => {
    void refresh();
  }, 1500);
  onCleanup(() => {
    // Invalidate any directory read that is still in flight.
    ++epoch;
    lifetime.abort();
    window.clearInterval(timer);
  });
  /** A membership change takes precedence over any list or presence read in flight. */
  const update = async (operation: Promise<RoomSnapshot>) => {
    const current = ++epoch;
    const next = await operation;
    if (current === epoch) accept(next);
    return next;
  };
  return {
    /** Selects a channel and fetches its room advertisements. */
    channel(value: null | number) {
      epoch++;
      channel = value;
      setRooms([]);
      setSelected(null);
      void refresh();
    },
    channelChat,
    /** Adds a line of chat to the selected channel. */
    channelSay: async (nick: string, text: string) => {
      if (channel !== null)
        setChannelChat(await client.channelSay(channel, nick, text));
    },
    /** Creates an original-style named room. */
    create: (
      name: string,
      pass: string,
      nick: string,
      settings: RoomSettings,
      profile: RoomProfile,
      mode: RoomMode = 'normal'
    ) => update(client.create(name, pass, nick, settings, profile, mode)),
    /** Joins the highlighted room. */
    join: (
      id: string,
      pass: string,
      nick: string,
      profile: RoomProfile,
      mode?: RoomMode
    ) => update(client.join(id, pass, nick, profile, mode)),
    /** Removes the other seat after host confirmation. */
    kick: () => update(client.kick()),
    /** Withdraws membership before returning to the channel listing. */
    leave: async () => {
      ++epoch;
      await client.leave();
      accept(null);
      launched = null;
      void refresh();
    },
    /** Collects the selected team and equipment for the shared room. */
    profile: (profile: RoomProfile) => update(client.profile(profile)),
    /** Applies the server's readiness acknowledgement. */
    ready: (value: boolean) => update(client.ready(value)),
    refresh,
    /** Returns to the same room with a fresh ready vote. */
    rematch: async () => {
      const next = await update(client.rematch());
      launched = null;
      return next;
    },
    /** Replaces only the current guest's displayed name on the admitted roster. */
    rename: (nickname: string) => update(client.rename(nickname)),
    /** Restores a room on reload. */
    restore: async (beforeLaunch: (room: RoomSnapshot) => void) => {
      const next = await client.poll();
      if (next && !lifetime.signal.aborted) beforeLaunch(next);
      accept(next);
      return next;
    },
    room,
    rooms,
    /** Sends chat to the admitted players. */
    say: (text: string) => update(client.say(text)),
    selected,
    setSelected,
    /** Publishes host settings. */
    settings: (settings: RoomSettings) => update(client.settings(settings)),
    /** Launches both participants. */
    start: () => update(client.start())
  };
}
