// spec: docs/specs/ui/design-system.md#components
// The per-component map the components phase builds from, and the reference manifest the visual snapshots compare
// against. Every rectangle is in units of the original's 800x600 frame (one unit is one authored pixel; ADR 0035),
// measured on the original's bitmaps and the native 800x600 capture `work/t-175/a800-turn.png`. The bitmaps are
// measuring evidence: the port draws every part below in DOM and CSS (owner, T-403), and only icons come from an
// atlas (atlases.ts). Recipes name synthetic tokens only (tokens/synthetic.css).

import type { Rect } from './atlases.ts';

/** One component or shared surface. */
export type ComponentSpec = {
  /** The component's box in the frame. */
  readonly box: Rect;
  readonly icons: readonly Icon[];
  readonly labels: readonly Label[];
  /** The places a language other than English measures differently on its own bars (ADR 0044). */
  readonly locales?: Readonly<
    Partial<Record<Exclude<HudLocale, 'en'>, LocaleGeometry>>
  >;
  /** The crop it was measured from. */
  readonly measuredFrom: SourceCrop;
  readonly parts: readonly Part[];
  readonly references: readonly Reference[];
  readonly values: readonly Value[];
};

/**
 * The HUD languages whose bars the original draws differently (ADR 0044): English is the default edition (v1.17,
 * `lang/en-us/`), Portuguese the PT-BR build's own (v1.16, `originals/game-pt-br/lang/pt-br/`).
 */
export type HudLocale = 'en' | 'pt-BR';

/** An icon from an atlas, placed on a real element. */
export type Icon = {
  readonly atlas: 'general' | 'weapons';
  /** The manifest name, or a pattern such as `{item}-idle`. */
  readonly name: string;
  readonly rect: Rect;
};

/** A label the original baked into a bitmap; the port draws it as live, localized text. */
export type Label = {
  readonly color: string;
  readonly name: string;
  /** The ink box of the baked text. */
  readonly rect: Rect;
  /** Typography role (`--game-typo-<role>-*`, utility `typo-<role>`). */
  readonly role: string;
  readonly shadow: string;
  /** Where the label was measured. */
  readonly source: SourceCrop;
  /** The English wording in the bitmap. */
  readonly text: string;
};

/**
 * Where a language's bitmap places a part, label or icon differently from English (ADR 0044): the rectangles measured
 * on that language's own bars, by name; anything not listed sits where English has it.
 */
export type LocaleGeometry = {
  readonly icons?: Readonly<Record<string, Rect>>;
  readonly labels?: Readonly<
    Record<string, { readonly rect: Rect; readonly text: string }>
  >;
  readonly parts?: Readonly<Record<string, Rect>>;
};

/** A surface drawn in DOM: its box and the CSS each property takes from a synthetic token. */
export type Part = {
  readonly name: string;
  /** Why the part needs more than one element or an inline SVG, when it does. */
  readonly note?: string;
  readonly recipe: Readonly<Record<string, string>>;
  readonly rect: Rect;
};

/** One reference image for a visual snapshot. */
export type Reference = {
  readonly id: string;
  /** The English reference whose live text (pixels that differ from the English bar) the composite takes. */
  readonly liveFrom?: string;
  /**
   * The language the reference shows (ADR 0044): absent for English. A Portuguese reference is the PT-BR build's bar
   * with the live text of the English frame named by `liveFrom` laid over it (the live controls are the same in both
   * builds: PT-BR `playGui.gui`, docs/research/hud-bars-both-languages.md).
   */
  readonly locale?: Exclude<HudLocale, 'en'>;
  /** Regions to leave out of the comparison (frame units): dynamic content or the world showing through. */
  readonly masks: readonly { readonly reason: string; readonly rect: Rect }[];
  readonly source: SourceCrop;
  /** The state the reference shows; the port is posed to it before the comparison. */
  readonly state: string;
};

/** A crop of an original image or of a saved frame of the original. */
export type SourceCrop = {
  /** Path from the repository root. */
  readonly path: string;
  /** The crop in that image's pixels. */
  readonly rect: Rect;
  /** Image pixels per frame unit: 1 for a bitmap or a native 800x600 frame. */
  readonly scale: number;
};

/** Dynamic text a control draws (a value, not a label). */
export type Value = {
  readonly color: string;
  /** The script line that places it. */
  readonly control: string;
  /**
   * The original's cached bitmap font the control draws its digits with (`<fontType>_<fontSize>`, from its profile in
   * `customProfiles.cs`; `base/client/ui/cache/<stem>.gft`). Development draws those digits from it (`GlyphText`, T-422).
   */
  readonly glyphs?: string;
  readonly justify: 'center' | 'left' | 'right';
  readonly name: string;
  /** The control's text box. */
  readonly rect: Rect;
  readonly role: string;
};

const TOP = 'originals/game/lang/en-us/base/client/ui/menu/hud/top.png';
const BOTTOM = 'originals/game/lang/en-us/base/client/ui/menu/hud/bottom.png';
const FRAME = 'work/t-175/a800-turn.png';
/** The native 800x600 frames of the states `a800-turn.png` lacks (T-417, `work/t-417/frames/provenance.md`). */
const T417 = 'work/t-417/frames/';
const BOTTOM_Y = 529;
/** The PT-BR build's bars (800x40 at 0,0; 800x70 at 0,529, PT-BR `playGui.gui:170-171`). */
const TOP_PT_BR =
  'originals/game-pt-br/lang/pt-br/base/client/ui/menu/hud/top.png';
const BOTTOM_PT_BR =
  'originals/game-pt-br/lang/pt-br/base/client/ui/menu/hud/bottom.png';

/** A crop of `top.png` (the bitmap sits at 0,0, so frame units equal its pixels). */
const top = (rect: Rect): SourceCrop => ({ path: TOP, rect, scale: 1 });
/** A crop of `bottom.png` given in frame units (the bitmap sits at 0,529). */
const bottom = ([x, y, w, h]: Rect): SourceCrop => ({
  path: BOTTOM,
  rect: [x, y - BOTTOM_Y, w, h],
  scale: 1
});
/** A crop of the PT-BR build's top bar. */
const topPtBr = (rect: Rect): SourceCrop => ({
  path: TOP_PT_BR,
  rect,
  scale: 1
});
/** A crop of the PT-BR build's bottom bar given in frame units (the bitmap sits at 0,529 and is 70 rows tall). */
const bottomPtBr = ([x, y, w, h]: Rect): SourceCrop => ({
  path: BOTTOM_PT_BR,
  rect: [x, y - BOTTOM_Y, w, Math.min(h, 599 - y)],
  scale: 1
});
/**
 * A Portuguese reference: the PT-BR bar with the live text of an English reference laid over it (ADR 0044).
 * @param id the reference's id
 * @param source the PT-BR bar crop
 * @param liveFrom the English reference whose live text is laid over
 * @param state the state shown
 * @param masks regions left out, as the English reference leaves them out
 * @returns the reference
 */
const ptBr = (
  id: string,
  source: SourceCrop,
  liveFrom: string | undefined,
  state: string,
  masks: Reference['masks'] = []
): Reference => ({
  id,
  locale: 'pt-BR',
  masks,
  source,
  state,
  ...(liveFrom === undefined ? {} : { liveFrom })
});
/** A crop of the native 800x600 capture of the original. */
const frame = (rect: Rect): SourceCrop => ({ path: FRAME, rect, scale: 1 });
/** A crop of one of T-417's native 800x600 frames. */
const t417 = (file: string, rect: Rect): SourceCrop => ({
  path: T417 + file,
  rect,
  scale: 1
});
/** The world behind a scrim or above a bar: left out of a comparison, as the frames' maps differ. */
const WORLD = 'the world shows through or around it (the frames differ in map)';

/** The recipe of a component's metal bar: its `-bg` token. */
const surface = (
  component: string,
  extra: Readonly<Record<string, string>> = {}
): Readonly<Record<string, string>> => ({
  background: `var(--game-${component}-bg)`,
  'box-shadow': `var(--game-${component}-bevel)`,
  ...extra
});
/** The recipe of a display box: its face and its rings and glow. */
const display = (component: string): Readonly<Record<string, string>> => ({
  background: `var(--game-${component}-display-bg)`,
  'box-shadow': `var(--game-${component}-display-shadow)`
});
/** A baked label, measured on the HUD bitmap it sits in. */
const label = (
  name: string,
  text: string,
  rect: Rect,
  color: string,
  shadow = '--game-text-shadow-none',
  role = 'hud-label'
): Label => ({
  color,
  name,
  rect,
  role,
  shadow,
  source: rect[1] >= BOTTOM_Y ? bottom(rect) : top(rect),
  text
});

/** The power scale's figures: ink boxes measured on `bottom.png` row 24 to 28 (frame y 553). */
const SCALE: readonly (readonly [string, number, number])[] = [
  ['0', 116, 4],
  ['10', 144, 7],
  ['20', 175, 9],
  ['30', 207, 9],
  ['40', 239, 9],
  ['50', 271, 9],
  ['60', 303, 9],
  ['70', 335, 9],
  ['80', 367, 9],
  ['90', 399, 9],
  ['100', 424, 12]
];

/** The T-403 HUD components, left to right and top to bottom. */
export const GAME_COMPONENTS = {
  AimDirection: {
    box: [0, 547, 106, 53],
    icons: [
      { atlas: 'general', name: 'angle', rect: [5, 559, 7, 7] },
      { atlas: 'general', name: 'direction', rect: [5, 581, 7, 7] }
    ],
    labels: [
      label(
        'angle',
        'angle',
        [20, 560, 21, 7],
        '--game-aim-label-fg',
        '--game-aim-label-shadow'
      ),
      label(
        'direction',
        'direction',
        [15, 582, 34, 5],
        '--game-aim-label-fg',
        '--game-aim-label-shadow'
      )
    ],
    locales: {
      'pt-BR': {
        icons: { angle: [9, 559, 7, 7], direction: [9, 581, 7, 7] },
        labels: {
          angle: { rect: [20, 560, 26, 7], text: 'angulo' },
          direction: { rect: [20, 582, 29, 5], text: 'direcao' }
        },
        parts: { bar: [0, 547, 105, 52], divider: [105, 547, 1, 52] }
      }
    },
    measuredFrom: bottom([0, 547, 106, 53]),
    parts: [
      { name: 'bar', recipe: surface('aim'), rect: [0, 547, 105, 53] },
      {
        name: 'display-angle',
        recipe: display('aim'),
        rect: [53, 553, 45, 18]
      },
      {
        name: 'display-direction',
        recipe: display('aim'),
        rect: [53, 575, 45, 18]
      },
      {
        name: 'degree-angle',
        note: 'A 4x4 ring, 1-unit stroke: a CSS circle, not text.',
        recipe: {
          'border-color': 'var(--game-aim-degree)',
          'border-radius': 'var(--game-aim-degree-radius)'
        },
        rect: [91, 556, 4, 4]
      },
      {
        name: 'degree-direction',
        recipe: {
          'border-color': 'var(--game-aim-degree)',
          'border-radius': 'var(--game-aim-degree-radius)'
        },
        rect: [91, 578, 4, 4]
      },
      {
        name: 'divider',
        recipe: { background: 'var(--game-aim-rule)' },
        rect: [105, 547, 1, 53]
      }
    ],
    references: [
      {
        id: 'aim-bitmap',
        masks: [],
        source: bottom([0, 547, 106, 53]),
        state: 'no values (the bitmap alone)'
      },
      {
        id: 'aim-frame',
        masks: [],
        source: frame([0, 547, 106, 53]),
        state: 'angle 0.0, direction 180.0'
      },
      {
        id: 'aim-dressed',
        masks: [],
        source: t417('hud-dressed.png', [0, 547, 106, 53]),
        state: 'angle 0.0, direction 180.0 (hud-dressed)'
      },
      ptBr(
        'aim-bitmap-pt-br',
        bottomPtBr([0, 547, 106, 53]),
        undefined,
        'no values (the PT-BR bitmap alone)'
      ),
      ptBr(
        'aim-frame-pt-br',
        bottomPtBr([0, 547, 106, 53]),
        'aim-frame',
        'angle 0.0, direction 180.0, on the PT-BR bar'
      )
    ],
    values: [
      {
        color: '--game-aim-fg',
        control: 'playGui.gui:202-208 GuiAngleHud axis 0',
        justify: 'right',
        name: 'angle',
        rect: [54, 556, 36, 14],
        role: 'hud-value'
      },
      {
        color: '--game-aim-fg',
        control: 'playGui.gui:214-220 GuiAngleHud axis 2',
        justify: 'right',
        name: 'direction',
        rect: [54, 578, 36, 14],
        role: 'hud-value'
      }
    ]
  },
  ChatInput: {
    box: [0, 529, 800, 18],
    icons: [],
    labels: [
      label(
        'title',
        'CHAT',
        [68, 533, 27, 8],
        '--game-chat-input-label-fg',
        '--game-text-shadow-none',
        'hud-label-strong'
      )
    ],
    measuredFrom: bottom([0, 529, 800, 18]),
    parts: [
      {
        name: 'header',
        recipe: {
          background: 'var(--game-chat-input-label-bg)',
          'box-shadow': 'var(--game-chat-input-header-bevel)'
        },
        rect: [0, 529, 105, 17]
      },
      {
        name: 'divider',
        recipe: { background: 'var(--game-chat-input-rule)' },
        rect: [105, 529, 1, 17]
      },
      {
        name: 'trough',
        recipe: {
          background: 'var(--game-chat-input-bg)',
          'box-shadow': 'var(--game-chat-input-shadow)'
        },
        rect: [106, 529, 694, 17]
      },
      {
        name: 'rule',
        recipe: { background: 'var(--game-chat-input-rule)' },
        rect: [0, 546, 800, 1]
      }
    ],
    references: [
      {
        id: 'chat-input-bitmap',
        masks: [],
        source: bottom([0, 529, 800, 18]),
        state: 'closed (the bitmap alone)'
      },
      {
        id: 'chat-input-frame',
        masks: [],
        source: frame([0, 529, 800, 18]),
        state: 'closed'
      },
      {
        id: 'chat-input-open',
        masks: [],
        source: t417('chat-input-open.png', [0, 529, 800, 18]),
        state: 'open to everyone: "ALL:" and the typed "hello team"'
      },
      ptBr(
        'chat-input-frame-pt-br',
        bottomPtBr([0, 529, 800, 18]),
        'chat-input-frame',
        'closed, on the PT-BR bar'
      )
    ],
    values: [
      {
        color: '--game-chat-input-fg',
        control:
          'chatHud.gui:10-32 MessageHud_Frame at 103,529 (text at 14,0, edit at 0,1)',
        justify: 'left',
        name: 'entry',
        rect: [117, 529, 680, 17],
        role: 'body'
      }
    ]
  },
  ChatWindow: {
    box: [19, 445, 435, 80],
    icons: [],
    labels: [],
    measuredFrom: frame([19, 445, 435, 80]),
    parts: [
      {
        name: 'fill',
        recipe: { background: 'var(--game-chat-bg)' },
        rect: [20, 446, 433, 78]
      }
    ],
    references: [
      {
        id: 'chat-window-frame',
        masks: [
          {
            reason: 'the world shows through the 39% scrim',
            rect: [20, 446, 433, 78]
          }
        ],
        source: frame([19, 445, 435, 80]),
        state: 'two lines: "Welcome Player.", "Player Started The Game!"'
      },
      {
        id: 'chat-window-dressed',
        masks: [{ reason: WORLD, rect: [20, 446, 433, 78] }],
        source: t417('hud-dressed.png', [19, 445, 435, 80]),
        state: 'colour codes 1 to 5, "Chat colour code N"'
      },
      {
        id: 'chat-window-open',
        masks: [{ reason: WORLD, rect: [20, 446, 433, 78] }],
        source: t417('chat-input-open.png', [19, 445, 435, 80]),
        state: 'colour codes 2 to 6, "Chat colour code N"'
      }
    ],
    values: [
      {
        color: '--game-chat-fg',
        control:
          'chatHud.gui:105-114 ChatHud (GuiMessageVectorCtrl, ChatHudMessageProfile, lineSpacing 0)',
        justify: 'left',
        name: 'lines',
        rect: [20, 446, 435, 78],
        role: 'chat'
      }
    ]
  },
  GameLeaderboard: {
    box: [0, 39, 160, 190],
    icons: [],
    labels: [],
    measuredFrom: {
      path: 'originals/game/base/client/ui/playerlistHudBorderArray.png',
      rect: [0, 0, 22, 12],
      scale: 1
    },
    parts: [
      {
        name: 'frame',
        note: '1-unit frame line on top, left and right; an 8-unit foot; the bottom-right corner cut at 45 degrees.',
        recipe: {
          'border-color': 'var(--game-leaderboard-frame)',
          'border-width': 'var(--game-leaderboard-frame-width)',
          'clip-path': 'var(--game-leaderboard-clip)'
        },
        rect: [0, 39, 160, 190]
      },
      {
        name: 'fill',
        recipe: { background: 'var(--game-leaderboard-bg)' },
        rect: [2, 39, 156, 190]
      },
      {
        name: 'foot',
        recipe: {
          background: 'var(--game-leaderboard-foot-bg)',
          height: 'var(--game-leaderboard-foot-height)'
        },
        rect: [0, 221, 160, 8]
      }
    ],
    references: [
      {
        id: 'leaderboard-frame',
        masks: [
          {
            reason: 'the world shows through the 39% scrim',
            rect: [1, 40, 158, 181]
          }
        ],
        source: frame([0, 39, 160, 190]),
        state:
          'one row "@Player 0 1" (team 2, white), header "Name Points Botz"'
      },
      {
        id: 'leaderboard-dressed',
        masks: [{ reason: WORLD, rect: [1, 40, 158, 181] }],
        source: t417('hud-dressed.png', [0, 39, 160, 190]),
        state:
          'twelve rows, nine shown; team 1 (red) rows Ana, Carla, Eva, Gil, Iris'
      }
    ],
    values: [
      {
        color: '--game-leaderboard-header-fg',
        control:
          'playerList.gui:74-85 header at 7,2, 142x18 (ChatHudTextProfile, textOffset 0 0): the 14-unit cell centred, ' +
          'baseline 54; the cached glyphs draw 1 unit in, so the ink starts at 9 (turn-running-mounted-slot.png, T-415 fix)',
        justify: 'left',
        name: 'header',
        rect: [8, 41, 141, 18],
        role: 'body'
      },
      {
        color: '--game-leaderboard-row-team-2-fg',
        control:
          'playerList.gui:32-70 rows: the list at 3,60 (scroll 2,0 + list 1,1 under the 20-unit header), columns 0 89 133, ' +
          'pitch 16; the text 3 units into each cell lands the ink where the original has it (7, 95, 139; T-415 fix)',
        justify: 'left',
        name: 'rows',
        rect: [3, 60, 153, 160],
        role: 'body'
      }
    ]
  },
  Inventory: {
    box: [448, 513, 352, 87],
    icons: [],
    labels: [],
    locales: {
      'pt-BR': {
        parts: { bar: [448, 547, 352, 52] }
      }
    },
    measuredFrom: bottom([448, 547, 352, 53]),
    parts: [
      { name: 'bar', recipe: surface('inventory'), rect: [448, 547, 352, 53] },
      {
        name: 'well',
        note: 'The tray sunk into the bar: a ring one unit outside it, dark above and left, light below and right (PT-BR bottom.png rows 23 and 64, columns 454 and 794); none in English.',
        recipe: { 'box-shadow': 'var(--game-inventory-well-shadow)' },
        rect: [455, 553, 339, 40]
      }
    ],
    references: [
      {
        id: 'inventory-bitmap',
        masks: [],
        source: bottom([448, 547, 352, 53]),
        state: 'ten empty slots (the bitmap alone)'
      },
      {
        id: 'inventory-frame',
        masks: [
          {
            reason:
              'the world shows above the bar, where the weapon name appears',
            rect: [448, 513, 352, 16]
          }
        ],
        source: frame([448, 513, 352, 87]),
        state:
          'slot 1 holds SingleCannon with 100 rounds, not mounted; no weapon name shown'
      },
      {
        id: 'inventory-mounted',
        masks: [
          {
            reason:
              'the world shows above the bar, where the weapon name appears',
            rect: [448, 513, 352, 16]
          }
        ],
        source: t417('turn-running-mounted-slot.png', [448, 513, 352, 87]),
        state: 'slot 1 SingleCannon 100 idle, slot 2 SingleCannon 5 mounted'
      },
      ptBr(
        'inventory-bitmap-pt-br',
        bottomPtBr([448, 547, 352, 53]),
        undefined,
        'ten empty slots (the PT-BR bitmap alone)'
      ),
      ptBr(
        'inventory-frame-pt-br',
        bottomPtBr([448, 547, 352, 53]),
        'inventory-frame',
        'slot 1 holds SingleCannon with 100 rounds, not mounted, on the PT-BR bar',
        [
          {
            reason:
              'the world shows above the bar, where the weapon name appears',
            rect: [448, 513, 352, 16]
          }
        ]
      )
    ],
    values: [
      {
        color: '--game-inventory-weapon-name-fg',
        control:
          'playGui.gui:371-377 MountedName (449,513 346x19), hidden 2 s after a change (playGui.cs:92)',
        justify: 'right',
        name: 'weapon-name',
        rect: [449, 513, 346, 19],
        role: 'hud-weapon-name'
      }
    ]
  },
  InventorySlot: {
    box: [455, 552, 34, 41],
    icons: [
      {
        atlas: 'weapons',
        name: '{item}-idle | {item}-mounted',
        rect: [455, 566, 33, 27]
      }
    ],
    labels: [],
    measuredFrom: {
      path: 'originals/game/base/client/ui/weapons/singlecannon_n.png',
      rect: [0, 0, 34, 41],
      scale: 1
    },
    parts: [
      {
        name: 'tab',
        recipe: {
          background: 'var(--game-inventory-slot-tab-bg)',
          'box-shadow': 'var(--game-inventory-slot-tab-shadow)'
        },
        rect: [468, 553, 20, 13]
      },
      {
        name: 'tab-mounted',
        recipe: {
          background: 'var(--game-inventory-slot-tab-bg-mounted)',
          'box-shadow': 'var(--game-inventory-slot-tab-shadow-mounted)'
        },
        rect: [468, 553, 20, 13]
      },
      {
        name: 'field',
        recipe: { background: 'var(--game-inventory-slot-field-bg)' },
        rect: [455, 566, 33, 27]
      },
      {
        name: 'field-mounted',
        recipe: {
          background: 'var(--game-inventory-slot-field-bg-mounted)',
          'box-shadow': 'var(--game-inventory-slot-field-shadow-mounted)'
        },
        rect: [455, 566, 33, 27]
      }
    ],
    references: [
      {
        id: 'inventory-slot-idle',
        masks: [],
        source: {
          path: 'originals/game/base/client/ui/weapons/singlecannon_n.png',
          rect: [0, 0, 34, 41],
          scale: 1
        },
        state: 'SingleCannon, not mounted, no text'
      },
      {
        id: 'inventory-slot-mounted',
        masks: [],
        source: {
          path: 'originals/game/base/client/ui/weapons/singlecannon_d.png',
          rect: [0, 0, 34, 41],
          scale: 1
        },
        state: 'SingleCannon, mounted, no text'
      },
      {
        id: 'inventory-slot-frame',
        masks: [],
        // T-422: slot 1 as drawn, at 456 (tab 469..488, number ink from 460, ammo ink to 485 in a800-turn.png and
        // turn-running-mounted-slot.png), where `updateInv` puts it: `%x = 1` inside `InvDlg` at 455 (decompiled
        // playGui.cs:58-80, playGui.gui:295-302). Slot 2 is drawn at 489, 33 further (`inventorySlotLeft` of
        // @botzin/ui/hud/inventory).
        source: frame([456, 552, 34, 41]),
        state: 'slot 1: SingleCannon, 100 rounds, not mounted'
      },
      {
        id: 'inventory-slot-mounted-hud',
        masks: [],
        source: t417('turn-running-mounted-slot.png', [489, 552, 34, 41]),
        state: 'slot 2 (the second pitch): SingleCannon, 5 rounds, mounted'
      }
    ],
    values: [
      {
        color: '--game-inventory-slot-number-fg',
        control:
          'dynamicObjectsGui.gui:654 slot number at 4,-3, 12x18 (GuiBotzin03WhiteTextProfile): the 8-unit cell centred, ' +
          'baseline 560; ink 4 units into the slot as drawn (slot 1 from 460 at 456 in a800-turn.png, slot 2 from 493 ' +
          'at 489 in turn-running-mounted-slot.png; T-422 fix)',
        justify: 'left',
        name: 'number',
        rect: [459, 554, 12, 8],
        role: 'hud-label'
      },
      {
        color: '--game-inventory-slot-ammo-fg',
        control:
          'dynamicObjectsGui.gui:668 ammo at 13,-3, 18x18, right (GuiBotzin03BlackTextProfile): the 8-unit cell ' +
          'centred, baseline 560; ink to 29 units into the slot as drawn (slot 1 to 485 at 456 in a800-turn.png, slot 2 ' +
          'to 518 at 489 in turn-running-mounted-slot.png; T-422 fix)',
        justify: 'right',
        name: 'ammo',
        rect: [466, 554, 20, 8],
        role: 'hud-label'
      }
    ]
  },
  MOTDArea: {
    box: [319, 0, 367, 40],
    icons: [],
    labels: [],
    measuredFrom: top([319, 0, 367, 40]),
    parts: [
      { name: 'bar', recipe: surface('motd'), rect: [319, 0, 366, 40] },
      { name: 'display', recipe: display('motd'), rect: [325, 3, 354, 33] },
      {
        name: 'divider',
        recipe: { background: 'var(--game-motd-divider)' },
        rect: [685, 0, 1, 40]
      }
    ],
    references: [
      {
        id: 'motd-bitmap',
        masks: [],
        source: top([319, 0, 367, 40]),
        state: 'empty (the bitmap alone)'
      },
      {
        id: 'motd-frame',
        masks: [],
        source: frame([319, 0, 367, 40]),
        state: 'match start, no broadcast line'
      },
      {
        id: 'motd-dressed',
        masks: [],
        source: t417('hud-dressed.png', [319, 0, 367, 40]),
        state: 'one broadcast line: "Welcome to Botzin - good luck"'
      },
      ptBr(
        'motd-frame-pt-br',
        topPtBr([319, 0, 367, 40]),
        'motd-frame',
        'match start, no broadcast line, on the PT-BR bar'
      )
    ],
    values: [
      {
        color: '--game-motd-fg',
        control: 'playGui.gui:237-258 infoInGameBroadCastList at 326,4 + 1,1',
        justify: 'left',
        name: 'broadcast',
        rect: [327, 5, 350, 14],
        role: 'motd'
      }
    ]
  },
  PowerBar: {
    box: [106, 547, 342, 53],
    icons: [],
    labels: SCALE.map(([text, x, width]) =>
      label(
        `scale-${text}`,
        text,
        [x, 553, width, 5],
        '--game-power-bar-scale-fg'
      )
    ),
    locales: {
      'pt-BR': {
        parts: { bar: [106, 547, 341, 52], divider: [447, 547, 1, 52] }
      }
    },
    measuredFrom: bottom([106, 547, 342, 53]),
    parts: [
      { name: 'bar', recipe: surface('power-bar'), rect: [106, 547, 341, 53] },
      {
        name: 'display',
        recipe: display('power-bar'),
        rect: [113, 553, 327, 40]
      },
      {
        name: 'ticks-top',
        recipe: { background: 'var(--game-power-bar-ticks)' },
        rect: [116, 556, 320, 2]
      },
      {
        name: 'ticks-bottom',
        recipe: { background: 'var(--game-power-bar-ticks)' },
        rect: [116, 588, 320, 2]
      },
      {
        name: 'fill',
        note: 'The charge ramp across the full 320 units, masked to 2-on 1-off stripes, clipped to width x power.',
        recipe: {
          background: 'var(--game-power-bar-fill)',
          mask: 'var(--game-power-bar-fill-mask)'
        },
        rect: [116, 560, 320, 28]
      },
      {
        name: 'divider',
        recipe: { background: 'var(--game-power-bar-rule)' },
        rect: [447, 547, 1, 53]
      }
    ],
    references: [
      {
        id: 'power-bar-bitmap',
        masks: [],
        source: bottom([106, 547, 342, 53]),
        state: 'power 0 (the bitmap alone)'
      },
      {
        id: 'power-bar-frame',
        masks: [],
        source: frame([106, 547, 342, 53]),
        state: 'power 0'
      },
      {
        id: 'power-bar-fill',
        masks: [],
        source: {
          path: 'originals/game/base/client/ui/powerbar.png',
          rect: [0, 0, 320, 28],
          scale: 1
        },
        state: 'fill only, power 1 (the GuiChargeProgressCtrl bitmap)'
      },
      {
        id: 'power-bar-charging',
        masks: [],
        source: t417('power-charging-0.5.png', [106, 547, 342, 53]),
        state: 'charging: fill 0.53 of the 320 units (measured)'
      },
      {
        id: 'power-bar-full',
        masks: [],
        source: t417('power-full-1.0.png', [106, 547, 342, 53]),
        state: 'charged to 1'
      },
      ptBr(
        'power-bar-frame-pt-br',
        bottomPtBr([106, 547, 342, 53]),
        'power-bar-frame',
        'power 0, on the PT-BR bar'
      )
    ],
    values: []
  },
  RoundTimer: {
    box: [686, 0, 114, 40],
    icons: [{ atlas: 'general', name: 'stopwatch', rect: [692, 1, 16, 18] }],
    labels: [
      label(
        'unit',
        's',
        [772, 19, 9, 12],
        '--game-round-timer-unit-fg',
        '--game-text-shadow-none',
        'hud-clock-unit'
      )
    ],
    measuredFrom: top([686, 0, 114, 40]),
    parts: [
      { name: 'bar', recipe: surface('round-timer'), rect: [686, 0, 114, 40] },
      {
        name: 'display',
        note:
          'Notched outline: the top-left 20x20 is cut for the stopwatch and the step corner is rounded ' +
          '(--game-round-timer-notch-radius). Rings and glow must follow the notch, which box-shadow cannot do, ' +
          'so this part is the one inline SVG (a path with three inset strokes and a blurred indigo stroke under it).',
        recipe: display('round-timer'),
        rect: [692, 3, 102, 33]
      }
    ],
    references: [
      {
        id: 'round-timer-bitmap',
        masks: [],
        source: top([686, 0, 114, 40]),
        state: 'no digits (the bitmap alone)'
      },
      {
        id: 'round-timer-frame',
        masks: [],
        source: frame([686, 0, 114, 40]),
        state: 'turn not running: "00"'
      },
      {
        id: 'round-timer-running',
        masks: [],
        source: t417('turn-running-mounted-slot.png', [686, 0, 114, 40]),
        state: 'turn running, the natural clock at "11 s"'
      },
      {
        id: 'round-timer-dressed',
        masks: [],
        source: t417('hud-dressed.png', [686, 0, 114, 40]),
        state: 'clock set to 15 s (`clientCmdSetTurnClock(15000)`)'
      },
      ptBr(
        'round-timer-frame-pt-br',
        topPtBr([686, 0, 114, 40]),
        'round-timer-frame',
        'turn not running: "00", on the PT-BR bar'
      )
    ],
    values: [
      {
        color: '--game-round-timer-fg',
        control:
          'playGui.gui:186-192 TurnClock (716,-1 48x38, format SS); GuiGLHudTimerText, Ozone 38 (customProfiles.cs:202-207)',
        glyphs: 'Ozone_38',
        justify: 'right',
        name: 'seconds',
        rect: [716, -1, 48, 38],
        role: 'hud-clock'
      }
    ]
  },
  Score: {
    box: [0, 0, 161, 40],
    icons: [
      { atlas: 'general', name: 'score-separator', rect: [72, 16, 14, 14] }
    ],
    labels: [
      label(
        'team-1',
        'red team',
        [17, 3, 36, 5],
        '--game-score-label-team-1-fg',
        '--game-score-label-1-halo'
      ),
      label(
        'team-2',
        'white team',
        [103, 3, 43, 5],
        '--game-score-label-team-2-fg',
        '--game-score-label-2-halo'
      )
    ],
    locales: {
      'pt-BR': {
        labels: {
          'team-1': { rect: [7, 3, 56, 5], text: 'time vermelho' },
          'team-2': { rect: [101, 3, 47, 5], text: 'time branco' }
        }
      }
    },
    measuredFrom: top([0, 0, 161, 40]),
    parts: [
      { name: 'bar', recipe: surface('score'), rect: [0, 0, 160, 40] },
      {
        name: 'display-team-1',
        recipe: display('score'),
        rect: [6, 13, 58, 23]
      },
      {
        name: 'display-team-2',
        recipe: display('score'),
        rect: [96, 13, 58, 23]
      },
      {
        name: 'divider',
        recipe: { background: 'var(--game-score-divider)' },
        rect: [160, 0, 1, 40]
      }
    ],
    references: [
      {
        id: 'score-bitmap',
        masks: [],
        source: top([0, 0, 161, 40]),
        state: 'no scores drawn (the bitmap alone)'
      },
      {
        id: 'score-frame',
        masks: [
          {
            reason:
              "GameLeaderboard's box (0, 39, 160, 190) overlaps the Score box by this row: the leaderboard's top border " +
              'covers it in the native frames (204, 204, 204 in a800-turn.png and hud-dressed.png; top.png draws ' +
              '107, 108, 113 there). T-422, Q1',
            rect: [0, 39, 160, 1]
          }
        ],
        source: frame([0, 0, 161, 40]),
        state: 'match start, scores 0 and 0'
      },
      {
        id: 'score-dressed',
        masks: [
          {
            reason:
              "GameLeaderboard's box (0, 39, 160, 190) overlaps the Score box by this row: the leaderboard's top border " +
              'covers it in the native frames (204, 204, 204 in a800-turn.png and hud-dressed.png; top.png draws ' +
              '107, 108, 113 there). T-422, Q1',
            rect: [0, 39, 160, 1]
          }
        ],
        source: t417('hud-dressed.png', [0, 0, 161, 40]),
        state: 'scores 12 and 34'
      },
      ptBr(
        'score-frame-pt-br',
        topPtBr([0, 0, 161, 40]),
        'score-frame',
        'match start, scores 0 and 0, on the PT-BR bar',
        [
          {
            reason:
              "GameLeaderboard's box (0, 39, 160, 190) overlaps the Score box by this row: the leaderboard's top border " +
              'covers it in the native frames (204, 204, 204 in a800-turn.png and hud-dressed.png; top.png draws ' +
              '107, 108, 113 there). T-422, Q1',
            rect: [0, 39, 160, 1]
          }
        ]
      )
    ],
    values: [
      {
        color: '--game-score-team-1-fg',
        control:
          'playGui.gui:267-273 txtTeam1Players; GuiGLHudPlayersTextRed, Ozone 24 (customProfiles.cs:234-239)',
        glyphs: 'Ozone_24',
        justify: 'center',
        name: 'team-1',
        rect: [9, 10, 53, 28],
        role: 'hud-score'
      },
      {
        color: '--game-score-team-2-fg',
        control:
          'playGui.gui:281-287 txtTeam2Players; GuiGLHudPlayersTextWhite, Ozone 24 (customProfiles.cs:242-247)',
        glyphs: 'Ozone_24',
        justify: 'center',
        name: 'team-2',
        rect: [97, 10, 53, 28],
        role: 'hud-score'
      }
    ]
  },
  TeamBalance: {
    box: [161, 0, 158, 40],
    icons: [],
    labels: [
      label(
        'title',
        'team balance',
        [213, 3, 53, 5],
        '--game-team-balance-label-fg',
        '--game-team-balance-label-shadow'
      )
    ],
    locales: {
      'pt-BR': {
        labels: {
          title: { rect: [195, 3, 80, 7], text: 'equilibrio dos times' }
        }
      }
    },
    measuredFrom: top([161, 0, 158, 40]),
    parts: [
      { name: 'bar', recipe: surface('team-balance'), rect: [161, 0, 157, 40] },
      {
        name: 'display',
        recipe: display('team-balance'),
        rect: [167, 13, 145, 23]
      },
      {
        name: 'track',
        note: 'Team-2 colour with the stripe shade and top shade layered over it, masked to 5-on 2-off stripes.',
        recipe: {
          background:
            'var(--game-team-balance-top-shade), var(--game-team-balance-stripe-shade), var(--game-team-balance-track)',
          mask: 'var(--game-team-balance-stripe-mask)'
        },
        rect: [170, 15, 138, 18]
      },
      {
        name: 'fill',
        note: 'Same as the track in the team-1 colour, clipped to the width team1 / total (0.5 with no score).',
        recipe: {
          background:
            'var(--game-team-balance-top-shade), var(--game-team-balance-stripe-shade), var(--game-team-balance-fill)',
          mask: 'var(--game-team-balance-stripe-mask)'
        },
        rect: [170, 15, 138, 18]
      },
      {
        name: 'divider',
        recipe: { background: 'var(--game-team-balance-divider)' },
        rect: [318, 0, 1, 40]
      }
    ],
    references: [
      {
        id: 'team-balance-bitmap',
        masks: [],
        source: top([161, 0, 158, 40]),
        state: 'track only, no fill (the bitmap alone)'
      },
      {
        id: 'team-balance-frame',
        masks: [],
        source: frame([161, 0, 158, 40]),
        state: 'match start, no score: fill at 0.5'
      },
      {
        id: 'team-balance-dressed',
        masks: [],
        source: t417('hud-dressed.png', [161, 0, 158, 40]),
        state: 'balance 0.26 (12 of 46)'
      },
      ptBr(
        'team-balance-frame-pt-br',
        topPtBr([161, 0, 158, 40]),
        'team-balance-frame',
        'match start, no score: fill at 0.5, on the PT-BR bar'
      )
    ],
    values: []
  }
} as const satisfies Record<string, ComponentSpec>;

/** A T-403 HUD component name. */
export type GameComponentName = keyof typeof GAME_COMPONENTS;

/**
 * States no saved frame of the original shows, so no reference exists yet; each would need a capture (native 800x600,
 * `work/t-175`'s or `work/t-417`'s launch recipe) before its snapshot can run. T-417 captured all nine T-409 listed
 * (`work/t-417/frames/`, T-413 added them above); none is missing now.
 */
export const MISSING_REFERENCES: readonly {
  readonly component: GameComponentName;
  readonly state: string;
}[] = [];
