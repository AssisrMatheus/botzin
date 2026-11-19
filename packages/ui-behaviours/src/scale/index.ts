// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/scale` entry: the UI scale (base times user multiplier, clamps, snapping), the 4:3 frame
// fit, the zoom chords, the layer's attributes, and the DOM watchers and reader. No DOM access at module scope.
export {
  classicFrame,
  frameFit,
  layerUnits,
  type FrameFit,
  type FrameSize
} from './frame.ts';
export {
  accumulatedScale,
  clampUserScale,
  devicePixelsPerUnit,
  scaleRange,
  snapScale,
  stepUserScale,
  uiScale,
  userScaleRange,
  type ScaleInput,
  type ScaleRange,
  type UserScaleRange
} from './model.ts';
export {
  measureStage,
  readUiScale,
  watchStage,
  type StageMetrics,
  type UiScaleSource
} from './source.ts';
export { scaleAttrs, type ScaleAttrs } from './style.ts';
export { zoomStepOfKey, zoomStepOfWheel, type ZoomChord } from './zoom.ts';
