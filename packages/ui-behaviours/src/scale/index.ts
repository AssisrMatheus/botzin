// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/scale` entry: the UI scale (base times user multiplier, clamps, snapping), the 4:3 frame
// fit, the zoom chords, the layer's attributes, and the DOM watchers and reader. No DOM access at module scope.
export { classicFrame, frameFit, frameFitWidth, layerUnits } from './frame.ts';
export type { FrameFit, FrameSize } from './frame.ts';
export {
  accumulatedScale,
  clampUserScale,
  devicePixelsPerUnit,
  scaleRange,
  snapScale,
  stepUserScale,
  uiScale,
  userScaleRange
} from './model.ts';
export type { ScaleInput, ScaleRange, UserScaleRange } from './model.ts';
export { measureStage, readUiScale, watchStage } from './source.ts';
export type { StageMetrics, UiScaleSource } from './source.ts';
export { scaleAttrs } from './style.ts';
export type { ScaleAttrs } from './style.ts';
export { zoomStepOfKey, zoomStepOfWheel } from './zoom.ts';
export type { ZoomChord } from './zoom.ts';
