// View distance (T-465): the `viewDistance` slider scales the mission's `Sky.visibleDistance` and everything the
// original derives from it. In the original the one value is the far plane (`GameProcessCameraQuery`, `bin:0x4840e0`,
// stored at `0x484162`), the end of the distance haze (`SceneState::getHaze`, `bin:0x5cd630`) and the sky box's radius
// (`Sky::calcPoints`, `sky.cc:1162`), so a farther view without a farther haze would draw nothing more (the haze is
// whole at the old far plane) and a nearer one would clip the sky box. The scale therefore moves the three together:
// the far plane, the haze's start and end (the fog keeps its look relative to the view: the same colour and curve over
// a longer or shorter span) and the sky group (scaled about the camera it follows, so the box, its fog bans and the
// cloud layers keep their angles on screen). The fog volumes are height bands with their own distances and stay. At
// scale 1 (`classic`, and `medium`) nothing is touched. Pure data and one live record: it imports no three.js.
// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465

/** The scale drawn now; the sink's `fog` levers read it so their fog stays scaled (`sky-look.ts` `fogOf`). */
export const viewDistance = { scale: 1 };

/** The slider's range (`viewDistance.json`). */
export const VIEW_DISTANCE_RANGE = [0.5, 2] as const;

/** Reads the scale from a resolver's parameters: 1 when absent or out of range. */
// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
export const viewDistanceOf = (params: Readonly<Record<string, unknown>>) => {
  const value = params['view.distanceScale'];

  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(VIEW_DISTANCE_RANGE[1], Math.max(VIEW_DISTANCE_RANGE[0], value))
    : 1;
};

/** The mission fog's distances as the haze reads them. */
export type HazeDistances = {
  readonly distance: number;
  readonly visibleDistance: number;
};

/** The haze's start and end at a scale: both move, so the curve between them keeps its shape. */
export const scaledHaze = <T extends HazeDistances>(
  fog: T,
  scale: number
): T => ({
  ...fog,
  distance: fog.distance * scale,
  visibleDistance: fog.visibleDistance * scale
});
