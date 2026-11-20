// spec: docs/specs/ui/hud.md#geometry
// Where each part of a HUD element sits: the design system's per-component map (`GAME_COMPONENTS`, T-409), measured on
// the original's bitmaps and the native 800x600 frame, in frame units (one unit is one authored pixel, ADR 0035). An
// element is a box of its measured size and its parts are placed inside it relative to its top-left, so the map stays
// the one source of every rectangle. Lengths are `calc(<n> * var(--game-space-unit))`: the scale layer's `zoom` scales
// them with everything else, and the server writes them in the first paint (no layout shift).
import type { Rect } from '@botzin/design-system/atlases';
import type { JSX } from '@solidjs/web';

import {
  type ComponentSpec,
  GAME_COMPONENTS,
  type GameComponentName,
  type HudLocale,
  type Value
} from '@botzin/design-system/components';
import { useContext } from 'solid-js';

import { hudLocale, LocaleContext } from '../lib/locale.ts';

/**
 * A length of `count` frame units.
 * @param count the units
 * @returns the CSS length
 */
export const units = (count: number): string =>
  `calc(${String(count)} * var(--game-space-unit))`;

/**
 * The box of an element: its measured width and height.
 * @param rect the box
 * @returns the inline size
 */
export const boxSize = (rect: Rect): JSX.CSSProperties => ({
  height: units(rect[3]),
  width: units(rect[2])
});

/**
 * A rectangle of the frame placed inside a box whose top-left is `origin`.
 * @param rect the rectangle in frame units
 * @param origin the box's top-left in frame units
 * @returns the inline position and size
 */
export const placeIn = (
  rect: Rect,
  origin: readonly [number, number]
): JSX.CSSProperties => ({
  height: units(rect[3]),
  left: units(rect[0] - origin[0]),
  top: units(rect[1] - origin[1]),
  width: units(rect[2])
});

/** A named rectangle of one component's map: a part, a label, a value or an icon. */
type Named = { readonly name: string; readonly rect: Rect };

/**
 * The rectangle of one named entry of a list, or a zero box when the map lacks it (a test pins every name used).
 * @param list the parts, labels, values or icons
 * @param name the entry's name
 * @returns its rectangle
 */
const rectOf = (list: readonly Named[], name: string): Rect =>
  list.find((entry) => entry.name === name)?.rect ?? [0, 0, 0, 0];

/** The map of one component and lookups of its rectangles, relative to its box. */
export type ComponentGeometry = {
  /** The element's own size. */
  readonly box: JSX.CSSProperties;
  /** An icon's place in the box. */
  readonly icon: (name: string) => JSX.CSSProperties;
  /** A label's ink box in the box. */
  readonly label: (name: string) => JSX.CSSProperties;
  /** A part's place in the box. */
  readonly part: (name: string) => JSX.CSSProperties;
  /** The design system's record. */
  readonly spec: ComponentSpec;
  /** A value's text box in the box. */
  readonly value: (name: string) => JSX.CSSProperties;
  /** A value's record: its text box in frame units, justification and the cached font it is drawn with (T-422). */
  readonly valueSpec: (name: string) => Value;
};

/** Geometries already built, per locale and component: an element looks its map up once per locale. */
const CACHE = new Map<string, ComponentGeometry>();

/**
 * The rectangle of one named entry for a locale: the locale's own measurement when its bars place it elsewhere
 * (ADR 0044), else the English one.
 * @param list the parts, labels or icons
 * @param overrides the locale's rectangles by name, if any
 * @param name the entry's name
 * @returns its rectangle
 */
const localRect = (
  list: readonly Named[],
  overrides: Readonly<Record<string, Rect>> | undefined,
  name: string
): Rect => overrides?.[name] ?? rectOf(list, name);

/**
 * The geometry of one HUD element, from the design system's map, as the bars of `locale` place it (ADR 0044).
 * @param name the component's name in `GAME_COMPONENTS`
 * @param locale the bar edition: English (the default) or Portuguese
 * @returns its box and the places of its parts, labels, values and icons
 */
export const componentGeometry = (
  name: GameComponentName,
  locale: HudLocale = 'en'
): ComponentGeometry => {
  const key = `${locale} ${name}`;
  const cached = CACHE.get(key);
  if (cached !== undefined) return cached;
  const spec: ComponentSpec = GAME_COMPONENTS[name];
  const local = locale === 'en' ? undefined : spec.locales?.[locale];
  const labels =
    local?.labels === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(local.labels).map(([entry, label]) => [
            entry,
            label.rect
          ])
        );
  const origin = [spec.box[0], spec.box[1]] as const;
  const geometry: ComponentGeometry = {
    box: boxSize(spec.box),
    /**
     * An icon's place in the box.
     * @param entry its name in the map
     * @returns its inline position and size
     */
    icon: (entry) =>
      placeIn(localRect(spec.icons, local?.icons, entry), origin),
    /**
     * A label's place in the box.
     * @param entry its name in the map
     * @returns its inline position and size
     */
    label: (entry) => placeIn(localRect(spec.labels, labels, entry), origin),
    /**
     * A part's place in the box.
     * @param entry its name in the map
     * @returns its inline position and size
     */
    part: (entry) =>
      placeIn(localRect(spec.parts, local?.parts, entry), origin),
    spec,
    /**
     * A value's place in the box (the live controls are the same in every build).
     * @param entry its name in the map
     * @returns its inline position and size
     */
    value: (entry) => placeIn(rectOf(spec.values, entry), origin),
    /**
     * A value's record in the map.
     * @param entry its name in the map
     * @returns the record, or an empty left-justified box when the map lacks it
     */
    valueSpec: (entry) =>
      spec.values.find((value) => value.name === entry) ?? {
        color: '',
        control: '',
        justify: 'left',
        name: entry,
        rect: [0, 0, 0, 0],
        role: ''
      }
  };
  CACHE.set(key, geometry);
  return geometry;
};

/**
 * The geometry of one HUD element for the locale its context provides; read it in JSX or an accessor, so a story
 * whose toolbar switches the locale re-places the element.
 * @param name the component's name in `GAME_COMPONENTS`
 * @returns a reader of the element's geometry
 */
export const useGeometry = (
  name: GameComponentName
): (() => ComponentGeometry) => {
  const locale = useContext(LocaleContext);
  return () => componentGeometry(name, hudLocale(locale()));
};
