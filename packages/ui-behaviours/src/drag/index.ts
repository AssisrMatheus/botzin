// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/drag` entry: following a pointer, and the arithmetic that turns screen pixels into layer
// units. No DOM access at module scope.
export {
  bindDrag,
  type BindDragOptions,
  type DragSample
} from './bind-drag.ts';
export {
  accumulatedScale,
  dragDeclarations,
  dragDelta,
  dragThreshold,
  isDrag,
  movedRect,
  toLayerRect,
  type ClientRect
} from './delta.ts';
export { measureLayerRect, measureScale } from './measure.ts';
