// spec: docs/specs/ui/storybook.md#placeholder-atlases
// Placeholder icon atlases for the stories, generated from plain shapes. The real atlases are cropped from the
// original's images by the asset pipeline (T-416, ADR 0036) and are original art, which never enters this app or its
// snapshots; until they exist, and in every committed story, `AtlasIcon` shows these instead. Each atlas holds every
// icon the design system's spec names (`atlasMemberNames`), at the size of its crop, so a story lays out exactly as it
// will with the real atlas. Deterministic: the same specs give the same SVG and manifest.
import {
  type AtlasManifest,
  atlasMemberNames,
  type AtlasSpecs,
  GAME_ATLASES,
  type Rect,
  weaponIconName
} from '@botzin/design-system/atlases';

/** A generated atlas: its manifest and the image as a `data:` URL. */
export type PlaceholderAtlas = {
  readonly manifest: AtlasManifest;
  readonly url: string;
};

/** One icon to place: its name, width and height in pixels. */
type IconSize = readonly [name: string, width: number, height: number];

/** Widest row of the packed atlas, in pixels. */
const ROW_WIDTH = 256;

/**
 * The size of every icon of one atlas, in spec order: a general member's crop, or a weapon state's crop.
 * @param atlas the atlas name in the design system's specs
 * @returns each icon's name, width and height
 */
const iconSizes = (atlas: keyof AtlasSpecs): readonly IconSize[] => {
  if (atlas === 'general') {
    return GAME_ATLASES.general.members.map((member): IconSize => [
      member.name,
      member.rect[2],
      member.rect[3]
    ]);
  }
  const { items, pattern } = GAME_ATLASES.weapons;
  return Object.entries(items).flatMap(([item, states]) =>
    states.map((state): IconSize => [
      weaponIconName(item, state),
      pattern[state].rect[2],
      pattern[state].rect[3]
    ])
  );
};

/**
 * Packs icons left to right in rows of at most {@link ROW_WIDTH} pixels.
 * @param sizes each icon's name, width and height
 * @returns each icon's cell and the atlas size
 */
const pack = (sizes: readonly IconSize[]): AtlasManifest => {
  const cells: Record<string, Rect> = {};
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  for (const [name, w, h] of sizes) {
    if (x > 0 && x + w > ROW_WIDTH) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    cells[name] = [x, y, w, h];
    x += w;
    width = Math.max(width, x);
    rowHeight = Math.max(rowHeight, h);
  }
  return { cells, size: [width, y + rowHeight] };
};

/**
 * One icon drawn from plain shapes: a filled cell with a 1-pixel inner frame and a diagonal, in a hue taken from its
 * position, so neighbouring icons differ and a wrong offset shows at once.
 * @param cell the icon's rectangle in the atlas
 * @param index the icon's position in spec order
 * @returns the SVG elements
 */
const shape = (cell: Rect, index: number): string => {
  const [x, y, w, h] = cell;
  const hue = String((index * 47) % 360);
  return [
    `<rect x="${String(x)}" y="${String(y)}" width="${String(w)}" height="${String(h)}" fill="hsl(${hue} 60% 45%)"/>`,
    `<rect x="${String(x + 0.5)}" y="${String(y + 0.5)}" width="${String(w - 1)}" height="${String(h - 1)}" fill="none" stroke="hsl(${hue} 70% 80%)"/>`,
    `<path d="M${String(x + 1)} ${String(y + h - 1)}L${String(x + w - 1)} ${String(y + 1)}" stroke="#000" stroke-opacity="0.5"/>`
  ].join('');
};

/**
 * Generates the placeholder of one context atlas.
 * @param atlas the atlas name in the design system's specs
 * @returns its manifest and image
 */
export const placeholderAtlas = (atlas: keyof AtlasSpecs): PlaceholderAtlas => {
  const manifest = pack(iconSizes(atlas));
  const shapes = atlasMemberNames(atlas)
    .map((name, index) => {
      const cell = manifest.cells[name];
      return cell === undefined ? '' : shape(cell, index);
    })
    .join('');
  const [width, height] = manifest.size;
  const size = `width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}"`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size} shape-rendering="crispEdges">${shapes}</svg>`;
  return {
    manifest,
    url: `data:image/svg+xml,${encodeURIComponent(svg)}`
  };
};
