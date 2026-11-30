// spec: docs/specs/ui/classic-menu.md#control-layout
// Room visuals and font profiles matching `gameLobbyGui.gui`, `dynamicObjectsGui.gui:13-129`, `gamelobby.cs`,
// and `customProfiles.cs:333-341,433-437` (`GuiBotzin01aTextProfile` Tahoma Bold 12, `GuiBotzin03TextProfile` 04B_03 8).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Stat slot key for a player card in `RoomTeamRoster`. */
export type RoomStatKey = 'dx' | 'ht' | 'iq' | 'st';

/** Mission banner image (`GameLobbyMissionPic`, 232 x 38). */
export const roomMissionBannerRecipe = cva({
  base: 'classic-room-mission pointer-events-none block size-full object-cover',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Container for the 3D bot preview and portrait fallback (`GuiObjectView`). */
export const roomBotViewRecipe = cva({
  base: 'classic-room-bot-view relative grid size-full items-end justify-items-center overflow-hidden bg-game-slot',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Interactive WebGPU canvas overlay supporting idle/orbit drag on the bot preview. */
export const roomBotCanvasRecipe = cva({
  base: 'classic-room-bot-canvas pointer-events-auto absolute inset-0 size-full cursor-grab touch-none select-none active:cursor-grabbing',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Static bot portrait fallback shown while the 3D preview loads or when unavailable. */
export const roomBotImageRecipe = cva({
  base: 'classic-room-bot-image pointer-events-none size-112 object-contain',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Team roster column (`GameLobbyTeam0Group`, `GameLobbyTeam1Group`). */
export const roomRosterRecipe = cva({
  base: 'classic-room-roster flex size-full flex-col overflow-hidden',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** One player card (`GameLobbyPlayerBtn`, 163 x 42, `dynamicObjectsGui.gui:13-129`). */
export const roomPlayerRecipe = cva({
  base: 'classic-room-player relative h-42 w-163 flex-[0_0_42px] overflow-hidden text-game-fg-default',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Team card background artwork (`tv01_n` red, `tb01_n` white). */
export const roomPlayerBgRecipe = cva({
  base: 'classic-room-player-bg pointer-events-none absolute inset-0 block h-42 w-163',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Player rank insignia (`13 x 34`, `dynamicObjectsGui.gui:116-128`). */
export const roomRankRecipe = cva({
  base: 'classic-room-rank pointer-events-none absolute top-3 left-3 block h-34 w-13',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Player nickname caption (`GuiBotzin01aTextProfile`: Tahoma Bold 12, `dynamicObjectsGui.gui:25-37`). */
export const roomNameRecipe = cva({
  base: 'classic-room-name absolute top-2 left-19 h-16 w-141 overflow-hidden font-game-heading text-[12px] leading-[16px] font-bold text-ellipsis whitespace-nowrap',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Ready badge overlay (`48 x 7`, `dynamicObjectsGui.gui:38-50`). */
export const roomReadyRecipe = cva({
  base: 'classic-room-ready pointer-events-none absolute top-18 left-110 block h-7 w-48',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Player ranking number (`GuiBotzin03TextProfile`: 04B_03 8 regular, `dynamicObjectsGui.gui:51-63`). */
export const roomRankingRecipe = cva({
  base: 'classic-room-ranking absolute top-28 left-21 h-9 w-39 overflow-hidden typo-hud-label whitespace-nowrap',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Player card stat readout (`GuiBotzin03TextProfile`: 04B_03 8 regular, `dynamicObjectsGui.gui:64-115`). */
export const roomStatRecipe = cva({
  base: 'classic-room-stat absolute top-29 h-9 w-22 overflow-hidden typo-hud-label whitespace-nowrap',
  defaultVariants: { preset: 'classic', stat: 'ht', theme: 'original' },
  variants: {
    ...baseVariants,
    stat: {
      dx: 'classic-room-stat-dx left-143',
      ht: 'classic-room-stat-ht left-70',
      iq: 'classic-room-stat-iq left-120',
      st: 'classic-room-stat-st left-95'
    }
  }
});

/** Sandbox mode status badge in the room lobby header bar (`GuiBotzin01hTextProfile`: Tahoma Bold 10). */
export const roomModeFlagRecipe = cva({
  base: 'classic-lobby-mode pointer-events-none absolute top-167 right-39 box-border inline-flex h-16 max-w-132 items-center overflow-hidden rounded-[2px] border border-solid border-amber-900 bg-amber-500 px-6 font-game-heading text-[10px] leading-none font-bold tracking-[0.4px] text-ellipsis whitespace-nowrap text-game-fg-default uppercase',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Share icon button at the right end of the room name strip (`GameLobbyServerName`, 18 high, strip edge x = 783). */
export const roomShareButtonRecipe = cva({
  base: 'classic-lobby-share pointer-events-auto absolute top-166 right-17 box-border block size-18 cursor-pointer appearance-none border-0 bg-transparent p-0 text-game-fg-default hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current focus-visible:outline-solid disabled:cursor-not-allowed disabled:opacity-40',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Sandbox mode toggle row inside the lower-left bevel slot of `CreateGameDlg` (`GuiBotzin01TextProfile`: Tahoma Bold 11). */
export const roomSandboxToggleRecipe = cva({
  base: 'classic-sandbox-toggle pointer-events-auto absolute top-346 left-208 box-border inline-flex h-19 w-182 items-center gap-6 px-6 font-game-heading text-[11px] leading-none font-bold text-game-fg-default uppercase select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/**
 * The Add CPU card: an empty player slot (`GameLobbyPlayerBtn` size) under a team's players. It holds either its
 * caption button or, in the same rectangle, the three difficulty rows.
 */
export const roomAddCpuRecipe = cva({
  base: 'classic-room-add-cpu pointer-events-auto relative box-border block h-42 w-163 flex-[0_0_42px] overflow-hidden text-game-fg-default',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The Add CPU card's backdrop, the team card art: dimmed as an unoccupied slot, full while the rows show. */
export const roomAddCpuBgRecipe = cva({
  base: 'classic-room-add-cpu-bg pointer-events-none absolute inset-0 block h-42 w-163 transition-opacity duration-150 motion-reduce:transition-none',
  defaultVariants: { open: false, preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    open: { false: 'opacity-40', true: 'opacity-100' }
  }
});

/** The closed card's whole-slot button. The original's player card has one look (`tv01_n`, `_h` and `_d` are equal), so it has no hover. */
export const roomAddCpuTriggerRecipe = cva({
  base: 'classic-room-add-cpu-trigger absolute inset-0 box-border block size-full cursor-pointer appearance-none border-0 bg-transparent p-0 text-game-fg-default focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current focus-visible:outline-solid',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/**
 * The Add CPU card's caption: where a player's nickname sits (`roomNameRecipe`), one size down (Tahoma Bold 10) and as
 * dim as the empty slot behind it.
 */
export const roomAddCpuLabelRecipe = cva({
  base: 'classic-room-add-cpu-label pointer-events-none absolute top-2 left-19 h-16 w-141 overflow-hidden text-left font-game-heading text-[10px] leading-[16px] font-bold text-ellipsis whitespace-nowrap opacity-40',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/**
 * The difficulty rows: a face-coloured panel over the art's inside (its baked captions, line and icons), within the
 * card's frame, so the card keeps its border, colour and height.
 */
export const roomCpuMenuRecipe = cva({
  base: 'classic-room-cpu-menu absolute top-2 left-2 box-border flex h-36 w-159 flex-col bg-game-display-face-card opacity-100 transition-opacity duration-150 outline-none motion-reduce:transition-none starting:opacity-0',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/**
 * One difficulty row: a third of the card, in the caption face one size down (Tahoma Bold 10, `GuiBotzin01hTextProfile`).
 * The row under the pointer or the keyboard takes the original's lit list face (`lobby/inv01_h`, equal to `inv01_d`).
 */
export const roomCpuMenuItemRecipe = cva({
  base: 'classic-room-cpu-menu-item box-border block h-12 w-full flex-[0_0_12px] cursor-pointer appearance-none overflow-hidden border-0 bg-transparent py-0 pr-4 pl-17 text-left font-game-heading text-[10px] leading-[12px] font-bold text-ellipsis whitespace-nowrap text-game-fg-default outline-none select-none focus:bg-game-display-face-active',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The host's remove control on a CPU row, where a player card shows its stats. */
export const roomCpuRemoveRecipe = cva({
  base: 'classic-room-cpu-remove pointer-events-auto absolute top-24 left-143 box-border block size-15 cursor-pointer appearance-none border-0 bg-transparent p-0 text-center font-game-heading text-[12px] leading-[15px] font-bold text-game-fg-default hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current focus-visible:outline-solid',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
