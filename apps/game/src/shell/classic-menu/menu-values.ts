// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  MenuAction,
  type MenuSnapshot
} from '@botzin/classic-menu/classic-menu-wasm';

import type {
  RoomSettings,
  RoomSnapshot
} from '../../classic-network/client.ts';
import type { MenuControl } from './layout.ts';
import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';

/** The authored GUI filenames in Rust screen and overlay order. */
export const screens = [
  'mainMenuGui.gui',
  'ServerListMenuGui.gui',
  'gameLobbyGui.gui',
  'avatarMenuGui.gui',
  'optionsMenuGui.gui',
  'creditsMenuGui.gui',
  'helpMenuGui.gui'
] as const;

/** Original modal dialogs in Rust overlay order. */
export const overlays = [
  '',
  'creategameDlg.gui',
  'ingameDlg.gui',
  'optionsMenuGui.gui',
  'endGameDlg.gui'
] as const;

// Original mission names and tooltips from missionList.cs:1-103, en-us.lng:475-494 and pt-br.lng:431-446.
const MISSION_TEXT = {
  deadcolony: {
    desc: m.menu_mission_deadcolony_desc,
    name: m.menu_mission_deadcolony_name
  },
  iceland: {
    desc: m.menu_mission_iceland_desc,
    name: m.menu_mission_iceland_name
  },
  islands: {
    desc: m.menu_mission_islands_desc,
    name: m.menu_mission_islands_name
  },
  metalworld_2: {
    desc: m.menu_mission_metalworld_2_desc,
    name: m.menu_mission_metalworld_2_name
  },
  swamp: { desc: m.menu_mission_swamp_desc, name: m.menu_mission_swamp_name },
  world_1: {
    desc: m.menu_mission_world_1_desc,
    name: m.menu_mission_world_1_name
  },
  world_2: {
    desc: m.menu_mission_world_2_desc,
    name: m.menu_mission_world_2_name
  },
  world_3: {
    desc: m.menu_mission_world_3_desc,
    name: m.menu_mission_world_3_name
  },
  world_4: {
    desc: m.menu_mission_world_4_desc,
    name: m.menu_mission_world_4_name
  },
  world_5: {
    desc: m.menu_mission_world_5_desc,
    name: m.menu_mission_world_5_name
  }
} satisfies Record<string, { desc: () => string; name: () => string }>;

// Original item descriptions from the language overlay and scanItems() bot display names.
const ITEM_NAMES = {
  assaultpistol: m.port_weapon_AssaultPistol,
  assaultrifle: m.ItemDesc_AssaultRifle,
  boobytrap: m.menu_item_boobytrap,
  bot01shape: m.menu_item_bot01shape,
  bot02shape: m.menu_item_bot02shape,
  bot04shape: m.menu_item_bot04shape,
  bot05shape: m.menu_item_bot05shape,
  bot06shape: m.menu_item_bot06shape,
  bot10shape: m.menu_item_bot10shape,
  bot11shape: m.menu_item_bot11shape,
  bot12shape: m.menu_item_bot12shape,
  botg201shape: m.menu_item_botg201shape,
  botg202shape: m.menu_item_botg202shape,
  decoyproducer: m.ItemDesc_DecoyProducer,
  doubledamage: m.menu_item_doubledamage,
  dualcannon: m.ItemDesc_DualCannon,
  dualcannong2: m.port_weapon_DualCannonG2,
  flakcannon: m.ItemDesc_FlakCannon,
  grenadelauncher: m.ItemDesc_GrenadeLauncher,
  guidedmissile: m.ItemDesc_GuidedMissile,
  guidedteleport: m.port_weapon_GuidedTeleport,
  healthpack: m.menu_item_healthpack,
  lightdualcannon: m.ItemDesc_LightDualCannon,
  lightdualcannong2: m.port_weapon_LightDualCannonG2,
  lightflakcannon: m.ItemDesc_LightFlakCannon,
  lightrocketlauncher: m.ItemDesc_LightRocketLauncher,
  lightrollinggrenade: m.ItemDesc_LightRollingGrenade,
  lightsniperrifle: m.ItemDesc_LightSniperRifle,
  lightsubflakcannon: m.port_weapon_LightSubFlakCannon,
  lightvulcangun: m.port_weapon_LightVulcanGun,
  machinegun: m.ItemDesc_MachineGun,
  novagun: m.ItemDesc_NovaGun,
  repairdrone: m.menu_item_repairdrone,
  repairdroneg2: m.menu_item_repairdroneg2,
  rocketlauncher: m.ItemDesc_RocketLauncher,
  rollinggrenade: m.ItemDesc_RollingGrenade,
  shielddrone: m.menu_item_shielddrone,
  shielddroneg2: m.menu_item_shielddroneg2,
  singlecannon: m.ItemDesc_SingleCannon,
  sniperrifle: m.ItemDesc_SniperRifle,
  subflakcannon: m.port_weapon_SubFlakCannon,
  teleportgun: m.ItemDesc_TeleportGun,
  vulcangun: m.port_weapon_VulcanGun,
  wallpistol: m.ItemDesc_WallPistol
};

/** Selects the active language overlay key from the loaded menu art root. */
const menuLocale = (data: MenuData) =>
  data.artRoot.endsWith('/br') ? 'br' : 'en';

/** Resolves a mission's localized display name from the original language tables. */
export const missionName = (data: MenuData, stem: string) =>
  localizedMissionName(stem, menuLocale(data));

/** Reads an original mission label for a screen with its own locale context. */
export function localizedMissionName(stem: string, locale: 'br' | 'en') {
  const key = stem.toLowerCase();
  const entry = Object.hasOwn(MISSION_TEXT, key)
    ? MISSION_TEXT[key as keyof typeof MISSION_TEXT]
    : undefined;
  return entry
    ? entry.name({}, { locale: locale === 'br' ? 'pt-BR' : 'en' })
    : stem;
}

/** Resolves a mission's localized tooltip description from the original language tables. */
export const missionDescription = (data: MenuData, stem: string) => {
  const key = stem.toLowerCase();
  const entry = Object.hasOwn(MISSION_TEXT, key)
    ? MISSION_TEXT[key as keyof typeof MISSION_TEXT]
    : undefined;
  return entry
    ? entry.desc({}, { locale: menuLocale(data) === 'br' ? 'pt-BR' : 'en' })
    : '';
};

/** Resolves an item or bot through the current locale's original .lng table and `scanItems()` names. */
export const itemName = (data: MenuData, className: string) => {
  const key = className.toLowerCase();
  const message = Object.hasOwn(ITEM_NAMES, key)
    ? ITEM_NAMES[key as keyof typeof ITEM_NAMES]
    : undefined;
  return message
    ? message({}, { locale: menuLocale(data) === 'br' ? 'pt-BR' : 'en' })
    : (data.text.items[key] ?? className);
};

/** Host settings reflect the latest acknowledged server snapshot in a room. */
export const settingsOf = (state: MenuSnapshot, data: MenuData) => ({
  bots: state.lobby.playersPerClient,
  channel: state.roomLevel,
  map: data.module.missions[state.lobby.missionIndex]?.stem ?? 'world_1',
  turnSeconds: state.lobby.turnTimeSecs,
  wind: state.lobby.windEnabled
});

/** Reconciles a restored or promoted host's editor with the acknowledged room using its WASM menu actions. */
export const syncLobbySettings = (
  menu: ReturnType<MenuData['module']['createMenu']>,
  data: MenuData,
  desired: RoomSettings
) => {
  for (
    let i = 0;
    i < data.module.missions.length &&
    settingsOf(menu.snapshot(), data).map !== desired.map;
    i++
  )
    menu.dispatch(MenuAction.LobbySelectMission, 1, 0);
  for (
    let i = 0;
    i < 3 && menu.snapshot().lobby.turnTimeSecs !== desired.turnSeconds;
    i++
  )
    menu.dispatch(MenuAction.LobbySelectTurnTime, 1, 0);
  if (menu.snapshot().lobby.playersPerClient !== desired.bots)
    menu.dispatch(MenuAction.LobbySelectNumBotz, 1, 0);
  if (menu.snapshot().lobby.windEnabled !== desired.wind)
    menu.dispatch(MenuAction.LobbyToggleWind, 0, 0);
  const actual = settingsOf(menu.snapshot(), data);
  return (
    actual.map === desired.map &&
    actual.channel === desired.channel &&
    actual.bots === desired.bots &&
    actual.turnSeconds === desired.turnSeconds &&
    actual.wind === desired.wind
  );
};

/** The account standing InfoGui shows beside the points (ADR 0062); empty for a guest. */
export type MenuProgress = {
  readonly credits?: number;
  readonly pendingPoints?: number;
  readonly rank?: null | number;
  readonly total?: number;
  readonly xpPoints?: number;
};

/** Values assigned by InfoGui, the avatar GUI and GameLobbyGui when the active player changes. */
export function menuValue(
  control: MenuControl,
  state: MenuSnapshot,
  data: MenuData,
  room: null | RoomSnapshot,
  nick: string,
  points = 0,
  progress: MenuProgress = {}
) {
  const { avatar, lobby } = state;
  const bot = data.module.catalog.find(
    (item) => item.id === avatar.selectedBotId
  );
  const botLabel = bot ? itemName(data, bot.className) : '';
  const statNames = {
    DX: 'dx',
    HT: 'ht',
    IQ: 'iq',
    SP: 'dx',
    ST: 'st'
  } as const;
  const statMatch = /^(?:Player)?(HT|ST|SP|IQ|DX)(?:Val(xp|Progress)?)?$/u.exec(
    control.name
  );
  if (statMatch) {
    const stat =
      avatar.stats[statNames[statMatch[1] as keyof typeof statNames]];
    return String(
      statMatch[2] === 'xp'
        ? stat.bonus
        : statMatch[2] === 'Progress'
          ? stat.total / 2
          : stat.total
    );
  }
  const settings = room?.settings ?? settingsOf(state, data);
  const fields: Readonly<Record<string, string>> = {
    BotName: botLabel,
    GameLobbyBotName: botLabel,
    // `gamelobby.cs:104`: `GameLobbyBotzNumber.setValue("x" @ %value)`.
    GameLobbyBotzNumber: `X${String(settings.bots)}`,
    GameLobbyCargoProgress: String(
      (lobby.curPayload / Math.max(1, lobby.maxPayload)) * 100
    ),
    GameLobbyCargoValue: `${String(lobby.curPayload)}/${String(lobby.maxPayload)}`,
    // `gamelobby.cs:361`: `GameLobbyMissionName.setValue($Client::Mission.name)`.
    GameLobbyMissionName: missionName(data, settings.map),
    GameLobbyServerName: room?.name ?? '',
    // `gamelobby.cs:90`: `GameLobbyTurnTime.setValue(%time)`.
    GameLobbyTurnTime: String(settings.turnSeconds),
    NUVal: String(avatar.xpRemaining),
    PlayerCredits: `${String(progress.credits ?? avatar.credits)}/${String(avatar.gold)}`,
    PlayerNick:
      progress.xpPoints === undefined
        ? nick
        : `${nick} · ${String(progress.xpPoints)} XP`,
    // ADR 0062: committed points (no floor, shown as `max(0, points)`), awards waiting for re-simulation in brackets.
    PlayerPoints:
      progress.pendingPoints === undefined || progress.pendingPoints === 0
        ? String(Math.max(0, points))
        : `${String(Math.max(0, points))} (${progress.pendingPoints > 0 ? '+' : ''}${String(progress.pendingPoints)})`,
    // `InfoGui.gui:311`: `PlayerRanking.setValue(UserInfo.ranking @ "/" @ UserInfo.TotalRK)`; unranked shows a dash.
    PlayerRanking:
      progress.rank === undefined || progress.rank === null
        ? '—'
        : progress.total === undefined
          ? String(progress.rank)
          : `${String(progress.rank)}/${String(progress.total)}`,
    VersionText: 'v1.17'
  };
  return fields[control.name] ?? control.fields.text ?? '';
}
