---
version: alpha
name: Botzin Classic
description: >-
  The look of the 2007 Botzin!!! interface, rebuilt in DOM and CSS: brushed-steel bars, blue displays set into the
  metal with a soft indigo glow, dotted LCD figures and tiny pixel labels, and team red against team white. Theme
  `original`, preset `classic`; tokens in three tiers under the `game` prefix.
colors:
  primary: '#2b8be1'
  secondary: '#838692'
  tertiary: '#b5ff02'
  bg-backdrop: '#2f3444'
  bg-scrim: 'rgb(0 0 0 / 0.3922)'
  metal-lit: '#8e919b'
  metal: '#838692'
  metal-shadow: '#6f727e'
  metal-low: '#686b76'
  metal-low-shadow: '#5e616b'
  divider: '#404040'
  rule: '#000000'
  trough: '#7f7f7f'
  display-face: '#2b8be1'
  display-face-bright: '#2d96f4'
  display-face-light: '#2d92ee'
  display-face-deep: '#2a7fcd'
  display-face-meter: '#246db2'
  display-face-tab: '#2a86da'
  display-face-active: '#a1da2b'
  display-face-lobby: '#008feb'
  display-face-input: '#00bdff'
  display-face-card: '#0079c8'
  frame-line: '#cccccc'
  slot: '#000000'
  button-face: '#dedae1'
  fg-default: '#000000'
  fg-inverse: '#ffffff'
  fg-label: '#292a2f'
  fg-accent: '#b5ff02'
  fg-accent-strong: '#c8ff00'
  fg-chat: '#fff513'
  fg-message: '#2cacb5'
  fg-interactive-hover: '#0000ff'
  fg-interactive-inactive: '#a6a6a6'
  team-1: '#ff0000'
  team-2: '#ffffff'
  charge-low: '#fffc00'
  charge-mid: '#ff7a00'
  charge-high: '#ff0000'
typography:
  hud-clock:
    fontFamily: Ozone
    fontSize: 34.4px
    fontWeight: 400
    lineHeight: 38px
  hud-clock-unit:
    fontFamily: Ozone
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1
  hud-score:
    fontFamily: Ozone
    fontSize: 22.35px
    fontWeight: 400
    lineHeight: 24px
  hud-value:
    fontFamily: Ozone
    fontSize: 13.65px
    fontWeight: 400
    lineHeight: 14px
  hud-wind:
    fontFamily: Pixel Ex New
    fontSize: 19px
    fontWeight: 400
    lineHeight: 1
  hud-wind-unit:
    fontFamily: Pixel Ex New
    fontSize: 10px
    fontWeight: 400
    lineHeight: 1
  hud-label:
    fontFamily: 04b03
    fontSize: 8px
    fontWeight: 400
    lineHeight: 1
  hud-label-strong:
    fontFamily: Ozone
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1
  hud-weapon-name:
    fontFamily: FFF Galaxy
    fontSize: 10.8px
    fontWeight: 700
    lineHeight: 12px
  body:
    fontFamily: Arial
    fontSize: 10.6px
    fontWeight: 400
    lineHeight: 14px
  chat:
    fontFamily: Arial
    fontSize: 12.9px
    fontWeight: 400
    lineHeight: 16px
  motd:
    fontFamily: Tahoma
    fontSize: 12.6px
    fontWeight: 400
    lineHeight: 14px
  heading:
    fontFamily: Tahoma
    fontSize: 14px
    fontWeight: 700
    lineHeight: 1
  menu-value:
    fontFamily: Ozone
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1
  menu-value-lg:
    fontFamily: Ozone
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1
  digital:
    fontFamily: DS-Digital
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1
  print:
    fontFamily: Impact
    fontSize: 80px
    fontWeight: 700
    lineHeight: 1
rounded:
  none: 0px
  panel: 4px
  notch: 7px
spacing:
  unit: 1px
  list-cell-inset: 4px
  list-row-gap: 2px
  input-text-y: 2px
  panel-inset: 1px
  bar-top: 40px
  bar-bottom: 72px
  slot-pitch: 34px
components:
  score-display:
    backgroundColor: '{colors.display-face}'
    textColor: '{colors.team-1}'
    typography: '{typography.hud-score}'
  team-balance-gauge:
    backgroundColor: '{colors.team-2}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-label}'
  motd-display:
    backgroundColor: '{colors.display-face-light}'
    textColor: '{colors.fg-default}'
    typography: '{typography.motd}'
  round-timer-display:
    backgroundColor: '{colors.display-face-bright}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-clock}'
  leaderboard:
    backgroundColor: '{colors.bg-scrim}'
    textColor: '{colors.fg-chat}'
    typography: '{typography.body}'
  chat-window:
    backgroundColor: '{colors.bg-scrim}'
    textColor: '{colors.fg-message}'
    typography: '{typography.chat}'
  chat-input:
    backgroundColor: '{colors.trough}'
    textColor: '{colors.fg-chat}'
    typography: '{typography.body}'
  aim-display:
    backgroundColor: '{colors.display-face-deep}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-value}'
  power-bar-display:
    backgroundColor: '{colors.display-face-meter}'
    textColor: '{colors.fg-inverse}'
    typography: '{typography.hud-label}'
  inventory-slot:
    backgroundColor: '{colors.slot}'
    textColor: '{colors.fg-inverse}'
    typography: '{typography.hud-label}'
  inventory-slot-mounted:
    backgroundColor: '{colors.display-face-active}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-label}'
  button:
    backgroundColor: '{colors.button-face}'
    textColor: '{colors.fg-default}'
    typography: '{typography.heading}'
  backdrop:
    backgroundColor: '{colors.bg-backdrop}'
    textColor: '{colors.fg-inverse}'
  score-bar:
    backgroundColor: '{colors.metal-lit}'
    textColor: '{colors.team-2}'
    typography: '{typography.hud-label}'
  team-balance-bar:
    backgroundColor: '{colors.metal}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-label}'
  round-timer-bar:
    backgroundColor: '{colors.metal-shadow}'
  aim-bar:
    backgroundColor: '{colors.metal-low}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-label}'
  chat-input-header:
    backgroundColor: '{colors.metal-low}'
    textColor: '{colors.fg-label}'
    typography: '{typography.hud-label-strong}'
  inventory-bar:
    backgroundColor: '{colors.metal-low-shadow}'
    textColor: '{colors.fg-accent}'
    typography: '{typography.hud-weapon-name}'
  inventory-slot-tab:
    backgroundColor: '{colors.display-face-tab}'
    textColor: '{colors.fg-default}'
    typography: '{typography.hud-label}'
  wind:
    textColor: '{colors.fg-accent-strong}'
    typography: '{typography.hud-wind}'
  divider:
    backgroundColor: '{colors.divider}'
  rule:
    backgroundColor: '{colors.rule}'
  leaderboard-frame:
    backgroundColor: '{colors.frame-line}'
  power-bar-fill-start:
    backgroundColor: '{colors.charge-low}'
  power-bar-fill-middle:
    backgroundColor: '{colors.charge-mid}'
  power-bar-fill-end:
    backgroundColor: '{colors.charge-high}'
  lobby-display:
    backgroundColor: '{colors.display-face-lobby}'
    textColor: '{colors.fg-default}'
    typography: '{typography.menu-value}'
  lobby-input:
    backgroundColor: '{colors.display-face-input}'
    textColor: '{colors.fg-default}'
    typography: '{typography.body}'
  button-hover:
    backgroundColor: '{colors.button-face}'
    textColor: '{colors.fg-interactive-hover}'
    typography: '{typography.heading}'
  button-inactive:
    backgroundColor: '{colors.button-face}'
    textColor: '{colors.fg-interactive-inactive}'
    typography: '{typography.heading}'
---

# Botzin Classic

The contract behind this file is `docs/specs/ui/design-system.md`; the measurements are in
`docs/research/ui-look.md`. The CSS custom properties in `@src/index.css` and `@src/theme.css` are the normative
tokens (the YAML above mirrors their resolved values, and a test keeps the two equal). Per-component boxes, parts and
reference crops: `@src/components.ts`.

## Overview

A 2007 Brazilian artillery game that wears its machinery. The match HUD is two strips of brushed steel, a 40-unit bar
on top and a 72-unit bar below, cut into sections by 1-unit dark dividers. Into the steel are set blue "displays":
flat azure faces with three thin edge rings, lit from the top left, and a soft indigo glow where the metal meets the
glass. Figures on those displays are dotted LCD type (Ozone); labels on the metal are 8-unit pixel type (04B_03),
engraved black with a light pixel under each stroke, or printed in the team's colour. Team red against team white is
the only strong colour pair; lime marks what is active (the mounted weapon, accents) and yellow is the chat's voice.

The feel is a toy cockpit: dense, mechanical, a little loud, never glossy. Everything sits on the original's
800x600 pixel grid; nothing floats, nothing animates unless the game itself is moving it.

## Colors

- **Steel (#838692, metal):** the bars. Each section is lit from its left edge and darkens toward its right
  (`metal-lit` #8e919b to `metal` #838692 in Score), with faint horizontal brushing. The bottom bar is darker
  (`metal-low` #686b76 to `metal-low-shadow` #5e616b).
- **Azure (#2b8be1, primary):** the display faces. Each display has its own face (#2d96f4 for the clock, #2d92ee for
  the message line, #2a7fcd for the aim values, #246db2 striped for the power meter) and the same rings: highlight
  #819cb5 on top, #487093 left, #154571 right, #0d2c48 at the bottom, each followed by two softer rings.
- **Indigo glow (#445cd2, #2a3cb4 on the bottom bar):** a 4-unit halo around every display.
- **Team red (#ff0000) and team white (#ffffff):** scores, team labels, the team balance gauge, leaderboard rows.
  They are semantic tokens with a user override (`--game-override-color-team-1`, `--game-override-color-team-2`).
- **Lime (#b5ff02, tertiary; #a1da2b mounted face):** the mounted weapon's name, the mounted tray slot, accents.
- **Yellow (#fff513):** chat text and the leaderboard header; teal #2cacb5 is the chat's base colour, with six coded
  colours.
- **Charge (#fffc00, #ff7a00, #ff0000):** the power meter's ramp.
- **Scrim (black at alpha 100 of 255):** the leaderboard and chat backgrounds; the world shows through.

## Typography

Real fonts from `@botzin/fonts`, named exactly as the original's GUI profiles name them, each with an open-licence
fallback. A profile's size is a Torque text cell (a GDI cell height), and each face drew its cache at its own scale:
a role's CSS size is the size that reproduces the cached font's advances (Arial 14 draws at 10.6, Arial 16 at 12.9,
Tahoma 14 at 12.6 (refitted with kerning on, T-422), FFF Galaxy 12 at 10.8, Ozone 14, 24 and 38 at 13.65, 22.35 and 34.4), and its line height is the
cell itself, with the baseline where the cache has it.

- **Ozone** (dotted LCD): the clock (38), scores (24), the clock's unit (18, measured), aim values (14), menu values
  (12, 18). Always on a display face, always black or navy.
- **04B_03** (8): every small label on the HUD (team names, "team balance", "angle", "direction", the power scale,
  slot numbers and ammo). Lower case as the original prints it.
- **Pixel Ex New**: the wind figure (19) and unit (10); the CHAT header (10, bold, measured).
- **FFF Galaxy Bold** (12): the mounted weapon's name, in lime, right-aligned.
- **Arial** (14 body, 16 chat), **Tahoma** (14 message line; bold 14 headings), **Impact Bold Italic** (80, the centre
  prints), **DS-Digital** (14, info screen).

## Layout

One unit is one pixel of the original's 800x600 frame. Inside a Classic scale layer (`@botzin/ui-behaviours/scale`)
the layer is exactly 800x600 units, so every box in `@src/components.ts` is used as is; the layer's zoom handles DPI,
browser zoom and the user's scale. Use the `game-grid` utility on a Classic root to make Tailwind's spacing step one
unit. Text lists step by font height plus 2 units and inset cells 4 units; text inputs sit 2 units down.

The top bar holds Score (0..160), TeamBalance (161..318), MOTDArea (319..685) and RoundTimer (686..799); the bottom
bar holds ChatInput (its 17-unit top strip), AimDirection (0..105), PowerBar (106..447) and Inventory (448..799).

## Elevation & Depth

Depth is drawn, not cast. Displays are recessed: three inset rings (light top, dark right and bottom) and an outer
glow, `--game-shadow-display`. The chat trough is recessed by a 3-unit inner shadow on its left and bottom only.
Menu buttons are raised: a 1-unit light top-left edge and a dark bottom-right edge over a silver ramp. There are no
soft drop shadows under panels and no blur behind them. Text casts a hard 1-unit black shadow only where the
original's profile says so (`--game-text-shadow-drop`).

## Shapes

Rectangles with square corners almost everywhere. Two exceptions: the clock's display has a notch at its top left for
the stopwatch, with a 7-unit rounded step (the one inline SVG, because its rings and glow must follow the notch), and
the leaderboard's frame cuts its bottom-right corner at 45 degrees over 8 units (`clip-path`). Menu panels round
their corners by 4 units. The degree mark beside the aim values is a 4-unit ring.

## Motion

The original does not tween its interface. Button states and panels swap on the frame they change
(`--game-duration-state`, 0 ms); timed things are linear (the power charge advances a fixed step every 32 ms tick;
the credits scroll linearly). A notice like the weapon name hides after 2 s. The owner's `--ease-pui-*` curves exist
for the Modern preset; Classic uses `--ease-game-linear` and `--ease-game-state`. Tweens interpolate between known
states and never extrapolate (INV-UI-001).

## Components

Each T-403 component is built from shared surfaces (metal bar, display, trough, gauge, meter, frame, slot, button,
divider) and its own synthetic tokens (`--game-<component>-*`), listed with their boxes, parts and reference crops in
`@src/components.ts`.

- **Score:** two azure displays with the team scores in Ozone 24, team names above in 04B_03 in team colours, a
  separator icon between.
- **TeamBalance:** a display holding a striped gauge: team-white stripes (5 on, 2 off) with team-red stripes filling
  from the left to team1 / total; each stripe shaded 0.89 to 1 across, the top four rows darker.
- **MOTDArea:** one long display with the broadcast line in Tahoma 14.
- **RoundTimer:** the notched display, the stopwatch icon, the seconds in Ozone 38 and the unit "s".
- **GameLeaderboard:** a scrim panel in a light frame line with a dark 8-unit foot and a chamfered corner.
- **ChatWindow** and **ChatInput:** a scrim panel for the lines; a steel header with "CHAT" and a grey trough.
- **AimDirection:** two displays for angle and direction with their icons and labels.
- **PowerBar:** a striped meter display with dotted tick rows, the scale 0..100 above, and the charge ramp masked to
  2-on 1-off stripes.
- **Inventory** and **InventorySlot:** ten slots at a 34-unit pitch, each a tab and a field: blue and black, or lime
  when mounted; the weapon picture comes from the `weapons` atlas.

## Do's and Don'ts

- Do build every surface, frame and label in DOM and CSS from these tokens; don't load any of the original's bitmaps
  for a surface, a frame or a label, and don't add nine-slice or image tokens.
- Do draw every label as live text from `packages/i18n`; don't bake text into an image, ever, and don't ship an icon
  that carries text.
- Do take icons and pictures (weapons, stopwatch, aim icons, lag) only from the context atlases (`general`,
  `weapons`), placed with `atlasIconStyle` and sized in units.
- Do read team colours only through `--game-color-team-1` and `--game-color-team-2` (or a component token built on
  them); don't write red or white into a component.
- Do size everything in frame units; don't use raw viewport units or media queries inside a scale layer.
- Do keep figures on displays in Ozone and labels on metal in 04B_03; don't substitute a system font in Classic.
- Don't add drop shadows, gradients or rounded corners the original does not have; don't animate what the original
  swaps.
- Don't read a primitive from a component: components read synthetic tokens, synthetic tokens read semantic ones.
