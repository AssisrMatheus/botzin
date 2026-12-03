// spec: docs/specs/ui/classic-menu.md#control-layout
import { GAME_FILES_ROOT } from '../../engine/assets/game-files.ts';
import { readTextureQuality } from '../../engine/player-graphics.ts';

/** The configured Classic content folder, or the game files in the pinned release. */
export const menuAssetsRoot = () => {
  const root = import.meta.env.PUBLIC_BOTZIN_MENU_ASSETS;
  return ((root === '' ? undefined : root) ?? GAME_FILES_ROOT).replace(
    /\/+$/u,
    ''
  );
};

/** Localized art shared by the menu and overlays in direct match URLs. */
export const menuArtRoot = (locale: string) =>
  `${menuAssetsRoot()}/menu-art/${locale === 'pt-BR' ? 'br' : 'en'}`;

/** Selects the reviewed inventory illustration for a numbered catalog entry. */
export const inventoryArtUrl = (
  artRoot: string,
  id: number,
  large: boolean,
  quality = readTextureQuality()
) => {
  const folder = quality === 'classic' ? 'inventory' : 'reviewed/inventory';
  return `${artRoot}/${folder}/${String(id)}${large ? '_big' : ''}.png`;
};
