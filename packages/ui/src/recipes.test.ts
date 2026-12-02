import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { arrowButtonRecipe } from './arrow-button/arrow-button.recipe.ts';
import { barRecipe } from './bar/bar.recipe.ts';
import { buttonRecipe } from './button/button.recipe.ts';
import {
  checkboxControlRecipe,
  checkboxRecipe
} from './checkbox/checkbox.recipe.ts';
import { displayRecipe } from './display/display.recipe.ts';
import { dividerRecipe } from './divider/divider.recipe.ts';
import { stepValue } from './example/scale-control.logic.ts';
import { frameRecipe } from './frame/frame.recipe.ts';
import {
  gaugeFillPaintRecipe,
  gaugeFillRecipe,
  gaugeFraction,
  gaugeRecipe,
  gaugeTrackRecipe
} from './gauge/gauge.recipe.ts';
import { aimDirectionRecipe } from './hud/aim-direction/aim-direction.recipe.ts';
import { chatInputRecipe } from './hud/chat-input/chat-input.recipe.ts';
import { chatWindowRecipe } from './hud/chat-window/chat-window.recipe.ts';
import { gameLeaderboardRecipe } from './hud/game-leaderboard/game-leaderboard.recipe.ts';
import { inventorySlotRecipe } from './hud/inventory-slot/inventory-slot.recipe.ts';
import { inventoryRecipe } from './hud/inventory/inventory.recipe.ts';
import { motdAreaRecipe } from './hud/motd-area/motd-area.recipe.ts';
import { powerBarRecipe } from './hud/power-bar/power-bar.recipe.ts';
import { roundTimerRecipe } from './hud/round-timer/round-timer.recipe.ts';
import { scoreRecipe } from './hud/score/score.recipe.ts';
import { teamBalanceRecipe } from './hud/team-balance/team-balance.recipe.ts';
import { iconRecipe } from './icon/icon.recipe.ts';
import { SEMANTIC_CSS, SYNTHETIC_CSS } from './lib/theme-source.ts';
import { TYPOGRAPHY_ROLES } from './lib/typography.ts';
import { GAME_PRESETS } from './lib/variants.ts';
import { lobbyCustomizationDialogRecipe } from './lobby/customization-dialog/customization-dialog.recipe.ts';
import { lobbyInviteBannerRecipe } from './lobby/invite-banner/invite-banner.recipe.ts';
import { lobbyInviteDialogRecipe } from './lobby/invite-dialog/invite-dialog.recipe.ts';
import { lobbyModeDialogRecipe } from './lobby/mode-dialog/mode-dialog.recipe.ts';
import { lobbyMotdCardRecipe } from './lobby/motd-card/motd-card.recipe.ts';
import { lobbyOverlayRecipe } from './lobby/overlay/overlay.recipe.ts';
import { lobbyPlayDockRecipe } from './lobby/play-dock/play-dock.recipe.ts';
import { lobbyProfileBannerRecipe } from './lobby/profile-banner/profile-banner.recipe.ts';
import { lobbySettingsDrawerRecipe } from './lobby/settings-drawer/settings-drawer.recipe.ts';
import { lockToggleRecipe } from './lock-toggle/lock-toggle.recipe.ts';
import { chatMarkupPart } from './menu/chat-markup.recipe.ts';
import { menuPart } from './menu/menu.recipe.ts';
import { padFocusRingRecipe, padKeyboardRecipe } from './pad/pad.recipe.ts';
import { panelRecipe } from './panel/panel.recipe.ts';
import { rootRecipe } from './root/root.recipe.ts';
import {
  selectArrowRecipe,
  selectContentRecipe,
  selectItemIndicatorRecipe,
  selectItemRecipe,
  selectLabelRecipe,
  selectTriggerRecipe,
  selectValueRecipe
} from './select/select.recipe.ts';
import { sliderRecipe } from './slider/slider.recipe.ts';
import { slotRecipe } from './slot/slot.recipe.ts';
import { textFieldRecipe } from './text-field/text-field.recipe.ts';
import { textRecipe } from './text/text.recipe.ts';
import {
  rotateHintRecipe,
  touchButtonRecipe,
  touchStickRecipe
} from './touch/touch.recipe.ts';
import { troughRecipe } from './trough/trough.recipe.ts';

/** Every block recipe, by name. */
const RECIPES = {
  aimDirection: aimDirectionRecipe,
  arrowButton: arrowButtonRecipe,
  bar: barRecipe,
  button: buttonRecipe,
  chatInput: chatInputRecipe,
  chatMarkup: chatMarkupPart,
  chatWindow: chatWindowRecipe,
  checkbox: checkboxRecipe,
  checkboxControl: checkboxControlRecipe,
  display: displayRecipe,
  divider: dividerRecipe,
  frame: frameRecipe,
  gameLeaderboard: gameLeaderboardRecipe,
  gauge: gaugeRecipe,
  gaugeFill: gaugeFillRecipe,
  gaugeFillPaint: gaugeFillPaintRecipe,
  gaugeTrack: gaugeTrackRecipe,
  icon: iconRecipe,
  inventory: inventoryRecipe,
  inventorySlot: inventorySlotRecipe,
  lobbyCustomizationDialog: lobbyCustomizationDialogRecipe,
  lobbyInviteBanner: lobbyInviteBannerRecipe,
  lobbyInviteDialog: lobbyInviteDialogRecipe,
  lobbyModeDialog: lobbyModeDialogRecipe,
  lobbyMotdCard: lobbyMotdCardRecipe,
  lobbyOverlay: lobbyOverlayRecipe,
  lobbyPlayDock: lobbyPlayDockRecipe,
  lobbyProfileBanner: lobbyProfileBannerRecipe,
  lobbySettingsDrawer: lobbySettingsDrawerRecipe,
  lockToggle: lockToggleRecipe,
  menu: menuPart,
  motdArea: motdAreaRecipe,
  padFocusRing: padFocusRingRecipe,
  padKeyboard: padKeyboardRecipe,
  panel: panelRecipe,
  powerBar: powerBarRecipe,
  root: rootRecipe,
  rotateHint: rotateHintRecipe,
  roundTimer: roundTimerRecipe,
  score: scoreRecipe,
  selectArrow: selectArrowRecipe,
  selectContent: selectContentRecipe,
  selectItem: selectItemRecipe,
  selectItemIndicator: selectItemIndicatorRecipe,
  selectLabel: selectLabelRecipe,
  selectTrigger: selectTriggerRecipe,
  selectValue: selectValueRecipe,
  slider: sliderRecipe,
  slot: slotRecipe,
  teamBalance: teamBalanceRecipe,
  text: textRecipe,
  textField: textFieldRecipe,
  touchButton: touchButtonRecipe,
  touchStick: touchStickRecipe,
  trough: troughRecipe
} as const;

/**
 * The classes of a recipe output, as a set.
 * @param classes the class string
 * @returns the classes
 */
const classSet = (classes: string): ReadonlySet<string> =>
  new Set(classes.split(' '));

/**
 * The tokens a text names (`--game-...`), sorted and deduplicated.
 * @param classes the text
 * @returns the token names
 */
const tokensOf = (classes: string): readonly string[] =>
  [
    ...new Set(
      [...classes.matchAll(/--game-[a-z0-9-]+/gu)].map((match) => match[0])
    )
  ].sort();

// spec: docs/specs/ui/components.md#variants-preset-and-theme
describe('recipes', () => {
  test('every recipe takes every preset and the original theme; modern renders as classic for now', () => {
    for (const recipe of Object.values(RECIPES)) {
      const base = recipe();
      for (const preset of GAME_PRESETS) {
        expect(recipe({ preset, theme: 'original' })).toBe(base);
      }
    }
  });

  // spec: docs/specs/ui/components.md#tokens
  test('recipes read declared semantic or synthetic tokens only, never a primitive', () => {
    const declared = new Set(
      [SEMANTIC_CSS, SYNTHETIC_CSS].flatMap((css) =>
        [...css.matchAll(/^\s*(--game-[a-z0-9-]+):/gmu)].map(
          (match) => match[1] ?? ''
        )
      )
    );
    const files = [...new Bun.Glob('**/*.recipe.ts').scanSync(import.meta.dir)];
    expect(files.length).toBe(46);
    for (const file of files) {
      const source = readFileSync(join(import.meta.dir, file), 'utf8');
      for (const token of tokensOf(source)) {
        expect(
          token.startsWith('--game-primitive-'),
          `${file} reads ${token}`
        ).toBe(false);
        expect(declared.has(token), `${file} reads ${token}`).toBe(true);
      }
    }
  });

  test('a caller class wins over the recipe for the same property', () => {
    expect(
      classSet(panelRecipe({ class: 'bg-game-bg-scrim' })).has('bg-game-metal')
    ).toBe(false);
    expect(classSet(buttonRecipe({ class: 'px-2' })).has('px-4')).toBe(false);
  });
});

// spec: docs/specs/ui/design-system.md#shared-surfaces
describe('shared surfaces', () => {
  test('button: raised silver face, hover blue, inactive grey (disabled and pending), two heights', () => {
    const classes = classSet(buttonRecipe());
    for (const name of [
      'bg-(image:--game-gradient-button-face)',
      'shadow-game-bevel-raised',
      'hover:text-game-fg-interactive-hover',
      'data-disabled:text-game-fg-interactive-inactive',
      'data-pending:text-game-fg-interactive-inactive',
      'h-(--game-size-button-height)'
    ]) {
      expect(classes.has(name), name).toBe(true);
    }
    expect(
      classSet(buttonRecipe({ size: 'sm' })).has(
        'h-(--game-size-button-height-sm)'
      )
    ).toBe(true);
  });

  test('slot: black idle field, lime face and rings when mounted', () => {
    const classes = classSet(slotRecipe());
    expect(classes.has('bg-game-slot')).toBe(true);
    expect(classes.has('data-mounted:bg-game-display-face-active')).toBe(true);
    expect(classes.has('data-mounted:shadow-game-display-active')).toBe(true);
  });

  test('display: one face per variant; active swaps the rings', () => {
    expect(displayRecipe()).toContain(
      '[--gui-display-face:var(--game-color-display-face)]'
    );
    expect(displayRecipe({ face: 'bright' })).toContain(
      '--game-color-display-face-bright'
    );
    expect(displayRecipe({ face: 'active' })).toContain(
      '[--gui-display-shadow:var(--game-shadow-display-active)]'
    );
  });

  test('divider: grey in the top bar, black in the bottom bar, both orientations', () => {
    expect(dividerRecipe()).toContain('bg-game-divider');
    expect(dividerRecipe({ tone: 'rule' })).toContain('bg-game-rule');
    expect(dividerRecipe()).toContain(
      'data-[orientation=vertical]:self-stretch'
    );
  });

  test('bar: lit to shaded on top, darker below; panel tones; frame parts switch off', () => {
    expect(barRecipe()).toContain('--game-color-metal-lit');
    expect(barRecipe({ level: 'bottom' })).toContain(
      '--game-color-metal-low-shadow'
    );
    expect(panelRecipe({ tone: 'scrim' })).toContain('bg-game-bg-scrim');
    expect(frameRecipe()).toContain(
      '[clip-path:var(--game-clip-chamfer-bottom-right)]'
    );
    expect(frameRecipe({ chamfer: false, foot: false })).not.toContain(
      'clip-path'
    );
    expect(frameRecipe({ foot: false })).not.toContain('after:');
    expect(troughRecipe()).toContain('shadow-game-trough');
  });

  test('gauge: stripes and meter patterns; the window and the paint slide by the same fraction', () => {
    expect(gaugeTrackRecipe()).toContain(
      '[mask-image:var(--game-mask-gauge-stripes)]'
    );
    expect(gaugeTrackRecipe({ pattern: 'meter' })).toContain(
      '--game-pattern-meter-face'
    );
    expect(gaugeFillPaintRecipe({ pattern: 'meter' })).toContain(
      '[mask-image:var(--game-mask-meter-stripes)]'
    );
    expect(gaugeFillRecipe()).toContain(
      'translate-x-[calc((var(--gui-gauge-fraction)_-_1)_*_100%)]'
    );
    expect(gaugeFillPaintRecipe({ pattern: 'cargo' })).toContain(
      'translate-x-[calc((1_-_var(--gui-gauge-fraction))_*_100%)]'
    );
  });

  test('gauge fraction: clamped, empty for an empty range', () => {
    expect(gaugeFraction(50, 0, 100)).toBe(0.5);
    expect(gaugeFraction(-5, 0, 100)).toBe(0);
    expect(gaugeFraction(150, 0, 100)).toBe(1);
    expect(gaugeFraction(1, 1, 1)).toBe(0);
    expect(gaugeFraction(Number.NaN, 0, 1)).toBe(0);
  });
});

// spec: docs/specs/ui/design-system.md#labels
describe('text', () => {
  test('every typography role maps to its bundle', () => {
    for (const role of TYPOGRAPHY_ROLES) {
      expect(classSet(textRecipe({ role })).has(`typo-${role}`)).toBe(true);
    }
  });

  test('effects, tones and ink trimming', () => {
    expect(textRecipe({ effect: 'emboss' })).toContain(
      'var(--game-text-shadow-emboss)'
    );
    expect(textRecipe({ tone: 'team-1' })).toContain('text-game-team-1');
    expect(textRecipe({ trim: true })).toContain(
      '[text-box:trim-both_cap_alphabetic]'
    );
    expect(textRecipe()).not.toContain('text-box');
  });
});

// spec: docs/specs/ui/components.md#the-example
describe('example', () => {
  test('a step stays inside the range and on the grid', () => {
    expect(stepValue(1, 0.25, 0.5, 2)).toBe(1.25);
    expect(stepValue(2, 0.25, 0.5, 2)).toBe(2);
    expect(stepValue(0.5, -0.25, 0.5, 2)).toBe(0.5);
    let value = 0.5;
    for (let press = 0; press < 3; press += 1)
      value = stepValue(value, 0.1, 0, 2);
    expect(value).toBe(0.8);
  });
});
