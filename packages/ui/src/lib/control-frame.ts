// spec: docs/specs/ui/design-system.md#shared-surfaces
// The menus' check boxes and arrow buttons share one bevel, measured from the original bitmaps and drawn as SVG
// rectangles in the bitmap's own pixel grid (no bitmap is loaded):
// - `botzinCheck.png` and `botzinCheckLogin.png` (customProfiles.cs:190, :197): 20x20 frames under a one-pixel red
//   separator; `botzinCheckLobby.png` (:200): 15x15 frames. Frame 0 is unchecked, 1 checked; 2 and 3 repeat them
//   pixel for pixel (ImageMagick `compare -metric AE` gives 0).
// - `menu/options/dec_n.png` and `inc_n.png` (optionsMenuGui.gui:153, avatarMenuGui.gui:259, gameLobbyGui.gui:152):
//   20x20, the same bevel around a triangle; `_h` and `_d` are identical to each other.
// Each frame: a one-pixel outer edge whose four corners carry dark L brackets four pixels long, a one-pixel inner
// ring (the lobby box's lower and right ring is darker), then the face.

/** One filled rectangle of a frame, in the bitmap's pixels. */
export type FrameRect = {
  /** Which colour fills it, resolved by the component from its tone. */
  readonly fill: 'corner' | 'edge' | 'face' | 'ring' | 'ring-low';
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
};

/** Pixels of each dark corner bracket along the outer edge (botzinCheck.png row 0: x 0..3 and 16..19). */
const BRACKET = 4;

/**
 * The rectangles of a square control frame, painted in order (later over earlier).
 * @param size the frame's edge in the bitmap's pixels (20 or 15)
 * @returns the rectangles
 */
export const controlFrame = (size: number): readonly FrameRect[] => {
  const span = size - 2 * BRACKET;
  return [
    { fill: 'corner', height: size, width: size, x: 0, y: 0 },
    { fill: 'edge', height: 1, width: span, x: BRACKET, y: 0 },
    { fill: 'edge', height: 1, width: span, x: BRACKET, y: size - 1 },
    { fill: 'edge', height: span, width: 1, x: 0, y: BRACKET },
    { fill: 'edge', height: span, width: 1, x: size - 1, y: BRACKET },
    { fill: 'ring-low', height: size - 2, width: size - 2, x: 1, y: 1 },
    { fill: 'ring', height: size - 3, width: size - 3, x: 1, y: 1 },
    { fill: 'face', height: size - 4, width: size - 4, x: 2, y: 2 }
  ];
};
