// spec: docs/specs/ui/classic-menu.md#match-return
import {
  type MenuAction as Action,
  ActionStatus,
  MenuAction,
  MenuOverlay,
  MenuScreen
} from '@botzin/classic-menu/classic-menu-wasm';
import {
  DEFAULT_ATTRIBUTES,
  ROOM_TEAM_CAPACITY
} from '@botzin/transport/classic-room';
import { watchStage } from '@botzin/ui-behaviours/scale';
import { Button } from '@botzin/ui/button';
import {
  ChatMarkup,
  ChatTranscript,
  CreditsList,
  MenuNotice,
  menuPart,
  NicknameEditor
} from '@botzin/ui/menu';
import { MessagesContext } from '@botzin/ui/messages';
import { GameRoot } from '@botzin/ui/root';
import { TextField } from '@botzin/ui/text-field';
import { getHotkeyManager } from '@tanstack/hotkeys';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  lazyModule,
  Loading,
  onCleanup,
  onSettled,
  Show,
  untrack
} from 'solid-js';

import type { AccountSession } from '../../account/account-session.ts';
import type { PendingAward } from '../../classic-network/match-report.ts';
import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { PageParams } from '../../pages/_page-params.ts';
import type { GameBus, RankedReport } from '../game-bus.ts';
import type { MenuControl } from './layout.ts';
import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { chooseGuest } from '../../account/account-session.ts';
import {
  readPendingExit,
  requestPendingExit,
  type RoomListing,
  type RoomSettings,
  type RoomSnapshot
} from '../../classic-network/client.ts';
import {
  guestNickname,
  normalizedGuestNickname,
  setGuestNickname
} from '../../classic-network/player-profile.ts';
import { selectBackend, watchBackend } from '../../engine/backends/backend.ts';
import { DEFAULT_SIM } from '../../engine/versions/build-versions.ts';
import { launchStandaloneMatch } from '../../pages/_match-navigation.ts';
import { offlineClient } from '../../pwa/browser.ts';
import { soloMatchUrl } from '../../pwa/solo.ts';
import { FeedbackButton } from '../FeedbackButton.tsx';
import { Game } from '../Game.tsx';
import { useInputMode } from '../input/input-mode.ts';
import { allowLeave, leaveTab } from '../leave-guard.ts';
import { createMotd, MotdContext } from '../motd.ts';
import { menuFit, menuFitMode } from '../touch/menu-fit.ts';
import { useTouchOnly } from '../touch/touch-only.ts';
import { createAuxiliary } from './auxiliary.tsx';
import { ClassicOptions } from './ClassicOptions.tsx';
import { exitBack, menuAction } from './commands.ts';
import { creditsScroll } from './credits.ts';
import {
  actionStatusMessage,
  levelRestrictedMessage,
  menuErrorMessage
} from './feedback.ts';
import {
  type BenchmarkResult,
  BenchmarkResultsOverlay
} from './GraphicsBenchmark.tsx';
import { InventoryPane } from './InventoryPane.tsx';
import { bindLocalAvatar } from './local-avatar.ts';
import { LoginContainer } from './LoginContainer.tsx';
import { ClassicMatchContext } from './match-context.ts';
import { MatchResults } from './MatchResults.tsx';
import { menuArtRoot } from './menu-assets.ts';
import { mountMenuAudio } from './menu-audio.ts';
import {
  menuValue,
  missionName,
  overlays,
  screens,
  settingsOf,
  syncLobbySettings
} from './menu-values.ts';
import { type MenuBindings, MenuControls } from './MenuControls.tsx';
import { soloMap } from './offline-view.ts';
import { OfflineContainer } from './OfflineContainer.tsx';
import { onboarded } from './onboarding/experience.ts';
import { OnboardingContainer } from './OnboardingContainer.tsx';
import {
  optionLeverGroups,
  optionsClassicOnly,
  setOptionLever
} from './option-levers.ts';
import { RankContainer } from './RankContainer.tsx';
import {
  CreateRoomSandboxToggle,
  missionBannerFile,
  renderRoomVisual,
  RoomModeFlag,
  RoomShareButton
} from './RoomVisuals.tsx';
import {
  confirmedResult,
  roundHistory,
  type ScoreRow
} from './round-history.ts';
import { SandboxPanel } from './SandboxPanel.tsx';
import { ServerList } from './ServerCard.tsx';
import { menuSession } from './session.ts';
import { controlShown } from './visible.ts';

// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
/** The menu's touch chunk (keyboard, long-press titles, touch CSS), fetched only on a touch-only device. */
const menuTouch = lazyModule(() => import('../touch/menu-touch.ts'));

// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
/** The rotate hint, fetched only when a touch-only phone is held upright. */
const RotateHint = lazy(() => import('@botzin/ui/touch'), {
  export: 'RotateHint'
});

// spec: docs/specs/ui/gamepad.md#outside-the-match
/** The menu's pad navigation (focus ring, press feedback, on-screen keyboard), fetched the first time a pad is used. */
const PadMenu = lazy(() => import('../pad-menu/PadMenuContainer.tsx'), {
  export: 'PadMenuContainer'
});

/** Points one Avatar attribute arrow click moves; Shift-click moves one (owner, 2026-11-30). */
const ATTRIBUTE_CLICK_STEP = 10;
/**
 * How long after the directory answered a match report the account standing is asked for again, in milliseconds: the
 * pending award is written by then (ADR 0062, section 4).
 */
const STANDING_REFRESH_MS = 2000;

/** Checks whether an action edits host-owned room settings in the lobby. */
const isRoomSettingAction = (key: Action) =>
  key >= MenuAction.LobbySelectMission && key <= MenuAction.LobbyToggleWind;

/** Checks whether two room settings snapshots agree on every field. */
const sameRoomSettings = (a: RoomSettings, b: RoomSettings) =>
  a.bots === b.bots &&
  a.channel === b.channel &&
  a.map === b.map &&
  a.turnSeconds === b.turnSeconds &&
  a.wind === b.wind;

/** Owns the Rust menu handle, the room connection and the mounted match for one tab. */
export function MenuContainer(props: {
  /** The optional account (T-507); absent when the account core could not load. */
  readonly account?: AccountSession;
  readonly data: MenuData;
  readonly navigation: MenuNavigation;
  readonly notice?: string;
  /** A password-reset link's token (the login screen opens in reset mode). */
  readonly resetToken?: string;
  /** Opens the login screen first (a guest without a room link who has not chosen guest play in this tab). */
  readonly startOnLogin?: boolean;
  /** An e-mail verification link's token (the login screen verifies it and logs in). */
  readonly verifyToken?: string;
}) {
  const { data, navigation } = untrack(() => ({
    data: props.data,
    navigation: props.navigation
  }));
  const controller = data.module.createMenu();
  onCleanup(controller.dispose);
  const saveProfile = bindLocalAvatar(controller);
  // spec: docs/specs/game/classic-menu.md#owner-exceptions
  // Before the first snapshot is read, so the login screen is the first frame.
  if (untrack(() => props.startOnLogin))
    controller.dispatch(MenuAction.OpenLogin, 0, 0);
  const [state, setState] = createSignal(controller.snapshot());
  // spec: docs/specs/networking/accounts.md#progression
  // The account's committed points and level replace the local ones (ADR 0062). They only grey the room buttons and
  // fill InfoGui; the room directory enforces the gate from the account service's ticket.
  createEffect(
    () => props.account?.standing(),
    (standing) => {
      if (!standing) return;
      if (controller.setStanding(standing.points, standing.level)) {
        saveProfile();
        setState(controller.snapshot());
      }
    }
  );
  const initialTitle = document.title;
  onCleanup(() => {
    document.title = initialTitle;
  });
  createEffect(
    () => {
      const current = state();
      if (current.overlay === MenuOverlay.EndGame) return m.menu_results();
      switch (current.screen) {
        case MenuScreen.GameLobby:
          return current.lobby.ready ? m.menu_ready() : m.tab_waiting();
        case MenuScreen.InMatch:
          return m.menu_buddy_playing();
        case MenuScreen.ServerList:
          return m.tab_rooms();
        default:
          return '';
      }
    },
    (status) => {
      document.title = status ? status + ' · Botzin' : initialTitle;
    }
  );
  const [fields, setFields] = createSignal<Record<string, string>>({});
  const [passwordRoom, setPasswordRoom] = createSignal<RoomListing>();
  const [locked, setLocked] = createSignal(false);
  const [sandbox, setSandbox] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [dialog, setDialog] = createSignal('');
  const [message, setMessage] = createSignal(untrack(() => props.notice) ?? '');
  const [match, setMatch] = createSignal<null | PageParams>(null);
  const [results, setResults] = createSignal<readonly ScoreRow[]>([]);
  // spec: docs/specs/networking/match-report.md#results
  /** The pending awards the directory answered the match report with, by seat (T-528); empty until it answers. */
  const [awards, setAwards] = createSignal<ReadonlyMap<number, PendingAward>>(
    new Map()
  );
  const [benchmarkResult, setBenchmarkResult] = createSignal<BenchmarkResult>();
  const [restoredResult, setRestoredResult] = createSignal(false);
  const history = roundHistory();
  let round: null | string = null;
  let exitRequested = false;
  let restoring = false;
  // spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
  const touchOnly = useTouchOnly();
  // spec: docs/specs/ui/gamepad.md#outside-the-match
  const input = useInputMode(touchOnly);
  /** Becomes true the first time a pad is used on this page; the pad navigation chunk loads then and stays. */
  const [padUsed, setPadUsed] = createSignal(false);
  createEffect(
    () => input.mode() === 'gamepad',
    (on) => {
      if (on) setPadUsed(true);
    }
  );
  const [stageSize, setStageSize] = createSignal({
    cssHeight: 600,
    cssWidth: 800
  });
  const fitMode = createMemo(() =>
    menuFitMode(stageSize().cssWidth, stageSize().cssHeight, touchOnly())
  );
  const box = createMemo(() =>
    menuFit(stageSize().cssWidth, stageSize().cssHeight, touchOnly())
  );
  const [nick, setNick] = createSignal(guestNickname(window, m.menu_guest()));
  const [draftNick, setDraftNick] = createSignal('');
  const [renameError, setRenameError] = createSignal('');
  const auxiliary = createAuxiliary({
    /** Reads the current edit buffer for an original input control. */
    field: (key) => fields()[key] ?? '',
    module: data.module,
    /** Returns the nickname used by this tab. */
    nick,
    /** Close the in-match Options overlay after applying video preferences. */
    onGraphicsApplied: () => {
      if (state().overlay === MenuOverlay.InGameOptions) apply(MenuAction.Back);
    },
    report: setMessage,
    /** Selects the options pane in the WASM snapshot. */
    tab: () => state().optionsTab
  });
  let stage: HTMLElement | undefined;
  let frame: HTMLElement | undefined;
  let bus: GameBus | null = null;
  let returnTimer: ReturnType<typeof setTimeout> | undefined;
  let deferred: (() => void) | undefined;
  let alive = true;
  const [pendingSettings, setPendingSettings] =
    createSignal<null | RoomSettings>(null);
  let activeRoomId: null | string = null;
  let acknowledgedReady: boolean | undefined;
  let stagedSettings: null | RoomSettings = null;
  let queuedSettings: null | RoomSettings = null;
  let settingsFlush: null | Promise<boolean> = null;
  let settingsRevision = 0;
  let requestPending = false;
  onCleanup(() => {
    alive = false;
    clearTimeout(returnTimer);
  });
  /** Updates both the synchronous staged copy and reactive signal for pending host settings. */
  const stageSettings = (value: null | RoomSettings) => {
    stagedSettings = value;
    setPendingSettings(value);
  };
  /** Discards staged local host settings so the UI follows authoritative room state. */
  const clearPendingSettings = () => {
    ++settingsRevision;
    queuedSettings = null;
    stageSettings(null);
  };
  /** Applies an original menu action and refreshes its typed view exactly once. */
  const apply = (action: Action, a = 0, b = 0) => {
    const status = controller.dispatch(action, a, b);
    if (status === 0) saveProfile();
    setState(controller.snapshot());
    if (status !== 0)
      setMessage(
        status === ActionStatus.LevelRestricted &&
          action === MenuAction.OpenServerList &&
          a >= 1 &&
          a <= 3
          ? levelRestrictedMessage(controller.profileLevel(), a)
          : actionStatusMessage(status)
      );
    return status === 0;
  };
  const [experienceChosen, setExperienceChosen] = createSignal(false);
  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  /** Whether this page draws on the WebGL 2 fallback, which has no Classic or Modern choice to offer. */
  const [classicOnly, setClassicOnly] = createSignal(optionsClassicOnly());
  void selectBackend().then((backend) => setClassicOnly(backend === 'webgl2'));
  onCleanup(watchBackend((backend) => setClassicOnly(backend === 'webgl2')));
  // spec: docs/specs/ui/classic-menu.md#onboarding
  /** A player whose profile has not chosen picks a starting experience once, before any menu screen. */
  const onboarding = () =>
    !experienceChosen() &&
    !match() &&
    state().screen !== MenuScreen.Login &&
    !classicOnly() &&
    !onboarded();
  /** Leaves the login screen for the main menu and keeps it closed for this tab. */
  const continueAsGuest = () => {
    chooseGuest(window.sessionStorage);
    apply(MenuAction.ContinueAsGuest);
  };
  /** Reconciles the WASM edit lock before Solid publishes the directory snapshot. */
  const syncReady = (ready: boolean) => {
    const local = controller.snapshot();
    if (local.screen === MenuScreen.GameLobby && local.lobby.ready !== ready)
      apply(MenuAction.LobbyToggleReady);
  };
  /** Enforces host revocations on settings, roster and membership changes. */
  const acceptRoom = (room: null | RoomSnapshot) => {
    if (
      !room ||
      !room.host ||
      room.roundActive ||
      room.phase !== 'room' ||
      (activeRoomId !== null && room.id !== activeRoomId)
    )
      clearPendingSettings();
    activeRoomId = room?.id ?? null;
    const local = controller.snapshot();
    if (
      room &&
      local.screen === MenuScreen.GameLobby &&
      local.lobby.isAdmin !== room.host
    ) {
      apply(MenuAction.LeaveLobby);
      apply(
        room.host ? MenuAction.HostGame : MenuAction.JoinGame,
        room.name.length
      );
    }
    acknowledgedReady = room?.players[room.slot]?.ready;
    syncReady(acknowledgedReady ?? false);
    if (room?.phase === 'playing' && room.seats)
      bus?.emit({
        host: room.hostSlot ?? 0,
        seats: room.seats,
        type: 'match/seat-presence'
      });
    if (room?.phase === 'playing' && room.rankEpochs) {
      for (const { epoch, key, slot } of room.rankEpochs)
        bus?.emit({ epoch, key, seat: slot, type: 'match/rank-epoch-key' });
    }
    if (room?.phase === 'playing' && room.departures) {
      for (const { bytes, slot, tick } of room.departures) {
        bus?.emit({
          seat: slot,
          tick,
          type: 'match/player-departed',
          ...(bytes ? { bytes } : {})
        });
      }
    }
    if (untrack(match) && room?.phase === 'room') untrack(finish);
  };
  /** Disposes a finished or expired round and restores the public menu URL. */
  const clearMatch = () => {
    clearTimeout(returnTimer);
    setResults([]);
    setRestoredResult(false);
    round = null;
    restoring = false;
    setPeerOffline(false);
    setMatch(null);
    navigation.home();
  };
  const session = menuSession(
    navigation.href,
    (href, room) => {
      // The directory notifies this tab outside Solid's render cycle.
      if (!alive || untrack(match)) return;
      if (!apply(MenuAction.MatchLaunchConfirmed)) return;
      // Each seat's allocation comes from the room snapshot, in roster order; the URL carries none (T-506).
      const url = navigation.play(href, {
        seats: [
          ...room.players.map((player) => player.attributes),
          // CPU seats follow the players; the simulation rolls theirs (spec: cpu-players.md#rooms).
          ...room.cpus.map(() => DEFAULT_ATTRIBUTES)
        ]
      });
      const launch = new URLSearchParams(url.hash.slice(1)).get('r');
      exitRequested =
        !!launch && !!readPendingExit(window.localStorage, launch);
      round = url.match?.type === 'sandbox' ? null : launch;
      setMatch(
        room.mode === 'sandbox' && room.players.length === 1 && url.match
          ? { ...url, match: { ...url.match, soloRoomSandbox: true } }
          : url
      );
      const saved = round && history.find(round);
      if (saved) {
        setRestoredResult(true);
        showResults(saved.rows);
      }
    },
    (error) => setMessage(menuErrorMessage(error, data)),
    () => {
      const screen = controller.snapshot().screen;
      if (screen === MenuScreen.InMatch) {
        apply(MenuAction.MatchLeaveToServerList);
        setDialog('');
        clearMatch();
      } else if (screen === MenuScreen.GameLobby) apply(MenuAction.LeaveLobby);
    },
    acceptRoom,
    () => {
      const net = bus?.getState().net;
      return net?.status === 'playing'
        ? (net.certifiedTick ?? net.confirmedTick)
        : undefined;
    }
  );
  /** Projects staged host setting edits over the latest authoritative room snapshot. */
  const displayedRoom = createMemo(() => {
    const current = session.room();
    const pending = pendingSettings();
    return current && pending ? { ...current, settings: pending } : current;
  });
  const optionsTab = createMemo(() => state().optionsTab);
  const shopTab = createMemo(() => state().avatar.shopTab);
  const [peerOffline, setPeerOffline] = createSignal(false);
  const welcome = m.menu_motd();
  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  /** The welcome as drawn: the WebGL 2 fallback has no remastered settings to point at. */
  const shownWelcome = () => (classicOnly() ? m.menu_motd_classic() : welcome);
  const motd = createMotd(
    () =>
      session.disconnected() || peerOffline()
        ? m.menu_reconnecting()
        : session.room()?.away
          ? m.menu_rejoin_reserved()
          : undefined,
    [welcome]
  );
  /** Reads the latest queued settings across async boundaries. */
  const nextQueuedSettings = () => queuedSettings;
  /** Reads whether the menu mount is still active across async boundaries. */
  const isMounted = () => alive;
  /** Publishes staged host settings sequentially without disabling room controls, coalescing rapid edits. */
  const flushRoomSettings = async (): Promise<boolean> => {
    let ok = true;
    try {
      while (isMounted()) {
        const target = nextQueuedSettings();
        if (!target) break;
        const sentRevision = settingsRevision;
        queuedSettings = null;
        const updated = await session.settings(target);
        if (!isMounted()) return false;
        if (settingsRevision === sentRevision && !nextQueuedSettings()) {
          stageSettings(null);
          if (
            updated.host &&
            !sameRoomSettings(
              settingsOf(controller.snapshot(), data),
              updated.settings
            )
          ) {
            syncLobbySettings(controller, data, updated.settings);
            setState(controller.snapshot());
          }
        }
      }
    } catch (error) {
      ok = false;
      if (isMounted()) {
        clearPendingSettings();
        const current = session.room();
        if (current?.host) {
          syncLobbySettings(controller, data, current.settings);
          setState(controller.snapshot());
        }
        setMessage(menuErrorMessage(error, data));
      }
    } finally {
      settingsFlush = null;
    }
    return ok;
  };
  /** Applies one host room-setting edit immediately and queues its directory sync. */
  const updateRoomSetting = (key: Action, a = 0, b = 0) => {
    if (requestPending) return;
    const room = session.room();
    if (!room?.host || room.roundActive) return;
    const base = stagedSettings ?? room.settings;
    if (!syncLobbySettings(controller, data, base)) {
      setState(controller.snapshot());
      setMessage(
        menuErrorMessage(new Error('Room settings unavailable'), data)
      );
      return;
    }
    if (!apply(key, a, b)) return;
    const next = settingsOf(controller.snapshot(), data);
    ++settingsRevision;
    stageSettings(next);
    queuedSettings = next;
    settingsFlush ??= flushRoomSettings();
  };
  /** Serializes input while a room operation is awaiting acknowledgement. */
  const request = async (
    op: () => Promise<unknown>,
    options?: { readonly ignoreSettingsError?: boolean }
  ) => {
    // Signal writes are staged, so the lock must also cover events in the same turn.
    if (requestPending) return;
    requestPending = true;
    setBusy(true);
    try {
      const pending = settingsFlush;
      if (pending) {
        const ok = await pending;
        if (!alive || (!ok && !options?.ignoreSettingsError)) return;
      }
      await op();
    } catch (error) {
      if (alive) setMessage(menuErrorMessage(error, data));
    } finally {
      requestPending = false;
      if (alive) setBusy(false);
    }
  };
  /** Returns to the live room, disposing the engine before the next round. */
  const returnToRoom = async () => {
    clearTimeout(returnTimer);
    try {
      await session.rematch();
    } catch (error) {
      // spec: docs/specs/networking/classic-directory.md#match-report-and-awards
      // A counted match's report deletes its room (ADR 0062): the directory answers `Room expired`, and the players
      // go back to the room list without an error notice.
      if (error instanceof Error && error.message === 'Room expired') {
        apply(MenuAction.MatchLeaveToServerList);
        clearMatch();
        return;
      }
      if (!(error instanceof TypeError) && navigator.onLine) throw error;
    }
    apply(MenuAction.MatchReturnToLobby);
    clearMatch();
  };
  /** A reload can present the saved scoreboard for this same launch before returning to its room. */
  const showResults = (rows: readonly ScoreRow[]) => {
    setResults(rows);
    apply(MenuAction.MatchShowEndGame);
    setDialog('');
    clearTimeout(returnTimer);
    returnTimer = setTimeout(() => {
      void request(returnToRoom);
    }, 10000);
  };
  /**
   * Sends a ranked match's report to the room directory (T-528; never awaited by the UI): its answer fills the Bonus and
   * Créditos columns, then the account standing is asked for again. Offline or an error leaves them at 0 (no points,
   * ADR 0062 "Offline").
   */
  // spec: docs/specs/networking/match-report.md#the-finish-request
  const reportMatch = (report: RankedReport) => {
    void session.finish(report).then((pending) => {
      if (!alive || pending === undefined) return;
      setAwards(new Map(pending.map((award) => [award.seat, award])));
      setTimeout(() => {
        if (alive) void props.account?.refreshStanding();
      }, STANDING_REFRESH_MS);
    });
  };
  /** Quitting before the verdict shows the live scoreboard without recording a completed match. */
  const finish = () => {
    if (!match() || controller.snapshot().overlay === MenuOverlay.EndGame)
      return;
    round = null;
    showResults(bus?.getState().match?.clients ?? []);
  };
  const owner = {
    /** The game bus is valid for this mount only. */
    attach(value: GameBus) {
      setPeerOffline(restoring);
      bus = value;
      setAwards(new Map());
      const stopReport = value.onEvent((event) => {
        if (event.type === 'match/rank-loss')
          session.rankBoundary({
            epoch: event.epoch,
            from: event.from,
            op: 'rankLoss',
            slot: event.seat
          });
        if (event.type === 'match/rank-resume')
          session.rankBoundary({
            epoch: event.epoch,
            op: 'rankResume',
            to: event.to,
            ...(event.key ? { key: event.key } : {})
          });
        if (event.type === 'match/rank-recover')
          session.recovered(event.frontier);
        if (event.type === 'match/drop-expired')
          void session.drop(event.seat, event.tick).catch(() => undefined);
        if (event.type === 'match/report') reportMatch(event.report);
        // spec: docs/specs/networking/classic-directory.md#ranked-key-registration
        // The ranked key goes to the directory before tick 0 and is never awaited: a failure leaves the round unranked.
        if (event.type === 'match/rank-key')
          void session.rankKey(event.registration);
      });
      const confirmed = confirmedResult();
      let saved = false;
      const stopExit = value.onEvent((event) => {
        if (event.type !== 'match/left-round') return;
        untrack(finish);
        void session.rematch(event.tick, event.bytes).catch(() => undefined);
      });
      const stop = value.subscribe(() => {
        const game = value.getState();
        if (
          game.net?.status === 'playing' ||
          (!game.net && game.match !== null)
        )
          restoring = false;
        setPeerOffline(restoring || game.net?.status === 'reconnecting');
        // The rollback HUD can show a predicted final tick before all seats have confirmed it.
        if (!saved) {
          const result = confirmed(game.match, game.net);
          if (result) {
            if (round) history.save({ ...result, round });
            saved = true;
            untrack(() => {
              showResults(result.rows);
            });
            return;
          }
        }
        if (
          !exitRequested &&
          (game.net?.status === 'left' ||
            game.net?.status === 'failed' ||
            (!game.net && game.match?.phase === 'over'))
        )
          untrack(finish);
      });
      return () => {
        stopReport();
        stopExit();
        stop();
        bus = null;
      };
    },
    /** Escape is delivered on release by the match hotkey scope. */
    escape: () => {
      if (!state().overlay) apply(MenuAction.MatchOpenEscape);
    },
    /** Current scoring rows for the result overlay. */
    scores: () => bus?.getState().match ?? null
  };
  /** Opens a confirmation overlay without executing the underlying action twice. */
  const confirm = (text: string, action: () => void) => {
    deferred = action;
    setMessage(text);
    setDialog('confirm');
  };
  /** Updates one original edit control without discarding other entries. */
  const setField = (key: string, value: string) =>
    setFields((previous) => ({ ...previous, [key]: value }));
  /** Finds the seat assigned to this tab. */
  const currentPlayer = () => {
    const room = session.room();
    return room?.players[room.slot];
  };
  /** Reads the most recently acknowledged vote. */
  const currentReady = () => currentPlayer()?.ready ?? state().lobby.ready;
  /** Collects the selected team and equipment for the shared room. */
  const profile = (team: number) => ({
    // The player's own allocation, independent of the bot; the room service refuses an invalid one (INV-NET-008).
    // spec: docs/specs/game/player-attributes.md#validation
    attributes: controller.attributes(),
    botDef:
      data.module.catalog.find(
        (i) => i.id === controller.snapshot().avatar.selectedBotId
      )?.className ?? 'Bot01Shape',
    items: controller.snapshot().equippedItemIds.flatMap((id) => {
      const item = data.module.catalog.find((i) => i.id === id);
      return item && item.category !== 2 ? [item.className] : [];
    }),
    team
  });
  // spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
  /** Validates the local kit in WASM before forwarding its vote to the directory. */
  const toggleReady = async () => {
    const { ready: before, team } = controller.snapshot().lobby;
    if (!apply(MenuAction.LobbyToggleReady)) return;
    try {
      if (!before) {
        // A failed profile write leaves the local edit intact. Retry it before voting on that kit.
        const kit = profile(team);
        const seat = currentPlayer();
        if (
          seat?.team !== kit.team ||
          seat.botDef !== kit.botDef ||
          seat.items.length !== kit.items.length ||
          kit.items.some((item, index) => item !== seat.items[index])
        )
          await session.profile(kit);
      }
      if (alive) await session.ready(!before);
    } catch (error) {
      if (alive) syncReady(acknowledgedReady ?? before);
      throw error;
    }
  };
  /** Admits the guest before switching to the original lobby screen. */
  const join = async (listing: RoomListing, password: string) => {
    if (!apply(MenuAction.PrepareRoomKit)) return;
    const room = await session.join(
      listing.id,
      password,
      nick(),
      profile(2),
      listing.mode
    );
    apply(MenuAction.JoinGame);
    const seat = room.players[room.slot];
    if (seat && controller.snapshot().lobby.team !== seat.team)
      apply(MenuAction.LobbyChangeTeam);
    setDialog('');
  };
  /** Uses the clicked room directly so a staged selection cannot open the previous room. */
  const openRoom = async (listing?: RoomListing) => {
    if (!listing) throw new Error('Room unavailable');
    if (listing.locked) {
      setPasswordRoom(listing);
      setField('txtgamepass', '');
      setDialog('password');
    } else await join(listing, '');
  };
  /** Submits the password for the listing that opened the prompt. */
  const submitPassword = async () => {
    const listing = passwordRoom();
    if (listing) await join(listing, fields().txtgamepass ?? '');
  };
  // spec: docs/specs/ui/classic-menu.md#lobby-invites
  /** Copies the public invite during the button's clipboard activation. */
  const shareLobby = async (room: RoomSnapshot) => {
    const inviter = room.players[room.slot];
    if (!inviter) return;
    const url = navigation.shareLobby(
      room.id,
      room.settings.channel,
      inviter.nickname,
      missionName(data, room.settings.map),
      room.players.length,
      missionBannerFile(room.settings.map)
    );
    try {
      await navigator.clipboard.writeText(url);
      if (alive) setMessage(m.menu_share_copied());
    } catch {
      if (alive) setMessage(m.menu_share_manual({ url }));
    }
  };
  let sendingGlobalChat = false;
  const [chatFailed, setChatFailed] = createSignal(false);
  /** A delayed chat acknowledgement leaves navigation and newly typed drafts alone. */
  const sendGlobalChat = async () => {
    const draft = fields().ServerLobbyChatEdit;
    if (sendingGlobalChat || !draft?.trim()) return;
    sendingGlobalChat = true;
    try {
      await session.globalSay(nick(), draft.trim());
      if (alive) {
        if (fields().ServerLobbyChatEdit === draft)
          setField('ServerLobbyChatEdit', '');
        setChatFailed(false);
      }
    } catch {
      if (alive) setChatFailed(true);
    } finally {
      sendingGlobalChat = false;
    }
  };
  /** Dispatches input from named and unnamed original controls. */
  const activate = async (c: MenuControl, shift = false) => {
    if (c.name === 'PlayerNick') {
      setDraftNick(nick());
      setRenameError('');
      setDialog('nickname');
      return;
    }
    if (await auxiliary.activate(c)) return;
    const command = c.fields.command ?? '';
    const action = menuAction(command);
    const room = session.room();
    if (command === 'gameLobbySendChat();' || c.name === 'GameLobbyChatEdit') {
      const text = fields().GameLobbyChatEdit?.trim();
      if (text) {
        await session.say(text);
        setField('GameLobbyChatEdit', '');
      }
      return;
    }
    if (command === 'CreateGameDlg.togglePass();') {
      setLocked(!locked());
      setField('txtgamepass', '');
      return;
    }
    if (command === 'CreateGameDlg.hostGame();' || c.name === 'txtgamename') {
      const name = (fields().txtgamename ?? nick()).trim();
      if (name.length < 2 || !apply(MenuAction.PrepareRoomKit)) return;
      const settings = settingsOf(controller.snapshot(), data);
      const kit = profile(1);
      /** Starts the normal match entry with the human and CPU allocations in this tab's history. */
      const playLocal = async () => {
        const release = offlineClient().state().release;
        const map =
          release && !release.maps.includes(settings.map)
            ? (soloMap(release.maps) ?? settings.map)
            : settings.map;
        await launchStandaloneMatch(
          window,
          soloMatchUrl(navigation.href, {
            botDef: kit.botDef,
            channel: settings.channel,
            items: kit.items,
            map,
            sim: release?.sim ?? DEFAULT_SIM
          }),
          { local: kit.attributes, seats: [kit.attributes, DEFAULT_ATTRIBUTES] }
        );
      };
      if (!session.reachable()) {
        await playLocal();
        return;
      }
      let created: RoomSnapshot;
      try {
        created = await session.create(
          name,
          locked() ? (fields().txtgamepass ?? '') : '',
          nick(),
          settings,
          kit,
          sandbox() ? 'sandbox' : 'normal'
        );
      } catch (error) {
        if (!(
          error instanceof TypeError ||
          (error instanceof DOMException && error.name === 'TimeoutError')
        ))
          throw error;
        await playLocal();
        return;
      }
      apply(MenuAction.HostGame, name.length);
      if (created.players[0]?.team !== controller.snapshot().lobby.team)
        apply(MenuAction.LobbyChangeTeam);
      return;
    }
    if (command === 'ServerListMenuGui.join();') {
      await openRoom(
        session.rooms().find((entry) => entry.id === session.selected())
      );
      return;
    }
    if (command === 'Canvas.pushDialog(KickPlayerDlg);') {
      setField('KickList', '');
      setDialog('kickPlayerDlg.gui');
      return;
    }
    if (command === 'Canvas.popDialog(KickPlayerDlg);') {
      setDialog('');
      return;
    }
    if (command === 'KickPlayerDlg.askKick();') {
      const key = fields().KickList;
      const slot =
        room?.players.findIndex((player) => player.publicKey === key) ?? -1;
      const name = room?.players[slot]?.nickname;
      if (key && name && slot > 0)
        confirm(m.menu_kick() + ' ' + name + '?', () => {
          void untrack(() => request(() => session.kick(slot, key)));
        });
      return;
    }
    if (command === 'OpenBuddyList();') {
      void auxiliary.refreshBuddies();
      setDialog('buddyListDlg.gui');
      return;
    }
    if (command.startsWith('Canvas.pushDialog(FindContactsDlg)')) {
      setDialog('findContactsDlg.gui');
      return;
    }
    if (command.startsWith('Canvas.popDialog(FindContactsDlg)')) {
      setDialog('buddyListDlg.gui');
      return;
    }
    if (command.startsWith('Canvas.popDialog(BuddyListDlg)')) {
      setDialog('');
      return;
    }
    if (command === 'escapeFromGame();') {
      confirm(m.MsgEndMissionMsg(), () => {
        untrack(() => {
          const launch = new URLSearchParams(match()?.hash.slice(1)).get('r');
          if (!launch) {
            finish();
            void session.rematch().catch(() => undefined);
            return;
          }
          if ((session.room()?.players.length ?? 0) > 1) {
            exitRequested = true;
            const away = session.away();
            apply(MenuAction.MatchReturnToLobby);
            clearMatch();
            void away.catch((error: unknown) => {
              if (alive && !(error instanceof TypeError))
                setMessage(menuErrorMessage(error, data));
            });
            return;
          }
          exitRequested = true;
          requestPendingExit(window.localStorage, launch);
          apply(MenuAction.MatchCloseOverlay);
          bus?.emit({ type: 'match/leave-round' });
        });
      });
      return;
    }
    if (command === 'inGameQuit();') {
      confirm(m.MsgInGameQuitMsg(), () => {
        if ((session.room()?.players.length ?? 0) > 1)
          void session.away().catch(() => undefined);
        allowLeave(() => {
          leaveTab(window);
        });
      });
      return;
    }
    if (command === 'quit();') {
      // spec: docs/specs/ui/classic-menu.md#leaving-the-page
      // A screen with a Back control never reaches here: `bindings.activate` already ran that control instead.
      if (benchmarkResult()) setBenchmarkResult(undefined);
      else if (message() || dialog()) {
        deferred = undefined;
        setMessage('');
        setDialog('');
      } else if (
        controller.snapshot().screen === MenuScreen.MainMenu &&
        controller.snapshot().overlay === MenuOverlay.None
      )
        leaveTab(window);
      return;
    }
    if (!action) return;
    const [key, a, b] = action;
    if (key === MenuAction.LobbyStartMission) {
      if (session.room()?.away) await session.reclaim();
      else await session.start();
      return;
    }
    if (key === MenuAction.LobbyToggleReady) {
      await toggleReady();
      return;
    }
    if (key === MenuAction.AvatarChangeAttr) {
      // spec: docs/specs/game/player-attributes.md#avatar-screen
      // One click moves ten points, Shift-click one; a step stops early at the floor, the cap or an empty pool.
      if (!apply(key, a, b)) return;
      const steps = shift ? 1 : ATTRIBUTE_CLICK_STEP;
      for (let step = 1; step < steps; step++)
        if (controller.dispatch(key, a, b) !== 0) break;
      saveProfile();
      setState(controller.snapshot());
      return;
    }
    if (key === MenuAction.LeaveLobby) await session.leave();
    if (!apply(key, a, b)) return;
    if (key === MenuAction.OpenServerList)
      session.channel(controller.snapshot().roomLevel);
    if (key === MenuAction.OpenCreateGame) {
      setLocked(false);
      setSandbox(false);
      setField('txtgamename', nick());
      setField('txtgamepass', '');
    }
    if (
      key === MenuAction.Back &&
      controller.snapshot().screen === MenuScreen.MainMenu
    )
      session.channel(null);
    if (
      room &&
      key >= MenuAction.LobbyChangeTeam &&
      key <= MenuAction.LobbyToggleItem
    )
      try {
        await session.profile(profile(controller.snapshot().lobby.team));
      } catch (error) {
        if (
          key === MenuAction.LobbyChangeTeam &&
          controller.snapshot().lobby.team !== currentPlayer()?.team
        )
          apply(MenuAction.LobbyChangeTeam);
        throw error;
      }
  };
  let audio: ReturnType<typeof mountMenuAudio> | undefined;
  createEffect(
    () => match() === null,
    (active) => audio?.setMenu(active)
  );
  onSettled(() => {
    if (stage && typeof Audio !== 'undefined') {
      audio = mountMenuAudio(stage, untrack(match) === null);
    }
    return () => audio?.dispose();
  });
  onSettled(() => {
    if (!stage) return undefined;
    void request(async () => {
      const invite = navigation.invite;
      if (invite) navigation.home();
      if (invite && !session.hasSeat()) {
        if (invite.channel === undefined || !/^[a-f0-9]{32}$/u.test(invite.id))
          throw new Error('Room unavailable');
        if (!apply(MenuAction.OpenServerList, invite.channel)) return;
        const listing = await session.invitedRoom(invite.channel, invite.id);
        if (alive) await openRoom(listing);
        return;
      }
      await session.restore((room) => {
        if (invite && invite.id !== room.id)
          setMessage(m.menu_error_leave_room_first());
        restoring = room.phase === 'playing' && room.players.length > 1;
        apply(MenuAction.OpenServerList, room.settings.channel);
        session.channel(room.settings.channel);
        apply(
          room.host ? MenuAction.HostGame : MenuAction.JoinGame,
          room.name.length
        );
        const self = room.players[room.slot];
        if (self && self.team !== controller.snapshot().lobby.team)
          apply(MenuAction.LobbyChangeTeam);
      });
    });
    const stop = watchStage(stage, ({ cssHeight, cssWidth }) =>
      setStageSize({ cssHeight, cssWidth })
    );
    return stop;
  });
  // spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
  // The touch chunk lives while the device is touch-only; a desktop never fetches it.
  createEffect(
    () => touchOnly(),
    (on) => {
      const target = stage;
      if (!on || !target) return undefined;
      let live = true;
      let stop: (() => void) | undefined;
      void menuTouch().then(({ mountMenuTouch }) => {
        if (live) stop = mountMenuTouch(target);
      });
      return () => {
        live = false;
        stop?.();
      };
    }
  );
  /** The Rust snapshot and acknowledged directory values feed the original control names. */
  const bindings: MenuBindings = {
    /** Serializes a click against pending room requests. */
    activate(clicked, shift) {
      if (
        clicked.name === 'ServerLobbyChatEdit' ||
        clicked.fields.command === 'ServerLobbyChatEdit.sendMsg();'
      ) {
        void untrack(sendGlobalChat);
        return;
      }
      // spec: docs/specs/ui/classic-menu.md#leaving-the-page
      // The top-bar Exit becomes the open screen's Back control at click time, so both take one path from here on.
      const back =
        clicked.fields.command === 'quit();' &&
        !untrack(benchmarkResult) &&
        !untrack(message) &&
        !untrack(dialog)
          ? exitBack(controller.snapshot())
          : undefined;
      const c = back
        ? { ...clicked, fields: { ...clicked.fields, command: back }, name: '' }
        : clicked;
      const action = menuAction(c.fields.command ?? '');
      if (action && isRoomSettingAction(action[0])) {
        untrack(() => {
          updateRoomSetting(action[0], action[1], action[2]);
        });
        return;
      }
      const leaving = action?.[0] === MenuAction.LeaveLobby;
      if (leaving) queuedSettings = null;
      void request(() => untrack(() => activate(c, shift)), {
        ignoreSettingsError: leaving
      });
    },
    /** Checks availability for the current player and screen. */
    active(c) {
      if (busy()) return false;
      const enabled = auxiliary.active(c);
      if (enabled !== undefined) return enabled;
      const flags = state().topBar;
      const buttons: Record<string, boolean> = {
        AvatarTOP: flags.avatar,
        BuddyTOP: flags.buddy,
        CreditsTOP: flags.credits,
        ExitTOP: flags.exit,
        HelpTOP: flags.help,
        OptionsTOP: flags.options
      };
      if (c.name in buttons) return Boolean(buttons[c.name]);
      if (c.name === 'GameLobbyStartButton' && session.room()?.away)
        return true;
      if (session.room()?.roundActive) {
        const action = menuAction(c.fields.command ?? '')?.[0];
        if (
          c.name === 'KickBtn' ||
          (action !== undefined &&
            action >= MenuAction.LobbySelectMission &&
            action <= MenuAction.LobbyStartMission)
        )
          return false;
      }
      if (c.name === 'KickBtn')
        return Boolean(session.room()?.host && session.room()?.players[1]);
      if (c.fields.command === 'KickPlayerDlg.askKick();')
        return Boolean(fields().KickList);
      if (c.name === 'ServerListJoinBtn') {
        const listing = session
          .rooms()
          .find((room) => room.id === session.selected());
        return Boolean(listing && listing.count < (listing.capacity ?? 2));
      }
      if (c.name === 'txtgamepass') return locked() || dialog() === 'password';
      // spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
      if (c.name === 'GameLobbyStartButton') {
        const room = session.room();
        // Changing settings revokes every ready vote.
        if (pendingSettings()) return false;
        return Boolean(
          room?.host &&
          room.players.length >= 1 &&
          room.players.every((p) => p.ready) &&
          (room.players.length === 1 ||
            room.players.filter((p) => p.team === 1).length ===
              room.players.filter((p) => p.team === 2).length)
        );
      }
      if (c.name === 'gameLobbyChangeTeam')
        return (
          !currentReady() &&
          (session
            .room()
            ?.players.filter((p) => p.team !== currentPlayer()?.team).length ??
            0) < ROOM_TEAM_CAPACITY
        );
      if (
        c.name.startsWith('GameLobbyBotD') ||
        c.name.startsWith('GameLobbyBotI')
      )
        return !currentReady();
      if (/^(?:GameLobby(?:Mission|Time|NumBotz|Wind)|KickBtn)/u.test(c.name))
        return Boolean(session.room()?.host);
      return true;
    },
    change: setField,
    /** Reads the current toggle or radio selection. */
    checked(c) {
      const checked = auxiliary.checked(c);
      if (checked !== undefined) return checked;
      if (c.name === 'passlock') return locked();
      if (c.name === 'GameLobbyReady') return currentReady();
      if (c.name === 'GameLobbyWind')
        return displayedRoom()?.settings.wind ?? state().lobby.windEnabled;
      if (c.name.startsWith('btnclass'))
        return Number(c.name.slice(8)) === state().avatar.shopTab + 1;
      return false;
    },
    /** Supplies the live contents of script-populated controls. */
    content: function renderContent(c) {
      if (c.name === 'KickList') {
        return (
          <For each={session.room()?.players.slice(1) ?? []} keyed={false}>
            {(player) => (
              <Button
                class={menuPart({ part: 'row' })}
                aria-pressed={
                  fields().KickList === player().publicKey ? 'true' : 'false'
                }
                onClick={() => setField('KickList', player().publicKey ?? '')}
              >
                {player().nickname}
              </Button>
            )}
          </For>
        );
      }
      const content = auxiliary.content(c);
      if (content !== undefined) return content;
      const visual = renderRoomVisual(c, {
        cpu: {
          /** Seats one more CPU on `team`. */
          add: (team, difficulty) => {
            void untrack(() => request(() => session.cpu(team, difficulty)));
          },
          /** Removes the CPU at `index` in the room's list. */
          remove: (index) => {
            void untrack(() => request(() => session.cpuRemove(index)));
          }
        },
        data,
        room: displayedRoom,
        state
      });
      if (visual !== undefined) return visual;
      if (c.name === 'ServerList')
        return (
          <ServerList
            data={data}
            channel={state().roomLevel}
            listings={session.rooms()}
            selected={session.selected()}
            onSelect={session.setSelected}
            onJoin={(id) => {
              session.setSelected(id);
              void request(() =>
                untrack(() =>
                  openRoom(session.rooms().find((entry) => entry.id === id))
                )
              );
            }}
          />
        );
      if (c.name === 'infoBroadCastList')
        return (
          <div class={menuPart({ part: 'broadcast' })}>
            <For each={motd.lines()} keyed={false}>
              {(line) => (
                <div>
                  {line() === welcome ? (
                    <ChatMarkup text={shownWelcome()} />
                  ) : (
                    line()
                  )}
                </div>
              )}
            </For>
          </div>
        );
      if (c.name === 'ServerLobbyChatList' || c.name === 'GameLobbyChatList') {
        return (
          <>
            <Show when={c.name === 'ServerLobbyChatList' && chatFailed()}>
              <div role="status">{m.menu_global_chat_error()}</div>
            </Show>
            <ChatTranscript
              introduction={
                c.name === 'GameLobbyChatList'
                  ? m.Server_Welcome({ name: nick() })
                  : undefined
              }
              lines={
                c.name === 'ServerLobbyChatList'
                  ? session.globalChat()
                  : (session.room()?.messages ?? [])
              }
              // spec: docs/specs/ui/classic-menu.md#chat-markup
              // Both global lobby chat (`ServerLobbyChatList`) and room chat (`GameLobbyChatList`) render inline Markdown.
              markup
            />
          </>
        );
      }
      // spec: docs/specs/ui/classic-menu.md#credits
      if (c.name === 'creditslist')
        return (
          <CreditsList
            label={m.menu_credits()}
            rows={data.text.creditslist}
            scroll={creditsScroll(data.text.creditslist.length)}
          />
        );
      // spec: docs/specs/ui/classic-menu.md#rank
      // The Help screen's list slot holds the Rank screen (ADR 0063); the original's help text is no longer shown.
      if (c.name === 'helplist')
        return <RankContainer account={props.account} artRoot={data.artRoot} />;
      if (
        c.id.startsWith('endGameDlg.gui:') &&
        c.type === 'GuiBitmapBorderCtrl'
      )
        return <MatchResults rows={results()} pending={awards()} />;
      if (
        c.name.startsWith('BuyItens_FrameC') ||
        c.name === 'LobbyInventory' ||
        c.name === 'Itens_Frame'
      )
        return (
          <InventoryPane
            data={data}
            state={state()}
            field={c.name}
            locked={
              busy() || currentReady() || Boolean(session.room()?.roundActive)
            }
            apply={apply}
            onLobbyItem={(id) => {
              void request(async () => {
                if (apply(MenuAction.LobbyToggleItem, id))
                  await session.profile(
                    profile(controller.snapshot().lobby.team)
                  );
              });
            }}
          />
        );
      return null;
    },
    /** A guest has no account session (or no account service at all). */
    guest: () => props.account?.user() === undefined,
    /** Shares the acknowledged room while its lobby controls are available. */
    roomShare: () => (
      <Show when={!state().overlay && !dialog() && session.room()}>
        {(room) => (
          <RoomShareButton
            disabled={busy()}
            onClick={() => {
              const snapshot = room();
              void request(() => shareLobby(snapshot));
            }}
          />
        )}
      </Show>
    ),
    /** Clicking a volume bar sets that percentage. */
    setMeter: auxiliary.setMeter,
    /** Checks the selected tab and the original parent visibility. */
    shown: (c, tree) => controlShown(c, tree, optionsTab(), shopTab()),
    /** Resolves an edit buffer, preference or localized game value. */
    text: (c) =>
      fields()[c.name] ??
      auxiliary.text(c) ??
      menuValue(
        c,
        state(),
        data,
        displayedRoom(),
        nick(),
        controller.profilePoints(),
        {
          credits: props.account?.standing()?.credits,
          pendingPoints: props.account?.standing()?.pendingPoints,
          rank: props.account?.standing()?.rank,
          total: props.account?.standing()?.total ?? undefined
        }
      )
  };
  // spec: docs/specs/networking/accounts.md#profile
  /** The nickname editor's account button: LOG IN for a guest out of a room, LOG OUT for a member. */
  const accountAction = () => {
    const account = props.account;
    if (!account) return undefined;
    if (account.user() !== undefined)
      return {
        label: m.account_log_out(),
        /** Runs the account action. */
        onClick: () => {
          void request(async () => {
            if (!(await account.logout())) setMessage(m.account_unknown());
          });
        }
      };
    if (session.room() || match()) return undefined;
    return {
      label: m.account_log_in(),
      /** Runs the account action. */
      onClick: () => {
        setDialog('');
        apply(MenuAction.OpenLogin);
      }
    };
  };
  /** Commits a rename after any live directory membership has acknowledged the new name. */
  const saveNickname = async () => {
    const value = normalizedGuestNickname(draftNick());
    if (!value) return;
    try {
      if (session.room() && value !== nick()) await session.rename(value);
      if (setGuestNickname(window, value)) {
        setNick(value);
        setDialog('');
      }
    } catch (error) {
      setRenameError(menuErrorMessage(error, data));
    }
  };
  /** Close before running a confirmed action so a new prompt can open immediately. */
  const closeNotice = (accepted: boolean) => {
    const action = deferred;
    deferred = undefined;
    setMessage('');
    if (dialog() !== 'password') setDialog('');
    if (accepted) action?.();
  };
  const screenFile = createMemo(() => screens.at(state().screen) ?? '');
  const overlayFile = createMemo(() => overlays[state().overlay]);
  const matchMenuOpen = createMemo(() =>
    Boolean(
      match() && (state().overlay || dialog() || message() || benchmarkResult())
    )
  );
  /**
   * The one scrim of a match menu flow, across the whole stage: the Escape menu and the Options and
   * confirmations it opens share it, so no layer inside the fitted frame dims again. End-game results
   * stay over the live scene unless a dialog or notice opens on them.
   */
  // spec: docs/specs/ui/hud.md#layout
  const matchScrim = createMemo(() =>
    Boolean(
      match() &&
      matchMenuOpen() &&
      !benchmarkResult() &&
      (state().overlay !== MenuOverlay.EndGame || dialog() || message())
    )
  );
  createEffect(matchMenuOpen, (open) => {
    if (!open) return undefined;
    if (document.pointerLockElement) document.exitPointerLock();
    return getHotkeyManager().activateScope('classic-match-menu', {
      exclusive: true
    });
  });
  // spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
  /** Whether a notice or dialog is open over a width-fitted frame that pans vertically. */
  const pannedDialog = createMemo(
    () =>
      fitMode() === 'width' && Boolean(state().overlay || dialog() || message())
  );
  createEffect(pannedDialog, (open) => {
    // The Classic dialogs sit at the frame's centre: pan it into view as one opens.
    if (open && stage)
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
  });
  /** Resolves the live bus only while the sandbox room's escape dialog is open. */
  const sandboxBus = (): GameBus | undefined =>
    state().overlay === MenuOverlay.InGameEscape &&
    session.room()?.mode === 'sandbox'
      ? (bus ?? undefined)
      : undefined;
  /** Paints one original GUI tree with shared bindings. */
  const renderFile = (file: string) =>
    file === 'optionsMenuGui.gui' ? (
      <ClassicOptions
        artRoot={data.artRoot}
        bindings={bindings}
        layouts={data.layouts}
        onResults={setBenchmarkResult}
        classicOnly={classicOnly()}
        readLevers={optionLeverGroups}
        writeLever={setOptionLever}
        tab={state().optionsTab}
      />
    ) : (
      <MenuControls
        artRoot={data.artRoot}
        bindings={bindings}
        layouts={data.layouts}
        file={file}
      />
    );
  return (
    <MotdContext value={motd}>
      <ClassicMatchContext value={owner}>
        <Show when={!restoredResult() && match()}>
          {(url) => <Game inert={matchMenuOpen()} url={url()} />}
        </Show>
        <GameRoot
          class={menuPart({ part: 'menuStage' })}
          data-match-overlay={matchScrim() ? '' : undefined}
          data-menu-fit={touchOnly() ? fitMode() : undefined}
          style={{
            background: match() && !matchScrim() ? 'transparent' : undefined,
            'pointer-events': match() && !matchMenuOpen() ? 'none' : 'auto',
            visibility: match() && !matchMenuOpen() ? 'hidden' : 'visible'
          }}
          ref={(el) => {
            stage = el;
          }}
        >
          <div
            class={menuPart({ part: 'menuFrame' })}
            ref={(el) => {
              frame = el;
            }}
            style={{
              left: `${String(box().left)}px`,
              top: `${String(box().top)}px`,
              transform: `scale(${String(box().scale)})`
            }}
          >
            <div
              inert={
                Boolean(message()) || dialog() === 'password' || onboarding()
              }
            >
              <Show when={!match() && screenFile() !== '' && !onboarding()}>
                {renderFile(screenFile())}
              </Show>
              <Show when={!match() && state().screen === MenuScreen.Login}>
                <LoginContainer
                  account={props.account}
                  artUrl={`${menuArtRoot('pt-BR')}/login/bg_login.png`}
                  news={
                    <For each={motd.lines()} keyed={false}>
                      {(line) => (
                        <p>
                          {line() === welcome ? (
                            <ChatMarkup text={shownWelcome()} />
                          ) : (
                            line()
                          )}
                        </p>
                      )}
                    </For>
                  }
                  onGuest={continueAsGuest}
                  resetToken={untrack(() => props.resetToken)}
                  verifyToken={untrack(() => props.verifyToken)}
                />
              </Show>
              <Show
                when={
                  !match() &&
                  state().screen === MenuScreen.GameLobby &&
                  !onboarding()
                }
              >
                <RoomModeFlag mode={session.room()?.mode} />
              </Show>
              {/* spec: docs/specs/release/offline.md#readiness */}
              <Show
                when={
                  !match() &&
                  state().screen === MenuScreen.MainMenu &&
                  !state().overlay &&
                  !onboarding()
                }
              >
                <OfflineContainer />
              </Show>
              <Show when={!match() && state().topBar.visible}>
                {renderFile('InfoGui.gui')}
              </Show>
              <Show when={!match() && !state().overlay && !dialog()}>
                <div
                  class={
                    state().topBar.visible
                      ? 'menu-feedback absolute top-24 left-351'
                      : 'menu-feedback absolute top-8 right-8'
                  }
                >
                  <FeedbackButton />
                </div>
              </Show>
              <Show when={state().overlay}>
                {/* An overlay is a pad focus scope: the screen behind it is out of the pad's reach. */}
                <div
                  data-pad-scope=""
                  class={menuPart({
                    class:
                      state().overlay === MenuOverlay.EndGame || match()
                        ? 'bg-transparent'
                        : undefined,
                    part: 'dialog'
                  })}
                >
                  {renderFile(overlayFile())}
                  <Show when={state().overlay === MenuOverlay.CreateGame}>
                    <CreateRoomSandboxToggle
                      checked={sandbox()}
                      disabled={busy()}
                      onChange={setSandbox}
                    />
                  </Show>
                </div>
              </Show>
              <Show when={sandboxBus()}>
                {(activeBus) => <SandboxPanel bus={activeBus()} />}
              </Show>
              <Show when={dialog().endsWith('.gui')}>
                <div
                  class={menuPart({
                    class: match() ? 'bg-transparent' : undefined,
                    part: 'dialog'
                  })}
                  data-pad-scope=""
                >
                  {renderFile(dialog())}
                </div>
              </Show>
              <NicknameEditor
                open={dialog() === 'nickname'}
                title={m.menu_edit_nickname()}
                label={m.menu_nickname()}
                save={m.menu_save()}
                cancel={m.menu_cancel()}
                busy={busy()}
                error={renameError()}
                value={draftNick()}
                valid={Boolean(normalizedGuestNickname(draftNick()))}
                onChange={(value) => {
                  setDraftNick(value);
                  setRenameError('');
                }}
                onCancel={() => setDialog('')}
                onSave={() => {
                  void request(saveNickname);
                }}
                account={accountAction()}
              />
            </div>
            {/* spec: docs/specs/ui/classic-menu.md#onboarding */}
            <Show when={onboarding()}>
              {/* A pad focus scope: the menu behind it is out of reach until a choice is made. */}
              <div data-pad-scope="">
                <OnboardingContainer
                  artUrl={`${data.artRoot}/common/bg_credit.png`}
                  onDone={() => {
                    setExperienceChosen(true);
                  }}
                />
              </div>
            </Show>
            <Show when={dialog() === 'password' && !message()}>
              <MenuNotice
                artRoot={data.artRoot}
                scrim={!match()}
                closeLabel={m.menu_close()}
                label={m.menu_lock()}
                primary={m.menu_play()}
                secondary={m.menu_cancel()}
                onAccept={() => {
                  void request(submitPassword);
                }}
                onCancel={() => setDialog('')}
              >
                <label>
                  {m.menu_lock()}
                  <TextField
                    aria-label={m.menu_lock()}
                    class="w-full"
                    maxlength={15}
                    profile="digital-lg"
                    surface="inset"
                    type="password"
                    value={fields().txtgamepass ?? ''}
                    onValueChange={(next) => setField('txtgamepass', next)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void request(submitPassword);
                    }}
                  />
                </label>
              </MenuNotice>
            </Show>
            <Show when={message()}>
              <MenuNotice
                artRoot={data.artRoot}
                scrim={!match()}
                closeLabel={m.menu_close()}
                label={message()}
                role="alertdialog"
                primary={dialog() === 'confirm' ? m.menu_yes() : m.menu_ok()}
                secondary={dialog() === 'confirm' ? m.menu_no() : undefined}
                onAccept={() => {
                  closeNotice(true);
                }}
                onCancel={() => {
                  closeNotice(false);
                }}
              >
                <p class="wrap-anywhere select-text">{message()}</p>
              </MenuNotice>
            </Show>
          </div>
          {/* spec: docs/specs/ui/classic-menu.md#touch-only-small-screens */}
          <Show when={fitMode() === 'rotate'}>
            <Loading fallback={null}>
              <MessagesContext value={m}>
                <RotateHint body={match() ? undefined : ''} />
              </MessagesContext>
            </Loading>
          </Show>
        </GameRoot>
        <Show when={benchmarkResult()}>
          {(result) => (
            <BenchmarkResultsOverlay
              result={result()}
              onBack={() => {
                setBenchmarkResult(undefined);
              }}
            />
          )}
        </Show>
        {/* spec: docs/specs/ui/gamepad.md#outside-the-match */}
        <Show when={padUsed() && stage && frame ? { frame, stage } : undefined}>
          {(parts) => (
            <Loading fallback={null}>
              <PadMenu
                active={() => !match() || matchMenuOpen()}
                frame={parts().frame}
                input={input}
                revision={() =>
                  [
                    state().screen,
                    state().overlay,
                    dialog(),
                    message() ? 1 : 0,
                    benchmarkResult() ? 1 : 0,
                    match() ? 1 : 0
                  ].join()
                }
                screen={() =>
                  String(state().screen) + (match() ? '/match' : '')
                }
                stage={parts().stage}
                zoom={() => box().scale}
              />
            </Loading>
          )}
        </Show>
      </ClassicMatchContext>
    </MotdContext>
  );
}
