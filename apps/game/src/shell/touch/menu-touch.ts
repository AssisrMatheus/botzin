// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
// The menu's touch chunk: loaded by `MenuContainer` with a dynamic `import()` only while the device is touch-only, so a
// desktop page never fetches it, adds none of its listeners and gets none of its CSS.
import { watchKeyboard } from './keyboard.ts';
import { watchLongPressTitles } from './long-press.ts';
import './touch.css';

/** Mounts the menu stage's touch behaviours (keyboard inset and long-press titles); returns their cleanup. */
export const mountMenuTouch = (stage: HTMLElement): (() => void) => {
  const stopKeyboard = watchKeyboard(stage);
  const stopTitles = watchLongPressTitles(stage);
  return () => {
    stopTitles();
    stopKeyboard();
  };
};
