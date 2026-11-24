// spec: docs/specs/ui/design-system.md#shared-surfaces
// Checkbox: the menus' check box, `GuiCheckBoxCtrl` with a `botzinCheck*` bitmap array (customProfiles.cs:186-201).
// The box is drawn in SVG from `controlFrame` with the tone's colours, which the recipe sets as local `--gui-check-*`
// properties; the label sits two pixels right of the box, the box centred on the row (stock
// GuiCheckBoxCtrl::onRender: `xOffset = bitmap width + 2`, `y = (extent.y - bitmap height) / 2`).
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The tones of the original's three check box profiles. */
export type CheckboxTone = 'lobby' | 'login' | 'options';

/** The label row: box, then text. */
export const checkboxRecipe = cva({
  base: 'inline-flex cursor-default select-none items-center gap-[calc(2*var(--game-border-width-hairline))] text-game-fg-default typo-heading has-data-disabled:text-game-fg-interactive-inactive [--gui-check-corner:var(--game-color-control-corner)] [--gui-check-edge:var(--game-color-control-edge)] [--gui-check-face:var(--game-color-control-face)] [--gui-check-mark:var(--game-color-control-mark)] [--gui-check-ring-low:var(--game-color-control-ring)] [--gui-check-ring:var(--game-color-control-ring)]',
  defaultVariants: { preset: 'classic', theme: 'original', tone: 'options' },
  variants: {
    ...baseVariants,
    tone: {
      // customProfiles.cs:199 GuiGLCheckBoxLobbyProfile: botzinCheckLobby.png, 15x15, a darker lower and right ring.
      lobby:
        '[--gui-check-corner:var(--game-color-control-corner-lobby)] [--gui-check-edge:var(--game-color-control-edge-lobby)] [--gui-check-face:var(--game-color-control-face-lobby)] [--gui-check-ring-low:var(--game-color-control-ring-lobby-low)]',
      // customProfiles.cs:193 GuiGLCheckBoxWhiteProfile: botzinCheckLogin.png, light label text ("240 240 240").
      login:
        'text-game-fg-inverse [--gui-check-corner:var(--game-color-control-corner-login)] [--gui-check-edge:var(--game-color-control-face-login)] [--gui-check-face:var(--game-color-control-face-login)] [--gui-check-ring-low:var(--game-color-control-ring-login)] [--gui-check-ring:var(--game-color-control-ring-login)]',
      // customProfiles.cs:186 GuiGLCheckBoxProfile: botzinCheck.png, 20x20.
      options: ''
    }
  }
});

/** The control: a bare box, the focus ring on it. */
export const checkboxControlRecipe = cva({
  base: 'relative inline-block shrink-0 cursor-default border-0 bg-transparent p-0 outline-none focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-display-rim',
  defaultVariants: { tone: 'options' },
  variants: {
    tone: {
      lobby: 'size-(--game-size-control-sm)',
      login: 'size-(--game-size-control)',
      options: 'size-(--game-size-control)'
    }
  }
});
