export { FitLabel, type FitLabelProps } from './FitLabel.tsx';
// spec: docs/specs/ui/components.md#glyph-text
export {
  glyphLayout,
  glyphOf,
  justifiedOrigin,
  parseGlyphAtlas,
  parseGlyphFont,
  parseGuiFontMetrics,
  placeGlyphs,
  type GlyphFont,
  type GlyphJustify,
  type GlyphMetrics,
  type GlyphSheet,
  type GuiFontMetrics,
  type PlacedGlyph
} from './glyph-font.ts';
export { glyphTextParts } from './glyph-text.recipe.ts';
export { GlyphText, type GlyphTextProps } from './GlyphText.tsx';
export { textRecipe } from './text.recipe.ts';
// spec: docs/specs/ui/design-system.md#labels
export { Text, type TextProps, type TextTone } from './Text.tsx';
