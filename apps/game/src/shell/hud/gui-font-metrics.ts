// The original's GUI bitmap font (T-115): a Torque `GOldFont` `.gft` (`base/client/ui/cache/Arial_14.gft`), converted
// by `tooling/gft-convert` into sheets and a metrics JSON (`work/converted/client/ui/cache`, local only,
// spec: docs/specs/release/versions.md#static-release-staging; layout in `docs/research/gft-fonts.md`). The pure half (layout and placement as stock
// `dglDrawText` does it) lives in `@botzin/ui/text` since T-422, where `GlyphText` draws HUD digits from it; this module
// keeps the names the shell's legacy HUD and the match scene's atlas (`scenes/match/hud/gui-font.ts`) import.
export {
  glyphLayout,
  glyphOf,
  parseGuiFontMetrics,
  type GlyphMetrics,
  type GuiFontMetrics
} from '@botzin/ui/text';
