// The cells of the map world's per-frame view: numbers a frame hands to the world's updates through one typed array, so
// that none is passed (and boxed) as an argument (T-330, T-340). The scene refills them each frame.

/** The view's cell: the canvas height in device pixels (the terrain's level of detail). */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const WORLD_CANVAS_HEIGHT = 0;
/** The view's cell: the original's detail viewport height, `800` wide at the canvas aspect (the statics' levels). */
export const WORLD_DETAIL_HEIGHT = 1;
/** The view's cell: the frame's animation clock in milliseconds (the projected shadows' bitmap ages). */
export const WORLD_CLOCK_MS = 2;
/** The view's cell: the frame's animation clock in seconds (the scene objects' clock). */
export const WORLD_CLOCK_S = 3;
/** The cells of the view array. */
export const WORLD_VIEW_CELLS = 4;
