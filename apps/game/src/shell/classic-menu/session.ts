// spec: docs/specs/ui/classic-menu.md#match-return
import { lanAddress } from '@botzin/transport/lan';
import { createSignal, onCleanup } from 'solid-js';

import {
  type ChatLine,
  type CpuDifficulty,
  createClassicNetwork,
  type RoomListing,
  type RoomMode,
  type RoomProfile,
  type RoomSettings,
  type RoomSnapshot
} from '../../classic-network/client.ts';
import { BUILD_RELEASE } from '../../engine/versions/build-versions.ts';

/**
 * Milliseconds between background refreshes of the room list, global chat and seated poll. The seated poll doubles as
 * the room heartbeat (rooms expire 90 s after the last one), so this stays well under that.
 */
const POLL_INTERVAL_MS = 1500;

/** Whether the tab is in the background, where only the unseated list and chat polling pause. */
const tabHidden = () => document.visibilityState === 'hidden';

/** One live connection to the room directory. */
export type MenuSession = ReturnType<typeof menuSession>;

/** The room directory connection and its live membership, owned by a single menu mount. */
export function menuSession(
  href: string,
  onLaunch: (url: string, room: RoomSnapshot) => void,
  onFailure: (error: unknown) => void,
  onLost: () => void,
  onRoom: (room: null | RoomSnapshot) => void
) {
  const page = new URL(href);
  const localNetwork = page.protocol === 'https:' && lanAddress(page.hostname);
  /** OS internet reachability may be false on an isolated LAN while the host is reachable. */
  const reachable = () => localNetwork || navigator.onLine;
  const requestedSim = page.searchParams.get('sim');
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
  const [globalChat, setGlobalChat] = createSignal<readonly ChatLine[]>([]);
  const [rooms, setRooms] = createSignal<readonly RoomListing[]>([]);
  const [room, setRoom] = createSignal<null | RoomSnapshot>(null);
  const [selected, setSelected] = createSignal<null | string>(null);
  const lifetime = new AbortController();
  const [disconnected, setDisconnected] = createSignal(
    !reachable() && client.hasSeat()
  );
  let restoring: ((value: RoomSnapshot) => void) | undefined;
  let epoch = 0;
  let channel: null | number = null;
  let busy = false;
  let globalBusy = false;
  let globalRevision = 0;
  /** Give an unreachable chat service a bounded window before retrying on a later refresh. */
  const chatSignal = () =>
    AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]);
  let launched: null | string = null;
  // Solid stages signal writes until the next flush, so `room()` still returns the left room right after
  // `accept(null)`. `seated` mirrors the accepted room synchronously for the lost-membership check in `refresh`.
  let seated = false;

  /** Applies an ordered directory response. Match credentials are consumed only by this page. */
  const accept = (next: null | RoomSnapshot) => {
    if (lifetime.signal.aborted) return;
    onRoom(next);
    seated = next !== null;
    setRoom(next);
    if (next?.matchUrl && launched !== next.matchUrl) {
      launched = next.matchUrl;
      onLaunch(launched, next);
    }
  };
  // spec: docs/specs/networking/classic-directory.md#global-lobby-chat
  /** Loads retained global lobby chat without blocking login, navigation, offline play or room discovery. */
  const refreshGlobalChat = async () => {
    if (globalBusy || lifetime.signal.aborted || !reachable()) return;
    globalBusy = true;
    const current = globalRevision;
    try {
      const history = await client.globalMessages(chatSignal());
      lifetime.signal.throwIfAborted();
      if (current === globalRevision) setGlobalChat(history);
    } catch {
      // Outages (browser offline or unreachable directory) never block or alert the menu.
    } finally {
      globalBusy = false;
    }
  };
  // spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
  /**
   * Refreshes the active channel or room without letting a late reply return to an old screen. The timer passes
   * `background` so a hidden tab skips the channel list; a seated poll (the heartbeat and match launch) always runs.
   */
  const refresh = async (background = false) => {
    if (busy || lifetime.signal.aborted) return;
    const expected = epoch;
    busy = true;
    try {
      if (client.hasSeat()) {
        const next = await client.poll();
        if (expected === epoch) {
          setDisconnected(false);
          const restore = restoring;
          restoring = undefined;
          if (next) restore?.(next);
          accept(next);
        }
      } else if (seated) {
        // A failed member command can discover expiry before the next poll.
        accept(null);
        setDisconnected(false);
        onLost();
      } else if (channel !== null) {
        if (!reachable() || (background && tabHidden())) return;
        const found = await client.list(channel);
        if (expected === epoch) {
          setRooms(found);
          if (!found.some((entry) => entry.id === selected()))
            setSelected(null);
        }
      }
    } catch (error) {
      if (expected === epoch) {
        if (error instanceof TypeError || !reachable()) {
          setDisconnected(client.hasSeat());
          return;
        }
        if (
          error instanceof Error &&
          ['Membership expired', 'Room expired'].includes(error.message)
        ) {
          restoring = undefined;
          setDisconnected(false);
          accept(null);
          onLost();
        }
        onFailure(error);
      }
    } finally {
      busy = false;
    }
  };
  void refreshGlobalChat();
  window.addEventListener(
    'offline',
    () => setDisconnected(!localNetwork && client.hasSeat()),
    {
      signal: lifetime.signal
    }
  );
  window.addEventListener(
    'online',
    () => {
      void refresh();
      void refreshGlobalChat();
    },
    { signal: lifetime.signal }
  );
  /** Refetches the list and chat at once when the user returns to the tab, like a query's refetch on window focus. */
  const refetchOnReturn = () => {
    if (tabHidden()) return;
    void refresh();
    if (channel !== null && !client.hasSeat()) void refreshGlobalChat();
  };
  document.addEventListener('visibilitychange', refetchOnReturn, {
    signal: lifetime.signal
  });
  window.addEventListener('focus', refetchOnReturn, {
    signal: lifetime.signal
  });
  const timer = window.setInterval(() => {
    void refresh(true);
    if (channel !== null && !client.hasSeat() && !tabHidden())
      void refreshGlobalChat();
  }, POLL_INTERVAL_MS);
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
    if (current === epoch) {
      setDisconnected(false);
      accept(next);
    }
    return next;
  };
  /** Invalidates list reads when changing channels. */
  const selectChannel = (value: null | number) => {
    epoch++;
    channel = value;
    setRooms([]);
    setSelected(null);
  };
  return {
    /** Selects a channel and fetches its room advertisements. */
    channel(value: null | number) {
      selectChannel(value);
      void refresh();
      if (value !== null) void refreshGlobalChat();
    },
    /** Host only: seats one more CPU on a team. */
    cpu: (team: 1 | 2, difficulty: CpuDifficulty) =>
      update(client.cpu(team, difficulty)),
    /** Host only: changes the difficulty of the CPU at `index`. */
    cpuChange: (index: number, difficulty: CpuDifficulty) =>
      update(client.cpuChange(index, difficulty)),
    /** Host only: removes the CPU at `index`. */
    cpuRemove: (index: number) => update(client.cpuRemove(index)),
    /** Creates an original-style named room. */
    create: (
      name: string,
      pass: string,
      nick: string,
      settings: RoomSettings,
      profile: RoomProfile,
      mode: RoomMode = 'normal'
    ) => update(client.create(name, pass, nick, settings, profile, mode)),
    disconnected,
    // spec: docs/specs/networking/match-report.md#the-finish-request
    /** Sends the match report at the confirmed verdict; resolves to the pending awards, or undefined (no points). */
    finish: client.finish,
    globalChat,
    /** Adds a line of chat to the shared global lobby transcript without letting an older poll overwrite it. */
    globalSay: async (nick: string, text: string) => {
      ++globalRevision;
      const lines = await client.globalSay(nick, text, chatSignal());
      ++globalRevision;
      if (!lifetime.signal.aborted) setGlobalChat(lines);
      return lines;
    },
    hasSeat: client.hasSeat,
    // spec: docs/specs/ui/classic-menu.md#lobby-invites
    /** Looks up the invite independently of background polling and propagates directory errors. */
    async invitedRoom(value: number, id: string) {
      selectChannel(value);
      return (await client.list(value)).find((entry) => entry.id === id);
    },
    /** Joins the highlighted room. */
    join: (
      id: string,
      pass: string,
      nick: string,
      profile: RoomProfile,
      mode?: RoomMode
    ) => update(client.join(id, pass, nick, profile, mode)),
    /** Removes the other seat after host confirmation. */
    kick: (slot: number, publicKey: string) =>
      update(client.kick(slot, publicKey)),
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
    // spec: docs/specs/networking/classic-directory.md#ranked-key-registration
    /** Registers the ranked match's per-match key before tick 0; resolves to whether the directory holds it. */
    rankKey: client.rankKey,
    /** Applies the server's readiness acknowledgement. */
    ready: (value: boolean) => update(client.ready(value)),
    refresh,
    /** Returns to the same room with a fresh ready vote. */
    rematch: async (tick?: number, bytes?: Uint8Array) => {
      launched = null;
      return update(client.rematch(tick, bytes));
    },
    /** Replaces only the current guest's displayed name on the admitted roster. */
    rename: (nickname: string) => update(client.rename(nickname)),
    /** Restores a room on reload. */
    restore: async (beforeLaunch: (room: RoomSnapshot) => void) => {
      if (!client.hasSeat()) return;
      const cached = client.cachedRoom();
      if (cached) {
        beforeLaunch(cached);
        accept(cached);
      } else restoring = beforeLaunch;
      await refresh();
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
