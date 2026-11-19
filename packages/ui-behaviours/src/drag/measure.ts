/**
 * The DOM read a drag makes once, at its start: boxes in layer units (odinlite `hudLayout/measure.ts`, T-407). The
 * layer's scale comes from `readUiScale` (`../scale/source.ts`). Called from event handlers only.
 */

import { type Rect } from '../anchor/model.ts';
import { toLayerRect } from './delta.ts';

// spec: docs/specs/ui/behaviours.md#scaling
/** Measures an element's box in the layer's local coordinates and units. */
export const measureLayerRect = (
  el: Element,
  layer: Element,
  scale: number
): Rect =>
  toLayerRect(el.getBoundingClientRect(), layer.getBoundingClientRect(), scale);
