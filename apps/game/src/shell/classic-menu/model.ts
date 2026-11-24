// spec: docs/specs/ui/classic-menu.md#control-layout
import wasmUrl from '@botzin/classic-menu/botzin_classic_menu.wasm?url';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';

import type { MenuLayouts } from './layout.ts';

import { GAME_FILES_ROOT } from '../../engine/assets/game-files.ts';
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

/** A menu with its read-only asset data loaded. */
export type MenuData = Awaited<ReturnType<typeof loadMenu>>;

/** Loads the versioned Rust program and private GUI content before rendering any controls. */
export async function loadMenu(locale: string) {
  const lang = locale === 'pt-BR' ? 'br' : 'en';
  const configuredRoot = import.meta.env.PUBLIC_BOTZIN_MENU_ASSETS;
  const root =
    (configuredRoot === '' ? undefined : configuredRoot) ??
    GAME_FILES_ROOT.replace(/\/+$/u, '');
  const [module, layouts, text] = await Promise.all([
    loadMenuModule(),
    fetchMenuJson(`${root}/menu-layout.json`, isMenuLayouts),
    fetchMenuJson(`${root}/menu-text-${lang}.json`, isMenuText),
    loadOptionLevers()
  ]);
  return { artRoot: `${root}/menu-art/${lang}`, layouts, module, text };
}
