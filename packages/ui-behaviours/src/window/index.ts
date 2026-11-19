// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/window` entry: the window layout, its reducer, stacking, the keyboard chords,
// persistence parsing and the attributes a frame renders with. Pure and DOM-free.
export { windowAttrs, type WindowAttrs } from './attrs.ts';
export {
  nudgeOf,
  nudgePlacement,
  nudgeSteps,
  type KeyChord
} from './keyboard.ts';
export {
  windowEntry,
  windowLayoutReducer,
  type WindowAction,
  type WindowEntry,
  type WindowLayout,
  type WindowRecord
} from './layout.ts';
export {
  maxOffsetFor,
  parsePlacement,
  parseWindowLayout,
  serializeWindowLayout,
  windowLayoutVersion,
  type ParseOptions,
  type WindowLayoutDocument
} from './persist.ts';
export { isTop, pushTop, raise, removeFromStack, zIndexOf } from './z-order.ts';
