// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
// The out-of-match menu's frame fit on touch-only devices (design `work/mobile-touch/design.md` section 5). Desktop,
// every non-touch device and any touch screen big enough to read the frame keep `frameFit` unchanged; only a very
// small touch-only stage changes. Pure.
import {
  type FrameFit,
  frameFit,
  frameFitWidth
} from '@botzin/ui-behaviours/scale';

/**
 * How the menu frame meets the stage: `contain` is the desktop fit, `width` scales the frame to the stage's width and
 * pans it vertically, `rotate` keeps the contained frame under the rotate hint.
 */
export type MenuFitMode = 'contain' | 'rotate' | 'width';

/** Below this stage side, in CSS pixels, a touch-only stage is very small (a phone). */
export const VERY_SMALL_SIDE = 480;

/**
 * The fit mode for a stage: a landscape touch-only stage shorter than 480 px fits the width, a portrait touch-only
 * stage narrower than 480 px asks to rotate, and everything else contains the frame as on desktop.
 */
export const menuFitMode = (
  stageWidth: number,
  stageHeight: number,
  touchOnly: boolean
): MenuFitMode => {
  if (!touchOnly || !(stageWidth > 0 && stageHeight > 0)) return 'contain';
  if (stageWidth >= stageHeight)
    return stageHeight < VERY_SMALL_SIDE ? 'width' : 'contain';
  return stageWidth < VERY_SMALL_SIDE ? 'rotate' : 'contain';
};

/** The menu frame's box for a stage: `frameFitWidth` in the `width` mode, `frameFit` otherwise. */
export const menuFit = (
  stageWidth: number,
  stageHeight: number,
  touchOnly: boolean
): FrameFit =>
  menuFitMode(stageWidth, stageHeight, touchOnly) === 'width'
    ? frameFitWidth(stageWidth, stageHeight)
    : frameFit(stageWidth, stageHeight);
