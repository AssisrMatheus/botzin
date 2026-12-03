// spec: docs/specs/ui/classic-menu.md#control-layout
// Pure presentational `GameLobbyMissionPic` mission banner image and tooltip.
import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { roomMissionBannerRecipe } from './room.recipe.ts';

/** Props of `RoomMissionBanner`. */
export type RoomMissionBannerProps = PresetThemeProps & {
  /** Localized mission name for accessibility. */
  readonly alt: string;
  /** Extra classes for the banner image. */
  readonly class?: ClassValue;
  /** Mission banner image URL. */
  readonly src: string;
  /** Localized mission description tooltip. */
  readonly title?: string;
};

/**
 * Renders the room lobby mission banner image and tooltip.
 * @param props the mission banner props
 * @returns the banner image element
 */
export function RoomMissionBanner(props: RoomMissionBannerProps) {
  return (
    <img
      decoding="async"
      loading="lazy"
      alt={props.alt}
      class={roomMissionBannerRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      draggable="false"
      src={props.src}
      title={props.title}
    />
  );
}
