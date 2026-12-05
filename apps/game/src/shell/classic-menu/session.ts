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
import { observeRefresh } from '../revalidation.ts';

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
  onRoom: (room: null | RoomSnapshot) => void,
  confirmedTick?: () => number | undefined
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
  let listing: AbortController | undefined;
  let refreshList: (() => Promise<void> | undefined) | undefined;
  let globalRevision = 0;
  /** Give an unreachable chat service a bounded window before retrying on a later refresh. */
  const chatSignal = () =>
    AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]);
  let launched: null | string = null;
  // Solid stages signal writes until the next flush, so `room()` still returns the left room right after
  // `accept(null)`. `seated` mirrors the accepted room synchronously for the lost-membership check in `refresh`.
  let seated = false;
  /** Own frontier before loss, retained across failed heartbeat requests. */
  let recoveryTick: number | undefined;

  /** Applies an ordered directory response. Match credentials are consumed only by this page. */
  const accept = (next: null | RoomSnapshot) => {
    if (lifetime.signal.aborted) return;
    if (!next?.matchUrl || next.matchUrl !== room()?.matchUrl)
      recoveryTick = undefined;
    onRoom(next);
    seated = next !== null;
    setRoom(next);
    if (next?.matchUrl && !next.away && launched !== next.matchUrl) {
      launched = next.matchUrl;
      onLaunch(launched, next);
    }
  };
  // spec: docs/specs/networking/classic-directory.md#global-lobby-chat
  /** Listings and global chat are visible only in an unseated channel browser. */
  const browsing = () =>
    channel !== null && !client.hasSeat() && reachable() && !tabHidden();
  const refreshGlobalChat = observeRefresh({
    enabled: browsing,
    intervalMs: 5000,
    /** Merge a retained history only while it is newer than local sends. */
    read: async () => {
      const current = globalRevision;
      try {
        const history = await client.globalMessages(chatSignal());
        lifetime.signal.throwIfAborted();
        if (current === globalRevision) setGlobalChat(history);
      } catch {
        // Outages (browser offline or unreachable directory) never block or alert the menu.
      }
    },
    signal: lifetime.signal
  });
  // spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
  /** Poll seated membership even in a hidden tab to keep launches and departures timely. */
  const refresh = async () => {
    if (busy || lifetime.signal.aborted) return;
    const expected = epoch;
    busy = true;
    try {
      if (client.hasSeat()) {
        if (!reachable()) return;
        const recovering = recoveryTick;
        const next = await client.poll(
          recovering ?? confirmedTick?.(),
          recovering !== undefined
        );
        if (recoveryTick === recovering) recoveryTick = undefined;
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
  window.addEventListener(
    'offline',
    () => setDisconnected(!localNetwork && client.hasSeat()),
    {
      signal: lifetime.signal
    }
  );
  observeRefresh({
    /** Membership needs a heartbeat while the tab is hidden and an immediate check after reconnect. */
    enabled: () => reachable() && (seated || client.hasSeat()),
    intervalMs: 1500,
    read: refresh,
    signal: lifetime.signal,
    staleMs: 0
  });
  onCleanup(() => {
    // Invalidate any directory read that is still in flight.
    ++epoch;
    listing?.abort();
    lifetime.abort();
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
    listing?.abort();
    refreshList = undefined;
    channel = value;
    setRooms([]);
    setSelected(null);
    if (value === null) return;
    listing = new AbortController();
    const { signal } = listing;
    refreshList = observeRefresh({
      enabled: browsing,
      intervalMs: 10_000,
      /** A late channel or pre-membership reply cannot replace the active list. */
      read: async () => {
        const expected = epoch;
        try {
          const found = await client.list(value, signal);
          if (expected !== epoch || signal.aborted) return;
          setRooms(found);
          if (!found.some((entry) => entry.id === selected()))
            setSelected(null);
        } catch (error) {
          if (
            !signal.aborted &&
            expected === epoch &&
            reachable() &&
            !(error instanceof TypeError)
          )
            onFailure(error);
        }
      },
      signal
    });
  };
  return {
    /** Leaves the live scene with the seat reserved for re-entry. */
    away: () => {
      launched = null;
      return update(client.away(confirmedTick?.()));
    },
    /** Selects a channel and fetches its room advertisements. */
    channel(value: null | number) {
      selectChannel(value);
      void refreshList?.();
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
    /** Publishes the agreed expiry tick for this host's round. */
    drop: (seat: number, tick: number) => update(client.drop(seat, tick)),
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
      if (lifetime.signal.aborted) return;
      accept(null);
      launched = null;
      selectChannel(channel);
      void refreshList?.();
      void refreshGlobalChat();
    },
    /** Collects the selected team and equipment for the shared room. */
    profile: (profile: RoomProfile) => update(client.profile(profile)),
    // spec: docs/specs/networking/classic-directory.md#ranked-key-registration
    /** Registers the ranked match's per-match key before tick 0; resolves to whether the directory holds it. */
    rankBoundary: client.rankBoundary,
    rankKey: client.rankKey,
    reachable,
    /** Applies the server's readiness acknowledgement. */
    ready: (value: boolean) => update(client.ready(value)),
    /** Reopens this device's reserved launch. */
    reclaim: () => update(client.reclaim()),
    /** Attests the local seat recovered, even if its link loss was shorter than a directory heartbeat. */
    recovered: (frontier: number) => {
      recoveryTick = frontier;
      void refresh();
    },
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
