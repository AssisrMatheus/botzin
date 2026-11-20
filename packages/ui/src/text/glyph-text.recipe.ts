// spec: docs/specs/ui/components.md#glyph-text
// GlyphText's parts (T-422): the real string, visually hidden but read by assistive technology, and each glyph, a box
// the sheet masks and the element's colour paints, scaled without smoothing as the original's nearest-filtered sheets
// are (`gFont.cc:431`).

/** The classes of each part. */
export const glyphTextParts = {
  glyph:
    'pointer-events-none absolute bg-current [image-rendering:pixelated] [mask-mode:luminance] [mask-repeat:no-repeat]',
  plain: 'sr-only'
} as const;
