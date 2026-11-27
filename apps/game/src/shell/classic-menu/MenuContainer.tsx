// spec: docs/specs/ui/classic-menu.md#match-return
import {
  type MenuAction as Action,
  MenuAction,
  MenuOverlay,
  MenuScreen
} from '@botzin/classic-menu/classic-menu-wasm';
import { ROOM_TEAM_CAPACITY } from '@botzin/transport/classic-room';
import { frameFit, watchStage } from '@botzin/ui-behaviours/scale';
import { Button } from '@botzin/ui/button';
import {
  ChatMarkup,
  ChatTranscript,
  CreditsList,
  MenuNotice,
  menuPart,
  NicknameEditor
} from '@botzin/ui/menu';
import { GameRoot } from '@botzin/ui/root';
import { TextField } from '@botzin/ui/text-field';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack
} from 'solid-js';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { PageParams } from '../../pages/_page-params.ts';
import type { GameBus } from '../game-bus.ts';
import type { MenuControl } from './layout.ts';
import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  readPendingExit,
  requestPendingExit,
  type RoomListing,
  type RoomSnapshot
} from '../../classic-network/client.ts';
import {
  guestNickname,
  normalizedGuestNickname,
  setGuestNickname
} from '../../classic-network/player-profile.ts';
import { Game } from '../Game.tsx';
import { createMotd, MotdContext } from '../motd.ts';
import { createAuxiliary } from './auxiliary.tsx';
import { ClassicOptions } from './ClassicOptions.tsx';
import { menuAction } from './commands.ts';
import { creditsScroll } from './credits.ts';
import { actionStatusMessage, menuErrorMessage } from './feedback.ts';
import { InventoryPane } from './InventoryPane.tsx';
import { bindLocalAvatar } from './local-avatar.ts';
import { ClassicMatchContext } from './match-context.ts';
import { MatchResults } from './MatchResults.tsx';
import { mountMenuAudio } from './menu-audio.ts';
import {
  menuValue,
  overlays,
  screens,
  settingsOf,
  syncLobbySettings
} from './menu-values.ts';
import { type MenuBindings, MenuControls } from './MenuControls.tsx';
import { OfflineContainer } from './OfflineContainer.tsx';
import { optionLeverGroups, setOptionLever } from './option-levers.ts';
import {
  CreateRoomSandboxToggle,
  renderRoomVisual,
  RoomModeFlag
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

/** Owns the Rust menu handle, the room connection and the mounted match for one tab. */
export function MenuContainer(props: {
  readonly data: MenuData;
  readonly navigation: MenuNavigation;
  readonly notice?: string;
}) {
  const { data, navigation } = untrack(() => ({
    data: props.data,
    navigation: props.navigation
  }));
  const controller = data.module.createMenu();
  onCleanup(controller.dispose);
  const saveProfile = bindLocalAvatar(controller);
  const [state, setState] = createSignal(controller.snapshot());
  const [fields, setFields] = createSignal<Record<string, string>>({});
  const [passwordRoom, setPasswordRoom] = createSignal<RoomListing>();
  const [locked, setLocked] = createSignal(false);
  const [sandbox, setSandbox] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [dialog, setDialog] = createSignal('');
  const [message, setMessage] = createSignal(untrack(() => props.notice) ?? '');
  const [match, setMatch] = createSignal<null | PageParams>(null);
  const [results, setResults] = createSignal<readonly ScoreRow[]>([]);
  const [restoredResult, setRestoredResult] = createSignal(false);
  const history = roundHistory();
  let round: null | string = null;
  let exitRequested = false;
  let restoring = false;
  const [box, setBox] = createSignal(frameFit(800, 600));
  const [nick, setNick] = createSignal(guestNickname(window, m.menu_guest()));
  const [draftNick, setDraftNick] = createSignal('');
  const [renameError, setRenameError] = createSignal('');
  const auxiliary = createAuxiliary({
    /** Reads the current edit buffer for an original input control. */
    field: (key) => fields()[key] ?? '',
    module: data.module,
    /** Returns the nickname used by this tab. */
    nick,
    report: setMessage,
    /** Selects the options pane in the WASM snapshot. */
    tab: () => state().optionsTab
  });
  let stage: HTMLElement | undefined;
  let bus: GameBus | null = null;
  let returnTimer: ReturnType<typeof setTimeout> | undefined;
  let deferred: (() => void) | undefined;
  let alive = true;
  let acknowledgedReady: boolean | undefined;
  let requestPending = false;
  onCleanup(() => {
    alive = false;
    clearTimeout(returnTimer);
  });
  /** Applies an original menu action and refreshes its typed view exactly once. */
  const apply = (action: Action, a = 0, b = 0) => {
    const status = controller.dispatch(action, a, b);
    if (status === 0) saveProfile();
    setState(controller.snapshot());
    if (status !== 0) setMessage(actionStatusMessage(status));
    return status === 0;
  };
  /** Reconciles the WASM edit lock before Solid publishes the directory snapshot. */
  const syncReady = (ready: boolean) => {
    const local = controller.snapshot();
    if (local.screen === MenuScreen.GameLobby && local.lobby.ready !== ready)
      apply(MenuAction.LobbyToggleReady);
  };
  /** Enforces host revocations on settings, roster and membership changes. */
  const acceptRoom = (room: null | RoomSnapshot) => {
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
  const session = menuSession(
    navigation.href,
    (href) => {
      // The directory notifies this tab outside Solid's render cycle.
      if (!alive || untrack(match)) return;
      if (!apply(MenuAction.MatchLaunchConfirmed)) return;
      const url = navigation.play(href);
      const launch = new URLSearchParams(url.hash.slice(1)).get('r');
      exitRequested =
        !!launch && !!readPendingExit(window.localStorage, launch);
      round = url.match?.type === 'sandbox' ? null : launch;
      setMatch(url);
      const saved = round && history.find(round);
      if (saved) {
        setRestoredResult(true);
        showResults(saved.rows);
      }
    },
    (error) => setMessage(menuErrorMessage(error, data)),
    () => {
      if (controller.snapshot().screen === MenuScreen.GameLobby)
        apply(MenuAction.LeaveLobby);
    },
    acceptRoom
  );
  const [peerOffline, setPeerOffline] = createSignal(false);
  const welcome = m.menu_motd();
  const motd = createMotd(
    () =>
      session.disconnected() || peerOffline()
        ? m.menu_reconnecting()
        : undefined,
    [welcome]
  );
  /** Serializes input while a room operation is awaiting acknowledgement. */
  const request = async (op: () => Promise<unknown>) => {
    // Signal writes are staged, so the lock must also cover events in the same turn.
    if (requestPending) return;
    requestPending = true;
    setBusy(true);
    try {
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
      if (!(error instanceof TypeError) && navigator.onLine) throw error;
    }
    apply(MenuAction.MatchReturnToLobby);
    setResults([]);
    setRestoredResult(false);
    round = null;
    setPeerOffline(false);
    setMatch(null);
    navigation.home();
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
      const confirmed = confirmedResult();
      let saved = false;
      const stopExit = value.onEvent((event) => {
        if (event.type !== 'match/left-round') return;
        untrack(finish);
        void session.rematch(event.tick, event.bytes).catch(() => undefined);
      });
      const stop = value.subscribe(() => {
        const game = value.getState();
        if (game.net?.status === 'playing') restoring = false;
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
    const url = navigation.shareLobby(room.id, room.settings.channel);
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
  const activate = async (c: MenuControl) => {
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
      const created = await session.create(
        name,
        locked() ? (fields().txtgamepass ?? '') : '',
        nick(),
        settingsOf(controller.snapshot(), data),
        profile(1),
        sandbox() ? 'sandbox' : 'normal'
      );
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
    if (command === 'ServerListMenuGui.queryServers();') {
      await session.refresh();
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
    if (command === 'escapeFromGame();' || command === 'inGameQuit();') {
      confirm(m.MsgEndMissionMsg(), () => {
        untrack(() => {
          const launch = new URLSearchParams(match()?.hash.slice(1)).get('r');
          if (!launch) {
            finish();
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
    if (command === 'quit();') {
      confirm(m.menu_exit_game(), () => {
        window.close();
      });
      return;
    }
    if (!action) return;
    const [key, a, b] = action;
    if (key === MenuAction.ShopBuyItem || key === MenuAction.ShopSellItem) {
      confirm(
        key === MenuAction.ShopBuyItem
          ? m.menu_confirm_buy()
          : m.menu_confirm_delete(),
        () => {
          apply(key);
        }
      );
      return;
    }
    if (key === MenuAction.LobbyStartMission) {
      await session.start();
      return;
    }
    if (key === MenuAction.LobbyToggleReady) {
      await toggleReady();
      return;
    }
    if (key === MenuAction.LeaveLobby) await session.leave();
    if (
      room?.host &&
      key >= MenuAction.LobbySelectMission &&
      key <= MenuAction.LobbyToggleWind
    ) {
      if (!syncLobbySettings(controller, data, room.settings)) {
        setState(controller.snapshot());
        throw new Error('Room settings unavailable');
      }
    }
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
    if (
      room?.host &&
      key >= MenuAction.LobbySelectMission &&
      key <= MenuAction.LobbyToggleWind
    )
      await session.settings(settingsOf(controller.snapshot(), data));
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
        restoring = room.phase === 'playing';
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
      setBox(frameFit(cssWidth, cssHeight))
    );
    return stop;
  });
  /** The Rust snapshot and acknowledged directory values feed the original control names. */
  const bindings: MenuBindings = {
    /** Serializes a click against pending room requests. */
    activate(c) {
      if (
        c.name === 'ServerLobbyChatEdit' ||
        c.fields.command === 'ServerLobbyChatEdit.sendMsg();'
      ) {
        void untrack(sendGlobalChat);
        return;
      }
      void request(() => untrack(() => activate(c)));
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
      if (c.name === 'GameLobbyStartButton')
        return Boolean(
          session.room()?.host &&
          (session.room()?.players.length ?? 0) >= 2 &&
          session.room()?.players.every((p) => p.ready) &&
          session.room()?.players.filter((p) => p.team === 1).length ===
            session.room()?.players.filter((p) => p.team === 2).length
        );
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
        return session.room()?.settings.wind ?? state().lobby.windEnabled;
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
      const visual = renderRoomVisual(c, { data, room: session.room, state });
      if (visual !== undefined) return visual;
      if (c.name === 'ServerList')
        return (
          <ServerList
            data={data}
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
                  {line() === welcome ? <ChatMarkup text={welcome} /> : line()}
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
      if (c.name === 'helplist')
        return (
          <div
            class={[
              menuPart({ part: 'list' }),
              menuPart({ part: 'transcript' })
            ]}
          >
            {data.text[c.name].join('\n')}
          </div>
        );
      if (c.name === 'EndGameText') return <MatchResults rows={results()} />;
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
    /** Checks the selected tab and the original parent visibility. */
    shown: (c, tree) =>
      controlShown(c, tree, state().optionsTab, state().avatar.shopTab),
    /** Resolves an edit buffer, preference or localized game value. */
    text: (c) =>
      fields()[c.name] ??
      auxiliary.text(c) ??
      menuValue(
        c,
        state(),
        data,
        session.room(),
        nick(),
        controller.profilePoints()
      )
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
          {(url) => <Game url={url()} />}
        </Show>
        <GameRoot
          class={menuPart({ part: 'menuStage' })}
          style={{
            background: match() ? 'transparent' : undefined,
            'pointer-events': match() && !state().overlay ? 'none' : 'auto',
            visibility: match() && !state().overlay ? 'hidden' : 'visible'
          }}
          ref={(el) => {
            stage = el;
          }}
        >
          <div
            class={menuPart({ part: 'menuFrame' })}
            style={{
              left: `${String(box().left)}px`,
              top: `${String(box().top)}px`,
              transform: `scale(${String(box().scale)})`
            }}
          >
            <Show when={!match()}>{renderFile(screenFile())}</Show>
            <Show when={!match() && state().screen === MenuScreen.GameLobby}>
              <RoomModeFlag mode={session.room()?.mode} />
              <Show when={!state().overlay && !dialog() && session.room()}>
                {(room) => (
                  <Button
                    class="absolute top-470 right-20"
                    data-share-lobby=""
                    disabled={busy()}
                    onClick={() => {
                      void request(() => shareLobby(room()));
                    }}
                    size="sm"
                  >
                    {m.menu_share()}
                  </Button>
                )}
              </Show>
            </Show>
            {/* spec: docs/specs/release/offline.md#readiness */}
            <Show
              when={
                !match() &&
                state().screen === MenuScreen.MainMenu &&
                !state().overlay
              }
            >
              <OfflineContainer
                botDef={() => profile(0).botDef}
                href={navigation.href}
                launch={(url) => {
                  window.location.assign(url);
                }}
              />
            </Show>
            <Show when={!match() && state().topBar.visible}>
              {renderFile('InfoGui.gui')}
            </Show>
            <Show when={state().overlay}>
              <div class={menuPart({ part: 'dialog' })}>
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
              <div class={menuPart({ part: 'dialog' })}>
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
            />
            <Show when={dialog() === 'password'}>
              <MenuNotice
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
        </GameRoot>
      </ClassicMatchContext>
    </MotdContext>
  );
}
