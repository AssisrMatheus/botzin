import type { LobbyAppearance, TeamSize } from '../../lobby-network/client.ts';
import type { MenuCatalog } from './catalog.ts';

import {
  readPlayerValue,
  writePlayerValue
} from '../../classic-network/profile-storage.ts';

/** Appearance and matchmaking preferences retained by this browser. */
export type LobbyProfile = {
  readonly appearance: LobbyAppearance;
  readonly modes: TeamSize[];
  readonly nickname: string;
  readonly vetoes: string[];
};

/** A fresh profile for static rendering or a new guest. */
export const initialProfile = (
  catalog: MenuCatalog,
  nickname: string
): LobbyProfile => ({
  appearance: {
    bot: catalog.bots[0]?.id ?? 'bot01',
    pose: 'root',
    weapon: null
  },
  modes: [1],
  nickname,
  vetoes: []
});

const KEY = 'botzin.lobby.profile.v1';

/** Reads player preferences defensively, including old catalogs and storage-disabled browsers. */
export const loadProfile = (catalog: MenuCatalog): LobbyProfile => {
  const guest = 'Pilot-' + crypto.randomUUID().slice(0, 8);
  const initial = initialProfile(catalog, guest);
  try {
    const saved: unknown = JSON.parse(readPlayerValue('lobby', KEY) ?? 'null');
    const nickname = sessionStorage.getItem('botzin.lobby.nickname') ?? guest;
    sessionStorage.setItem('botzin.lobby.nickname', nickname);
    if (!saved || typeof saved !== 'object') return { ...initial, nickname };
    const appearance = 'appearance' in saved ? saved.appearance : null;
    const selected =
      appearance &&
      typeof appearance === 'object' &&
      'bot' in appearance &&
      typeof appearance.bot === 'string' &&
      catalog.bots.some((bot) => bot.id === appearance.bot) &&
      'pose' in appearance &&
      typeof appearance.pose === 'string' &&
      'weapon' in appearance &&
      (appearance.weapon === null || typeof appearance.weapon === 'string')
        ? {
            bot: appearance.bot,
            pose: appearance.pose,
            weapon: appearance.weapon
          }
        : initial.appearance;
    return {
      appearance: selected,
      modes:
        'modes' in saved && Array.isArray(saved.modes)
          ? saved.modes.filter(
              (mode): mode is TeamSize => mode === 1 || mode === 2 || mode === 3
            )
          : initial.modes,
      nickname,
      vetoes:
        'vetoes' in saved && Array.isArray(saved.vetoes)
          ? saved.vetoes.filter((id): id is string =>
              catalog.maps.some((map) => map.id === id)
            )
          : []
    };
  } catch {
    return initial;
  }
};

/** Stores cosmetics and vetoes per browser and presence identity per tab. */
export const saveProfile = (profile: LobbyProfile) => {
  try {
    sessionStorage.setItem('botzin.lobby.nickname', profile.nickname);
    // spec: docs/specs/networking/accounts.md#profile
    writePlayerValue(
      'lobby',
      JSON.stringify({
        appearance: profile.appearance,
        modes: profile.modes,
        vetoes: profile.vetoes
      }),
      KEY
    );
  } catch {
    // The in-memory profile stays usable with storage disabled.
  }
};
