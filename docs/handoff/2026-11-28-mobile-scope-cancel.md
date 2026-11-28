# Mobile scope, cancel, fullscreen and HUD digits

> **Status:** Built (2026-11-28). Owner report from an iPhone (Brave on iOS, landscape).

## Done

- `ea642335`: the Score and RoundTimer digits drew as solid boxes on iOS. WebKit ignores `mask-mode: luminance`, and
  the glyph atlas is opaque over each cell. `ui-bundle.ts` `alphaMaskUrl` now rewrites the sheet once at load into
  white with alpha = luminance ([`hud.md#digit-glyphs`](../specs/ui/hud.md#digit-glyphs)).
- `01e00b99`: `game-bus` live delivery threw when a listener unsubscribed itself mid-tick.
- `d75480ce`: on touch-only devices, holding FIRE holds the first-person scope (the held `E`). CANCEL shows on the left
  while FIRE is held. The left side looks; the move stick sits behind the `touch.stick` lever, off by default. Each
  finger lift asks for fullscreen while the page is not full screen
  ([`touch.md#cancel`](../specs/ui/touch.md#cancel), [`touch.md#fullscreen`](../specs/ui/touch.md#fullscreen)).

## Uncertain, check on a device

- Nothing was run on a real phone. The digit fix, CANCEL and fullscreen are checked by unit and DOM tests only.
- CANCEL walks the bot back until `live.power` reads 0, with a 600 ms deadline. Two cases are unconfirmed: whether a
  short walk always leaves the root action (velocity threshold 0.1, `action.rs` `pick_with_ground`), and how far the
  bot moves.
- Without the stick, a touch player cannot walk; only the double-tap jump moves the bot.
- iPhone browsers have no page fullscreen: only the home-screen web app (manifest `display: fullscreen`) fills the
  screen. The `viewport` meta has no `viewport-fit=cover`, so the notch side stays black even there.

## Pre-existing failures seen

- `bun --config=bunfig.dom.toml test .dom.test.tsx`: 6 `PadMenuContainer` failures, also on the commit before this
  session.
