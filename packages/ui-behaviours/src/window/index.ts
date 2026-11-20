// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/window` entry: the window layout, its reducer, stacking, the keyboard chords,
// persistence parsing and the attributes a frame renders with. Pure and DOM-free.
export { windowAttrs } from './attrs.ts';
export type { WindowAttrs } from './attrs.ts';
export { nudgeOf, nudgePlacement, nudgeSteps } from './keyboard.ts';
export type { KeyChord } from './keyboard.ts';
export { windowEntry, windowLayoutReducer } from './layout.ts';
export type {
  WindowAction,
  WindowEntry,
  WindowLayout,
  WindowRecord
} from './layout.ts';
export {
  maxOffsetFor,
  parsePlacement,
  parseWindowLayout,
  serializeWindowLayout,
  windowLayoutVersion
} from './persist.ts';
export type { ParseOptions, WindowLayoutDocument } from './persist.ts';
export { isTop, pushTop, raise, removeFromStack, zIndexOf } from './z-order.ts';
