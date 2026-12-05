import type {
  LobbyDialogKind,
  LobbyMatchMode,
  LobbyModeTab
} from '@botzin/ui/lobby';

import { LobbyOverlay } from '@botzin/ui/lobby/overlay';
import { MessagesContext } from '@botzin/ui/messages';
import { GameRoot } from '@botzin/ui/root';
import { createEffect, createMemo, createSignal, untrack } from 'solid-js';

import type { PageParams } from '../../pages/_page-params.ts';
import type { LobbyChoices, LobbyMount } from '../../scenes/registry.ts';
import type { MenuCatalog } from './catalog.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  applyPlayerGraphics,
  type PlayerSettings,
  readPlayerSettings,
  readSavedPlayerSettings,
  writePlayerSettings
} from '../../engine/player-settings.ts';
import {
  baseValue,
  BUILD_RELEASE,
  buildValue
} from '../../engine/versions/build-versions.ts';
import {
  connectLobby,
  type LobbyState,
  type TeamSize
} from '../../lobby-network/client.ts';
import { lobbyMatchUrl, practiceUrl } from '../../pages/_lobby-launch.ts';
import { launchStandaloneMatch } from '../../pages/_match-navigation.ts';
import { loadLobbyScene } from '../../scenes/registry.ts';
import { reloadLocation, replaceLocation } from '../leave-guard.ts';
import { lobbyNotice } from './notice.ts';
import {
  initialProfile,
  loadProfile,
  type LobbyProfile,
  saveProfile
} from './profile.ts';

const modeSize = { '1x1': 1, '2x2': 2, '3x3': 3 } as const;
const modeLabel: Record<TeamSize, LobbyMatchMode> = {
  1: '1x1',
  2: '2x2',
  3: '3x3'
};
const versions = {
  assets: BUILD_RELEASE.assets,
  client: BUILD_RELEASE.client,
  sim: buildValue(
    import.meta.env.PUBLIC_BOTZIN_SIM_VERSION,
    import.meta.env.DEV
  )
};

/** Owns presence, browser preferences and the independent lifetime of the WebGPU background. */
// spec: docs/specs/game/pre-match.md#match-handoff
export function Lobby(props: {
  readonly catalog: MenuCatalog;
  readonly page: PageParams | undefined;
}) {
  const [profile, setProfile] = createSignal(
    untrack(() => initialProfile(props.catalog, 'Pilot'))
  );
  const [state, setState] = createSignal<LobbyState>();
  const [notice, setNotice] = createSignal('');
  /** The match this device can still return to: its link stands in the status line while no other notice does. */
  const [rejoin, setRejoin] = createSignal<{
    readonly href: string;
    readonly text: string;
  }>();
  let rejoinExpiry: ReturnType<typeof setTimeout> | undefined;
  const [dialog, setDialog] = createSignal<LobbyDialogKind>(null);
  const [tab, setTab] = createSignal<LobbyModeTab>('matchmaking');
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [settings, setSettings] = createSignal(readPlayerSettings());
  const [choices, setChoices] = createSignal<LobbyChoices>({
    bots: [],
    guns: [],
    poses: ['root']
  });
  const [previews, setPreviews] = createSignal<
    ReadonlyMap<string, string | undefined>
  >(new Map());
  const [code, setCode] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [map, setMap] = createSignal('');
  const [motd, setMotd] = createSignal(
    baseValue(import.meta.env.PUBLIC_BOTZIN_MOTD, '')
  );
  let canvas: HTMLCanvasElement | undefined;
  let scene: ReturnType<LobbyMount> | undefined;
  let graphics: Parameters<typeof applyPlayerGraphics>[0] | undefined;
  let client: Awaited<ReturnType<typeof connectLobby>> | undefined;
  let generation = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** Maps remaining after this player’s vetoes. */
  const allowed = () =>
    props.catalog.maps
      .map((entry) => entry.id)
      .filter((id) => !profile().vetoes.includes(id));
  const members = createMemo(
    () =>
      state()?.party ?? [
        {
          appearance: profile().appearance,
          id: 'local',
          nickname: profile().nickname
        }
      ]
  );
  const lineup = createMemo(() =>
    members().map((member) => {
      const look =
        member.id === (state()?.self ?? 'local')
          ? profile().appearance
          : member.appearance;
      return {
        bot: look.bot,
        gun: look.weapon,
        id: member.id,
        pose: look.pose
      };
    })
  );
  createEffect(lineup, (roster) => {
    scene?.update(roster);
  });
  /** The status line: the latest notice, else the rejoin link of a match this device can still return to. */
  const status = () => {
    const link = rejoin();
    return notice() || link === undefined
      ? { statusText: notice() }
      : { statusHref: link.href, statusText: link.text };
  };
  /** The service orders the party leader first. */
  const leader = () => state()?.party[0]?.id === state()?.self;
  /** Persists preferences and publishes the fields shared with the party. */
  const update = (patch: Partial<LobbyProfile>) => {
    const next = { ...profile(), ...patch };
    setProfile(next);
    saveProfile(next);
    if (patch.appearance) client?.updateAppearance(next.appearance);
    if (patch.modes || patch.vetoes)
      client?.setPreferences(next.modes, allowed());
  };
  /** Applies graphics changes to the active scene and saves all preferences. */
  const configure = (patch: Partial<PlayerSettings>) => {
    const next = { ...settings(), ...patch };
    setSettings(next);
    writePlayerSettings(next);
    if (
      graphics &&
      ('graphicsQuality' in patch ||
        'postProcessing' in patch ||
        'shadows' in patch)
    )
      applyPlayerGraphics(graphics, next);
  };
  /** Opens a directory session for the current nickname. */
  const connect = async () => {
    const current = ++generation;
    clearTimeout(retry);
    client?.close();
    client = undefined;
    setState(undefined);
    setCode('');
    const endpoint = baseValue(import.meta.env.PUBLIC_BOTZIN_LOBBY_URL, '');
    if (!endpoint) {
      setNotice(m.port_lobby_offline());
      return;
    }
    let failure = '';
    /** Drops the departed presence and schedules a fresh connection. */
    const closed = () => {
      if (current !== generation) return;
      client = undefined;
      setState(undefined);
      setCode('');
      setNotice(failure ? lobbyNotice(failure) : m.port_lobby_offline());
      clearTimeout(retry);
      retry = setTimeout(() => {
        void connect();
      }, 5000);
    };
    try {
      const socket = await connectLobby({
        ...profile(),
        onClose: closed,
        /** Keeps the latest rejection visible in the play dock. */
        onError: (message) => {
          if (current === generation) {
            failure = message;
            setNotice(lobbyNotice(message));
          }
        },
        /** Navigates only for an assignment belonging to the active connection. */
        onLaunch: (launch) => {
          if (current === generation)
            void launchStandaloneMatch(
              window,
              lobbyMatchUrl(
                window.location.href,
                props.catalog,
                launch,
                versions.sim
              )
            );
        },
        /** Clears the room code when its reservation ends. */
        onState: (next) => {
          if (current !== generation) return;
          setState(next);
          if (next.activity === 'idle') setCode('');
        },
        url: endpoint,
        versions
      });
      if (generation !== current) {
        socket.close();
        return;
      }
      client = socket;
      setNotice('');
      socket.setPreferences(profile().modes, allowed());
      socket.updateAppearance(profile().appearance);
    } catch (error) {
      if (current !== generation) return;
      failure ||= error instanceof Error ? error.message : String(error);
      client?.close();
      closed();
    }
  };
  createEffect(
    () => props.page,
    (page) => {
      if (!page) return;
      setProfile(loadProfile(props.catalog));
      setSettings(readPlayerSettings());
      let mounted = true;
      /** Checks release compatibility and starts presence and scene loading. */
      const start = async () => {
        const { bootLink, bootNotice, runBootCheck } =
          await import('../../engine/engine.ts');
        const decision = await runBootCheck({
          baseUri: document.baseURI,
          hash: page.hash,
          /** Redirects to the compatible release. */
          replace: (url) => {
            replaceLocation(url);
          },
          search: page.search
        });
        if (!mounted) return;
        if (decision instanceof Error) {
          setNotice(m.port_status_error());
          return;
        }
        const link = bootLink(decision);
        if (link) {
          setRejoin({ href: link.href, text: link.text });
          // The seat's grace ends while the lobby is open: the room is gone, so the link goes.
          rejoinExpiry = setTimeout(
            () => {
              setRejoin(undefined);
            },
            Math.max(0, link.until - Date.now())
          );
        } else {
          const bootMessage = bootNotice(decision);
          if (bootMessage) setNotice(bootMessage);
        }
        void connect();
        await loadLobbyScene().then(({ mountLobbyScene: mount }) => {
          if (mounted && canvas)
            scene = mount(canvas, {
              /** Publishes the appearance catalog and the private map preview URLs together. */
              onChoices: (next, preview) => {
                setChoices(next);
                setPreviews(
                  new Map(props.catalog.maps.map(({ id }) => [id, preview(id)]))
                );
              },
              /** Records background failures without covering the menu. */
              onError: (error) => {
                if (canvas) canvas.dataset.error = error.message;
              },
              /** Restores saved graphics options after the renderer becomes available. */
              onGraphics: (active) => {
                graphics = active;
                const saved = readSavedPlayerSettings();
                if (saved) applyPlayerGraphics(active, saved);
              },
              onReady: setMap,
              roster: lineup()
            });
        });
      };
      void start().catch(() => {
        if (mounted) setNotice(m.port_status_error());
      });
      /** Releases the socket before this document enters the back-forward cache. */
      const stop = () => {
        mounted = false;
        generation++;
        clearTimeout(retry);
        clearTimeout(rejoinExpiry);
        client?.close();
        scene?.dispose();
        scene = undefined;
        graphics = undefined;
      };
      /** A restored page needs a fresh directory presence and graphics device. */
      const restore = (event: PageTransitionEvent) => {
        if (event.persisted) reloadLocation();
      };
      window.addEventListener('pagehide', stop);
      window.addEventListener('pageshow', restore);
      return () => {
        window.removeEventListener('pagehide', stop);
        window.removeEventListener('pageshow', restore);
        stop();
      };
    }
  );
  /** Shows the shareable room code after the service confirms the reservation. */
  const reserve = async (action: () => Promise<string>) => {
    if (!client || busy()) {
      if (!client) setNotice(m.port_lobby_offline());
      return;
    }
    const current = generation;
    setBusy(true);
    try {
      const fragment = await action();
      if (current === generation) setCode(fragment);
    } catch (error) {
      if (current === generation)
        setNotice(
          lobbyNotice(error instanceof Error ? error.message : String(error))
        );
    } finally {
      setBusy(false);
    }
  };
  return (
    <main class="lobby-stage relative isolate min-h-dvh bg-[radial-gradient(ellipse_at_50%_68%,#26465b,#101f2c_60%,#091119)] [&_[role=dialog]]:pointer-events-auto [&_[data-slot=dialog-backdrop]]:pointer-events-auto">
      <canvas
        class="invisible absolute inset-0 -z-1 size-full"
        ref={(element) => {
          canvas = element;
        }}
        aria-hidden="true"
        data-lobby-map={map()}
      />
      <MessagesContext value={m}>
        <GameRoot class="[--spacing:0.25rem] [--game-typo-heading-size:1.05rem] [--game-typo-menu-value-size:0.875rem] [--game-typo-menu-value-lg-size:1.125rem] [--game-typo-hud-label-size:0.75rem] [--game-typo-hud-label-strong-size:0.8125rem] [--game-typo-motd-size:0.9375rem]">
          <LobbyOverlay
            activeDialog={dialog()}
            onActiveDialogChange={setDialog}
            activeModeTab={tab()}
            onActiveModeTabChange={setTab}
            settingsOpen={settingsOpen()}
            onSettingsOpenChange={setSettingsOpen}
            motd={motd() ? { body: motd() } : null}
            onDismissMotd={() => setMotd('')}
            profile={{
              nickname: profile().nickname,
              points: 0,
              worldRank: null
            }}
            onNicknameChange={(raw) => {
              const nickname = raw.trim();
              if (
                nickname &&
                nickname.length <= 80 &&
                nickname !== profile().nickname
              ) {
                update({ nickname });
                clearTimeout(retry);
                retry = setTimeout(() => {
                  void connect();
                }, 450);
              }
            }}
            customization={{
              botId: profile().appearance.bot,
              idleId: profile().appearance.pose,
              weaponId: profile().appearance.weapon
            }}
            onCustomizationChange={(value) => {
              update({
                appearance: {
                  bot: value.botId,
                  pose: value.idleId,
                  weapon: value.weaponId ?? null
                }
              });
            }}
            bots={props.catalog.bots}
            maps={props.catalog.maps.map((entry) => {
              const previewUrl = previews().get(entry.id);
              return previewUrl ? { ...entry, previewUrl } : entry;
            })}
            idles={choices().poses.map((id) => ({
              id,
              label:
                id === 'root'
                  ? m.port_lobby_pose_default()
                  : m.port_lobby_pose_gesture({
                      number: String(Number(id.slice(2)))
                    })
            }))}
            weapons={choices().guns.map((id) => ({ id, label: id }))}
            onlinePlayers={(state()?.online ?? [])
              .filter(
                (person) => !members().some((member) => member.id === person.id)
              )
              .map((person) => ({ ...person, status: 'online' as const }))}
            incomingInvites={(state()?.invites ?? []).map((invite) => ({
              fromNickname: invite.nickname,
              id: invite.id
            }))}
            party={members().map((member, index) => ({
              ...member,
              isLeader: index === 0
            }))}
            inviteDisabled={!state() || members().length >= 3 || !leader()}
            onInviteByNickname={(nickname) => client?.invite(nickname)}
            onInvitePlayer={(id) => {
              const player = state()?.online.find((person) => person.id === id);
              if (player) client?.invite(player.nickname);
            }}
            onLeaveParty={() => client?.leave()}
            onAcceptInvite={(id) => client?.respond(id, true)}
            onDeclineInvite={(id) => client?.respond(id, false)}
            selectedModes={profile().modes.map((size) => modeLabel[size])}
            onSelectedModesChange={(modes) => {
              update({ modes: modes.map((mode) => modeSize[mode]) });
            }}
            vetoedMapIds={profile().vetoes}
            maxVetoes={Math.max(0, props.catalog.maps.length - 1)}
            onToggleMapVeto={(id) => {
              update({
                vetoes: profile().vetoes.includes(id)
                  ? profile().vetoes.filter((other) => id !== other)
                  : [...profile().vetoes, id]
              });
            }}
            queue={{
              state:
                state()?.activity === 'queued'
                  ? 'searching'
                  : state()?.activity === 'launching'
                    ? 'match-found'
                    : 'idle',
              ...status()
            }}
            findMatchDisabled={
              !state() ||
              !leader() ||
              state()?.activity !== 'idle' ||
              !profile().modes.some((size) => size >= members().length) ||
              !allowed().length
            }
            onFindMatch={() => client?.queue(profile().modes, allowed())}
            onCancelMatch={() => client?.cancel()}
            privateDisabled={
              !state() || !leader() || state()?.activity !== 'idle'
            }
            privateRoom={{ busy: busy(), code: code(), error: notice() }}
            onCreatePrivateRoom={(mode, id) => {
              const socket = client;
              if (socket)
                void reserve(() => socket.createPrivate(modeSize[mode], id));
            }}
            onJoinPrivateRoom={(fragment) => {
              const socket = client;
              if (socket)
                void reserve(async () => {
                  await socket.joinPrivate(fragment);
                  return fragment;
                });
            }}
            onPlayLocal={() => {
              const bot = props.catalog.bots.find(
                (item) => item.id === profile().appearance.bot
              );
              const arena = allowed()[0];
              if (arena && bot)
                void launchStandaloneMatch(
                  window,
                  practiceUrl(window.location.href, arena, bot, versions.sim)
                );
            }}
            settings={settings()}
            onGraphicsQualityChange={(graphicsQuality) => {
              configure({ graphicsQuality });
            }}
            onPostProcessingChange={(postProcessing) => {
              configure({ postProcessing });
            }}
            onShadowsChange={(shadows) => {
              configure({ shadows });
            }}
            onFootIkChange={(footIk) => {
              configure({ footIk });
            }}
            onPositionalAudioChange={(positionalAudio) => {
              configure({ positionalAudio });
            }}
            onMasterVolumeChange={(masterVolume) => {
              configure({ masterVolume });
            }}
            onSfxVolumeChange={(sfxVolume) => {
              configure({ sfxVolume });
            }}
            onMusicVolumeChange={(musicVolume) => {
              configure({ musicVolume });
            }}
          />
        </GameRoot>
      </MessagesContext>
    </main>
  );
}
