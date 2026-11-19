// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/solid` entry: the thin Solid 2 binding over the framework-neutral behaviours.
export {
  createUiScale,
  type UiScale,
  type UiScaleOptions
} from './create-ui-scale.ts';
export {
  createWindowDrag,
  type WindowDragHandlers,
  type WindowDragOptions
} from './create-window-drag.ts';
export {
  createWindowLayout,
  type WindowLayoutActions
} from './create-window-layout.ts';
