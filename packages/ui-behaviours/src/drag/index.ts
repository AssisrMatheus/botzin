// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/drag` entry: following a pointer, and the arithmetic that turns screen pixels into layer
// units. No DOM access at module scope.
export { bindDrag } from './bind-drag.ts';
export type { BindDragOptions, DragSample } from './bind-drag.ts';
export {
  dragDeclarations,
  dragDelta,
  dragThreshold,
  isDrag,
  movedRect,
  toLayerRect
} from './delta.ts';
export type { ClientRect } from './delta.ts';
export { measureLayerRect } from './measure.ts';
