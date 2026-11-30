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

type LocalizedMission = {
  readonly br: { readonly desc: string; readonly name: string };
  readonly en: { readonly desc: string; readonly name: string };
};

// Original mission names and tooltips from `missionList.cs:1-103`, `en-us.lng:475-494`, and `pt-br.lng:431-446`.
// `pt-br.lng` ends at `Map_Islands_name`, so G2 maps (`metalworld_2`, `deadcolony`) keep the shipped English strings.
const MISSION_TEXT: Readonly<Record<string, LocalizedMission>> = {
  deadcolony: {
    br: {
      desc: 'Where the vanishes has no signs...',
      name: 'Ghost Zone'
    },
    en: {
      desc: 'Where the vanishes has no signs...',
      name: 'Ghost Zone'
    }
  },
  iceland: {
    br: {
      desc: 'Aqui boa pontaria e essencial',
      name: 'Mundo Gelado'
    },
    en: {
      desc: 'Marksmanship is essential here',
      name: 'Ice World'
    }
  },
  islands: {
    br: {
      desc: 'Paraíso Tropical',
      name: 'Arquipélago'
    },
    en: {
      desc: 'Tropical Paradise',
      name: 'Archipelago'
    }
  },
  metalworld_2: {
    br: {
      desc: 'Far away from Metal World...',
      name: 'Acid World'
    },
    en: {
      desc: 'Far away from Metal World...',
      name: 'Acid World'
    }
  },
  swamp: {
    br: {
      desc: 'Fase de terror',
      name: 'Pântano'
    },
    en: {
      desc: 'Horror World',
      name: 'Swamp'
    }
  },
  world_1: {
    br: {
      desc: 'Aqui boa pontaria e essêncial',
      name: 'Rio Bravo'
    },
    en: {
      desc: 'Marksmanship is essential here',
      name: 'Brave River'
    }
  },
  world_2: {
    br: {
      desc: 'Não caia no vazio... Você não voltará!',
      name: 'Mundo Espacial'
    },
    en: {
      desc: "Don't fall into the void... You will not be back!",
      name: 'Space World'
    }
  },
  world_3: {
    br: {
      desc: 'O Reino de Netuno',
      name: 'Mundo Maritimo'
    },
    en: {
      desc: "Neptune's Kingdom",
      name: 'Water World'
    }
  },
  world_4: {
    br: {
      desc: 'Mire com cuidado e nao caia na Lava!',
      name: 'Mundo Vulcânico'
    },
    en: {
      desc: "Aim carefully and don't fall in the Lava!",
      name: 'Vulcan World'
    }
  },
  world_5: {
    br: {
      desc: 'Nenhuma forma de vida biológica pode habitar este mundo.',
      name: 'Mundo Metalico'
    },
    en: {
      desc: 'No biological life form can survive in this world.',
      name: 'Metal World'
    }
  }
};

// Original bot display names from `originals/scripts/decompiled/base/main.cs:672-682` (`scanItems()`).
const BOT_NAMES: Readonly<Record<string, string>> = {
  bot01shape: 'G1 BABYBOY',
  bot02shape: 'G1 SMARTY-M',
  bot04shape: 'G1 BABYFAT',
  bot05shape: 'G1 SATURN',
  bot06shape: 'G1 LEGSPHERE',
  botg201shape: 'G2 BOT-G201',
  botg202shape: 'G2 BOT-G202'
};

/** Selects the active language overlay key from the loaded menu art root. */
const menuLocale = (data: MenuData) =>
  data.artRoot.endsWith('/br') ? 'br' : 'en';

/** Resolves a mission's localized display name from the original language tables. */
export const missionName = (data: MenuData, stem: string) =>
  localizedMissionName(stem, menuLocale(data));

/** Reads an original mission label for a screen with its own locale context. */
export function localizedMissionName(
  stem: string,
  locale: keyof LocalizedMission
) {
  const key = stem.toLowerCase();
  const entry = Object.hasOwn(MISSION_TEXT, key)
    ? MISSION_TEXT[key]
    : undefined;
  return entry ? entry[locale].name : stem;
}

/** Resolves a mission's localized tooltip description from the original language tables. */
export const missionDescription = (data: MenuData, stem: string) => {
  const key = stem.toLowerCase();
  const entry = Object.hasOwn(MISSION_TEXT, key)
    ? MISSION_TEXT[key]
    : undefined;
  return entry ? entry[menuLocale(data)].desc : '';
};

/** Resolves an item or bot through the current locale's original .lng table and `scanItems()` names. */
export const itemName = (data: MenuData, className: string) => {
  const key = className.toLowerCase();
  return (
    (Object.hasOwn(data.text.items, key) ? data.text.items[key] : undefined) ??
    (Object.hasOwn(BOT_NAMES, key) ? BOT_NAMES[key] : undefined) ??
    className
  );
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
  readonly pendingPoints?: number;
  readonly rank?: null | number;
  readonly total?: number;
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
    PlayerCredits: `${String(avatar.credits)}/${String(avatar.gold)}`,
    PlayerNick: nick,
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
