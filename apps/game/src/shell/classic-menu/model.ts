// spec: docs/specs/ui/classic-menu.md#control-layout
import wasmUrl from '@botzin/classic-menu/botzin_classic_menu.wasm?url';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';

import type { MenuLayouts } from './layout.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { menuArtRoot, menuAssetsRoot } from './menu-assets.ts';
import { loadOptionLevers } from './option-levers.ts';

/** Localized dynamicTexts.cs lists and item descriptions from the language overlay. */
export type MenuText = {
  readonly creditslist: readonly string[];
  readonly helplist: readonly string[];
  readonly items: Readonly<Record<string, string>>;
};

/** Narrows JSON objects before checking their entries. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Asset fields and localized descriptions contain strings only. */
const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) &&
  Object.values(value).every((entry) => typeof entry === 'string');

/** Accepts the control order and parent indices emitted by the asset pack. */
const isMenuLayouts = (value: unknown): value is MenuLayouts =>
  isRecord(value) &&
  Object.values(value).every(
    (controls) =>
      Array.isArray(controls) &&
      controls.every(
        (control: unknown, index) =>
          isRecord(control) &&
          isStringRecord(control.fields) &&
          typeof control.name === 'string' &&
          typeof control.type === 'string' &&
          typeof control.line === 'number' &&
          Number.isInteger(control.line) &&
          (control.parent === null ||
            (typeof control.parent === 'number' &&
              Number.isInteger(control.parent) &&
              control.parent >= 0 &&
              control.parent < index))
      )
  );

/** Validates the localized lists and item descriptions before the menu renders them. */
const isMenuText = (value: unknown): value is MenuText =>
  isRecord(value) &&
  isStringRecord(value.items) &&
  [value.creditslist, value.helplist].every(
    (list) =>
      Array.isArray(list) &&
      list.every((entry: unknown) => typeof entry === 'string')
  );

/** Checks a fetch before decoding, including when the private content pack is missing. */
const fetchMenu = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${String(response.status)} — ${url}`);
  return response;
};

/** Reports mismatched pack data at boot rather than failing in an individual control. */
const fetchMenuJson = async <Data>(
  url: string,
  valid: (value: unknown) => value is Data
) => {
  const response = await fetchMenu(url);
  const value: unknown = await response.json();
  if (!valid(value)) throw new Error(`Invalid menu data — ${url}`);
  return value;
};

/** Instantiates the WASM program independently of the localized assets. */
const loadMenuModule = async () => {
  const response = await fetchMenu(wasmUrl);
  const module = await loadClassicMenuWasm(await response.arrayBuffer());
  if (module instanceof Error) throw module;
  return module;
};

/** Translatable rows of the original dynamicTexts.cs credits, in the asset's row order. */
const creditMessages: Readonly<Partial<Record<number, typeof m.menu_credits>>> =
  {
    30: m.menu_credits_row_30,
    34: m.menu_credits_row_34,
    35: m.menu_credits_row_35,
    36: m.menu_credits_row_36,
    39: m.menu_credits_row_39,
    40: m.menu_credits_row_40,
    43: m.menu_credits_row_43,
    44: m.menu_credits_row_44,
    47: m.menu_credits_row_47,
    48: m.menu_credits_row_48,
    51: m.menu_credits_row_51,
    52: m.menu_credits_row_52,
    55: m.menu_credits_row_55,
    61: m.menu_credits_row_61,
    65: m.menu_credits_row_65,
    66: m.menu_credits_row_66,
    67: m.menu_credits_row_67,
    70: m.menu_credits_row_70,
    71: m.menu_credits_row_71,
    74: m.menu_credits_row_74,
    75: m.menu_credits_row_75,
    78: m.menu_credits_row_78,
    81: m.menu_credits_row_81,
    82: m.menu_credits_row_82,
    85: m.menu_credits_row_85,
    86: m.menu_credits_row_86,
    89: m.menu_credits_row_89,
    90: m.menu_credits_row_90,
    95: m.menu_credits_row_95,
    97: m.menu_credits_row_97,
    98: m.menu_credits_row_98,
    99: m.menu_credits_row_99,
    100: m.menu_credits_row_100,
    105: m.menu_credits_row_105,
    107: m.menu_credits_row_107,
    108: m.menu_credits_row_108,
    109: m.menu_credits_row_109,
    115: m.menu_credits_row_115,
    116: m.menu_credits_row_116
  };

/** A menu with its read-only asset data loaded. */
export type MenuData = Awaited<ReturnType<typeof loadMenu>>;

/** Loads the versioned Rust program and private GUI content before rendering any controls. */
export async function loadMenu(locale: string) {
  const lang = locale === 'pt-BR' ? 'br' : 'en';
  const root = menuAssetsRoot();
  const [module, layouts, text] = await Promise.all([
    loadMenuModule(),
    fetchMenuJson(`${root}/menu-layout.json`, isMenuLayouts),
    fetchMenuJson(`${root}/menu-text-${lang}.json`, isMenuText),
    loadOptionLevers()
  ]);
  return {
    artRoot: menuArtRoot(locale),
    layouts,
    module,
    text: {
      ...text,
      creditslist: text.creditslist.map(
        (row, index) =>
          creditMessages[index]?.(
            {},
            { locale: lang === 'br' ? 'pt-BR' : 'en' }
          ) ?? row
      )
    }
  };
}
