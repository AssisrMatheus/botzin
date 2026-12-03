// spec: docs/specs/ui/classic-menu.md#control-layout
import type { MenuSnapshot } from '@botzin/classic-menu/classic-menu-wasm';
import type { JSX } from '@solidjs/web';

import {
  CPU_DIFFICULTIES,
  type CpuDifficulty,
  isCpuDifficulty,
  ROOM_TEAM_CAPACITY
} from '@botzin/transport/classic-room';
import { Checkbox } from '@botzin/ui/checkbox';
import {
  type RoomRosterPlayer,
  roomSandboxToggleRecipe,
  RoomBotPreview as UiRoomBotPreview,
  RoomMissionBanner as UiRoomMissionBanner,
  RoomModeFlag as UiRoomModeFlag,
  RoomShareButton as UiRoomShareButton,
  RoomTeamRoster as UiRoomTeamRoster
} from '@botzin/ui/menu/room';
import { createEffect, createMemo, createSignal, onSettled } from 'solid-js';

import type { RoomMode, RoomSnapshot } from '../../classic-network/client.ts';
import type { MenuControl } from './layout.ts';
import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { readTextureQuality } from '../../engine/player-graphics.ts';
import { loadMenuPreviewRenderer } from '../../scenes/registry.ts';
import { createTextureQuality } from '../hud/texture-quality.ts';
import { inventoryArtUrl } from './menu-assets.ts';
import {
  itemName,
  missionDescription,
  missionName,
  settingsOf
} from './menu-values.ts';

/** Live room state passed from `MenuContainer` into the room visual renderers. */
export type RoomVisualsProps = {
  /** The host's CPU commands; absent where the room cannot change them. */
  readonly cpu?: {
    readonly add: (team: 1 | 2, difficulty: CpuDifficulty) => void;
    readonly remove: (index: number) => void;
  };
  readonly data: MenuData;
  readonly room: () => null | RoomSnapshot;
  readonly state: () => MenuSnapshot;
};

/** Extracts the bot bundle key from the selected catalog entry's model directory. */
const previewBot = (shapeDir: string) =>
  /^player\/(bot(?:\d{2}|g2_\d{2}))\/$/u.exec(shapeDir)?.[1];

/** File selected for both the in-room banner and its shared preview. */
export const missionBannerFile = (
  stem: string,
  quality = readTextureQuality()
) => `${stem.toLowerCase()}${quality === 'classic' ? '' : '_reviewed'}.png`;

/** Derives the private mission banner URL from the loaded menu art root. */
export const missionBannerUrl = (
  artRoot: string,
  stem: string,
  quality = readTextureQuality()
) => {
  const base = artRoot.replace(/\/menu-art\/(?:en|br)$/u, '');
  return `${base}/menu-missions/${missionBannerFile(stem, quality)}`;
};

/** Resolves a player's displayed HT/ST/IQ/DX stats from live local state or catalog bot base values. */
const playerStats = (
  data: MenuData,
  state: MenuSnapshot,
  botDef: string,
  local: boolean
) => {
  if (local) {
    const { dx, ht, iq, st } = state.avatar.stats;
    return { dx: dx.total, ht: ht.total, iq: iq.total, st: st.total };
  }
  const key = botDef.toLowerCase();
  const bot = data.module.catalog.find(
    (item) => item.className.toLowerCase() === key
  );
  return {
    dx: bot?.dx ?? 100,
    ht: bot?.ht ?? 100,
    iq: bot?.iq ?? 100,
    st: bot?.st ?? 100
  };
};

/** The localized name of a CPU difficulty. */
const difficultyLabel = (difficulty: CpuDifficulty) =>
  ({
    advanced: m.menu_cpu_advanced,
    novice: m.menu_cpu_novice,
    pro: m.menu_cpu_pro
  })[difficulty]();

/**
 * The patente badge a CPU card shows, by difficulty: Novice `level_01`, Advanced `level_05`, Pro `level_09`, the
 * start, middle and top of the badge range. Display only; CPUs have no account.
 */
// spec: ADR 0062 (owner, 2026-11-30)
const CPU_PATENT: Readonly<Record<CpuDifficulty, number>> = {
  advanced: 5,
  novice: 1,
  pro: 9
};

/** The badge a player card shows: the seat's patente (1..9), the first badge for a guest or an unknown value. */
const patentBadge = (patent: number | undefined) =>
  patent !== undefined && Number.isInteger(patent) && patent >= 1 && patent <= 9
    ? patent
    : 1;

/** Whether the room's host may change CPUs now: waiting in the room, before a round or while others finish one. */
const hostCanChangeCpus = (room: RoomSnapshot) =>
  room.host && room.phase === 'room' && room.roundActive !== true;

/**
 * Builds the ordered roster rows for one team column (`1` = red, `2` = white): its players, then its CPUs in list
 * order. The host's rows carry the remove control.
 */
const teamRosterRows = (
  data: MenuData,
  state: MenuSnapshot,
  room: null | RoomSnapshot,
  team: 1 | 2,
  cpu: RoomVisualsProps['cpu']
): readonly RoomRosterPlayer[] => {
  if (!room) return [];
  const localIndex = room.slot;
  const players = room.players.flatMap((player, index) => {
    if (player.team !== team) return [];
    const stats = playerStats(data, state, player.botDef, index === localIndex);
    return [
      {
        ...stats,
        host: index === 0,
        nickname: player.nickname,
        // `gamelobby.cs:261,266`: the ranking number and `level_0<patent>`; ADR 0062 standing from the seat ticket.
        rankArtSrc: `${data.artRoot}/lobby/level_0${String(patentBadge(player.patent))}.png`,
        ranking: String(player.rank ?? 0),
        ready: player.ready
      }
    ];
  });
  const removable = cpu !== undefined && hostCanChangeCpus(room);
  const cpus = room.cpus.flatMap((seat, index) =>
    seat.team === team
      ? [
          {
            cpu: true,
            dx: 0,
            host: false,
            ht: 0,
            iq: 0,
            // Named by its difficulty and numbered per room so rows of one difficulty differ.
            nickname: m.menu_cpu_name({
              difficulty: difficultyLabel(seat.difficulty),
              number: index + 1
            }),
            rankArtSrc: `${data.artRoot}/lobby/level_0${String(CPU_PATENT[seat.difficulty])}.png`,
            ranking: '',
            ready: true,
            ...(removable
              ? {
                  remove: {
                    label: m.menu_cpu_remove(),
                    /** Removes this CPU. */
                    onRemove: () => {
                      cpu.remove(index);
                    }
                  }
                }
              : {}),
            st: 0
          }
        ]
      : []
  );
  return [...players, ...cpus];
};

/** Renders the room-creation sandbox mode checkbox inside the lower-left slot of CreateGameDlg. */
export function CreateRoomSandboxToggle(props: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <Checkbox
      checked={props.checked}
      class={roomSandboxToggleRecipe()}
      disabled={props.disabled}
      onCheckedChange={(checked) => {
        props.onChange(checked === true);
      }}
      tone="lobby"
    >
      {m.menu_sandbox_mode()}
    </Checkbox>
  );
}

/** Renders the selected bot inside the DOM `GuiObjectView`, with the portrait available during loading or failure. */
// script:base/client/gamelobby.cs:114-124
// script:base/client/ui/avatarMenuGui.gui:862-876
export function RoomBotPreview(
  props: RoomVisualsProps & { readonly fieldOfView?: string }
) {
  const quality = createTextureQuality();
  /** Reads the currently selected bot entry from the loaded catalog. */
  const selected = () =>
    props.data.module.catalog.find(
      (item) => item.id === props.state().avatar.selectedBotId
    );
  /** Resolves the selected bot's display label for accessibility. */
  const label = () => {
    const bot = selected();
    return bot ? itemName(props.data, bot.className) : '';
  };
  /** Resolves the full-body `_big.png` portrait URL for the selected bot. */
  const src = () => {
    const id = selected()?.id ?? 17;
    return inventoryArtUrl(props.data.artRoot, id, true, quality());
  };
  const bot = createMemo(() => previewBot(selected()?.shapeDir ?? ''));
  const [ready, setReady] = createSignal(false);
  const lifetime = new AbortController();
  let canvas: HTMLCanvasElement | undefined;
  let stage: ReturnType<typeof mount> | undefined;

  /** Loads the renderer only when a model preview can be drawn. */
  async function mount(element: HTMLCanvasElement) {
    const { createPreviewRenderer } = await loadMenuPreviewRenderer();
    if (lifetime.signal.aborted) return undefined;
    return createPreviewRenderer(
      element,
      props.fieldOfView,
      setReady,
      lifetime.signal
    );
  }

  onSettled(() => () => {
    lifetime.abort();
  });
  createEffect(bot, (name) => {
    if (canvas === undefined || !Reflect.has(navigator, 'gpu'))
      return undefined;
    const request = new AbortController();
    let clear: (() => void) | undefined;
    if (name !== undefined) {
      const renderer = (stage ??= mount(canvas));
      /** Keeps a superseded selection from publishing its frame. */
      const load = async () => {
        try {
          const preview = await renderer;
          if (preview === undefined || request.signal.aborted) return;
          clear = preview.clear;
          await preview.show(name, request.signal);
        } catch {
          if (!request.signal.aborted) setReady(false);
        }
      };
      void load();
    }
    return () => {
      request.abort();
      clear?.();
    };
  });
  return (
    <UiRoomBotPreview
      alt={label()}
      canvasRef={(element) => {
        canvas = element;
      }}
      ready={ready()}
      src={src()}
    />
  );
}

/** Renders the original `GameLobbyMissionPic` 232x38 mission banner and tooltip (`gamelobby.cs:362-363`). */
export function RoomMissionBanner(props: RoomVisualsProps) {
  const quality = createTextureQuality();
  /** Resolves the active room mission stem, falling back to local host settings. */
  const stem = () =>
    props.room()?.settings.map ?? settingsOf(props.state(), props.data).map;
  return (
    <UiRoomMissionBanner
      alt={missionName(props.data, stem())}
      src={missionBannerUrl(props.data.artRoot, stem(), quality())}
      title={missionDescription(props.data, stem())}
    />
  );
}

/** Renders the immutable sandbox mode flag in the classic room lobby header. */
export function RoomModeFlag(props: { readonly mode?: RoomMode }) {
  return <UiRoomModeFlag label={m.menu_sandbox_mode()} mode={props.mode} />;
}

/** Renders the Share icon button next to the room name. */
export function RoomShareButton(props: {
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <UiRoomShareButton
      disabled={props.disabled}
      label={m.menu_share()}
      onClick={props.onClick}
    />
  );
}

/** Renders the original `GameLobbyPlayerBtn` cards inside one team column (`gamelobby.cs:243-294`, `dynamicObjectsGui.gui:13-129`). */
export function RoomTeamRoster(
  props: RoomVisualsProps & { readonly team: 1 | 2 }
) {
  /** Resolves the localized team card background (`tv01_n` red, `tb01_n` white). */
  const cardArt = () =>
    `${props.data.artRoot}/lobby/${props.team === 1 ? 'tv01_n' : 'tb01_n'}.png`;
  /** Filters and enriches the current team's roster rows. */
  const rows = () =>
    teamRosterRows(
      props.data,
      props.state(),
      props.room(),
      props.team,
      props.cpu
    );
  /** The host's Add CPU card: only while the team has a free slot (players and CPUs fill `ROOM_TEAM_CAPACITY`). */
  const addCpu = () => {
    const room = props.room();
    const cpu = props.cpu;
    if (!room || !cpu || !hostCanChangeCpus(room)) return undefined;
    const seats =
      room.players.filter((player) => player.team === props.team).length +
      room.cpus.filter((seat) => seat.team === props.team).length;
    if (seats >= ROOM_TEAM_CAPACITY) return undefined;
    return {
      label: m.menu_cpu_add(),
      /** Adds a CPU of the chosen difficulty to this team. */
      onSelect: (value: string) => {
        if (isCpuDifficulty(value)) cpu.add(props.team, value);
      },
      options: CPU_DIFFICULTIES.map((value) => ({
        label: difficultyLabel(value),
        value
      }))
    };
  };
  return (
    <UiRoomTeamRoster
      addCpu={addCpu()}
      cardArtSrc={cardArt()}
      players={rows()}
      readyArtSrc={`${props.data.artRoot}/lobby/ready.png`}
    />
  );
}

/** Renders original room art for roster columns, mission banner, and bot preview, or undefined for other controls. */
export const renderRoomVisual = (
  control: MenuControl,
  props: RoomVisualsProps
): JSX.Element | undefined => {
  if (control.name === 'GameLobbyMissionPic') {
    return (
      <RoomMissionBanner
        data={props.data}
        room={props.room}
        state={props.state}
      />
    );
  }
  if (
    control.name === 'GameLobbyTeam0Group' ||
    control.name === 'GameLobbyTeam1Group'
  ) {
    return (
      <RoomTeamRoster
        data={props.data}
        cpu={props.cpu}
        room={props.room}
        state={props.state}
        team={control.name === 'GameLobbyTeam0Group' ? 1 : 2}
      />
    );
  }
  if (control.type === 'GuiObjectView') {
    return (
      <RoomBotPreview
        data={props.data}
        fieldOfView={control.fields.forceFOV}
        room={props.room}
        state={props.state}
      />
    );
  }
  return undefined;
};
