// spec: docs/specs/ui/hud.md#owner-rules-this-page-applies
// T-425 kept test (owner, 2026-11-20: "we will not use bitmaps, but we will re-create the look of the ui element with
// css"): the match HUD requests none of the original's bar, panel, gauge or slot bitmaps. The dev server's HUD image
// route (`dev-routes.mjs` `HUD_IMAGE_URL`) refuses them, and no HUD source names one as a URL. The packing side is
// `tooling/asset-pack/src/hud.rs` `no_hud_image_is_a_bar_or_panel_bitmap`.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP = join(import.meta.dir, '../../../');
const REPO = join(APP, '../../');

/** The bitmaps the HUD re-creates in CSS, as the dev route would be asked for them (`/hud/<name>`). */
const PANELS = [
  '/hud/top.png',
  '/hud/bottom.png',
  '/hud/powerbar.png',
  '/hud/equilibrioprogress.png',
  '/hud/hudfill.png',
  '/hud/playerlistHudBorderArray.png',
  '/hud/weapons/singlecannon_n.png',
  '/hud/weapons/assaultrifle_d.png'
];

/** A URL or path text that names one of them. */
const PANEL_TEXT =
  /menu\/hud\/(?:top|bottom)|(?:^|[/'"`])(?:powerbar|equilibrioprogress|hudfill|playerlistHudBorderArray)\.png|weapons\/\w+_[nd]\.png/u;

/**
 * Every source file under a folder, tests left out (they may name a bitmap as evidence).
 * @param folder the folder
 * @returns the file paths
 */
const sources = (folder: string): readonly string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.(?:ts|tsx|css)$/u.test(entry.name) &&
        !/\.test\.tsx?$/u.test(entry.name)
    )
    .map((entry) => join(entry.parentPath, entry.name));

describe('the match HUD draws no bar or panel bitmap (T-425)', () => {
  test('the dev route serves none of them', () => {
    // The dev routes' allow-list (`dev-routes.mjs`), which the dev server and the static release stager share (T-498).
    const config = readFileSync(join(APP, 'dev-routes.mjs'), 'utf8');
    const literal = /const HUD_IMAGE_URL =\s*\/(.+)\/;/u.exec(config)?.[1];
    expect(literal).toBeDefined();
    const route = new RegExp(literal ?? '^$', 'u');
    expect(route.test('/hud/radar_base.png')).toBe(true);
    for (const path of PANELS)
      expect({ path, served: route.test(path) }).toEqual({
        path,
        served: false
      });
  });

  test('no HUD source requests one', () => {
    const files = [
      ...sources(join(APP, 'src/shell/hud')),
      ...sources(join(APP, 'src/shell/match-hud')),
      ...sources(join(REPO, 'packages/ui/src/hud'))
    ];
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const lines = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/u.test(line));
      const named = lines.filter((line) => PANEL_TEXT.test(line));
      expect({ file, named }).toEqual({ file, named: [] });
    }
  });
});
