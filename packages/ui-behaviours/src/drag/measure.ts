/**
 * The DOM reads a drag makes once, at its start: the layer's accumulated scale and boxes in layer units (odinlite
 * `hudLayout/measure.ts`, T-407). Called from event handlers only, never at module scope.
 */

import { type Rect } from '../anchor/model.ts';
import { accumulatedScale, toLayerRect } from './delta.ts';

// spec: docs/specs/ui/behaviours.md#scaling
/** Measures the scale accumulated on a layer (CSS `zoom` and transforms above it): rendered over layout width. */
export const measureScale = (layer: HTMLElement): number =>
  accumulatedScale(layer.getBoundingClientRect().width, layer.offsetWidth);

// spec: docs/specs/ui/behaviours.md#scaling
/** Measures an element's box in the layer's local coordinates and units. */
export const measureLayerRect = (
  el: Element,
  layer: Element,
  scale: number
): Rect =>
  toLayerRect(el.getBoundingClientRect(), layer.getBoundingClientRect(), scale);
