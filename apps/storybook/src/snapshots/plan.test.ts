// spec: docs/specs/ui/storybook.md#visual-snapshots
import { describe, expect, test } from 'bun:test';

import {
  adapterKey,
  DEFAULT_TIMEOUT,
  newestGlyphRelease,
  parseArgs,
  RELEASE_SOURCE,
  snapshotPaths,
  storiesToShoot,
  storyUrl
} from './plan.ts';

describe('parseArgs', () => {
  test('compare is the default; bless is its own explicit command', () => {
    expect(parseArgs([])).toEqual({
      kind: 'compare',
      options: {
        adapter: undefined,
        only: undefined,
        swiftshader: false,
        timeout: DEFAULT_TIMEOUT
      }
    });
    expect(parseArgs(['bless', '--only', 'panel'])).toMatchObject({
      kind: 'bless',
      options: { only: 'panel' }
    });
  });

  test('parity takes a story, a reference and masks', () => {
    expect(
      parseArgs([
        'parity',
        'blocks-panel--steel',
        'ref.png',
        '--mask',
        'text=0,0,4,4'
      ])
    ).toMatchObject({
      kind: 'parity',
      masks: ['text=0,0,4,4'],
      reference: 'ref.png',
      storyId: 'blocks-panel--steel'
    });
  });

  // T-415: a scrim over the world compares against the reference laid under the component.
  test('parity takes a backdrop: the scrim colour variable to clear', () => {
    expect(
      parseArgs([
        'parity',
        'hud-chatwindow--match-start',
        'ref.png',
        '--backdrop',
        '--game-chat-bg'
      ])
    ).toMatchObject({ backdrop: '--game-chat-bg', kind: 'parity' });
    expect(
      parseArgs(['parity', 'a', 'ref.png', '--backdrop', 'not-a-variable'])
    ).toHaveProperty('error');
  });

  // T-422: the original's bitmap fonts only behind an explicit switch; off by default.
  test('parity draws the original glyphs only with --original-glyphs', () => {
    expect(parseArgs(['parity', 'a', 'ref.png'])).toMatchObject({
      glyphs: false
    });
    expect(
      parseArgs(['parity', 'a', 'ref.png', '--original-glyphs'])
    ).toMatchObject({ glyphs: true, kind: 'parity' });
  });

  // spec: docs/specs/ui/storybook.md#original-glyphs
  // T-424: the glyphs come from a released assets root, `work/cdn/assets` unless `--assets` names another.
  test('--original-glyphs reads a released assets root, --assets overrides it', () => {
    expect(
      parseArgs(['parity', 'a', 'ref.png', '--original-glyphs'])
    ).toMatchObject({ assets: RELEASE_SOURCE });
    expect(
      parseArgs([
        'parity',
        'a',
        'ref.png',
        '--original-glyphs',
        '--assets',
        'work/t-424/cdn/assets'
      ])
    ).toMatchObject({ assets: 'work/t-424/cdn/assets', glyphs: true });
    expect(parseArgs(['parity', 'a', 'ref.png', '--assets'])).toHaveProperty(
      'error'
    );
  });

  test('bad input is an error, never a run', () => {
    expect(parseArgs(['bless', 'extra'])).toHaveProperty('error');
    expect(parseArgs(['parity', 'one'])).toHaveProperty('error');
    expect(parseArgs(['--timeout', '-1'])).toHaveProperty('error');
    expect(parseArgs(['--adapter', '../x'])).toHaveProperty('error');
    expect(parseArgs(['--what'])).toHaveProperty('error');
    expect(parseArgs(['shoot'])).toHaveProperty('error');
  });
});

describe('storiesToShoot', () => {
  const index = {
    entries: {
      'a--docs': { id: 'a--docs', type: 'docs' },
      'a--one': { id: 'a--one', type: 'story' },
      'b--one': { id: 'b--one', tags: ['story'], type: 'story' },
      'b--two': { id: 'b--two', tags: ['no-snapshot'], type: 'story' }
    }
  };

  test('stories only, sorted, minus no-snapshot, filtered by --only', () => {
    expect(storiesToShoot(index, undefined)).toEqual(['a--one', 'b--one']);
    expect(storiesToShoot(index, 'b-')).toEqual(['b--one']);
  });
});

describe('adapterKey', () => {
  test('SwiftShader, a real adapter, and none', () => {
    expect(adapterKey('google/swiftshader/ (fallback)')).toBe('swiftshader');
    expect(adapterKey('nvidia/ampere//')).toBe('nvidia-ampere');
    expect(adapterKey('none')).toBe('unknown');
    expect(adapterKey('no-webgpu (insecure origin)')).toBe('unknown');
  });
});

describe('paths and URLs', () => {
  test('baselines per adapter under work/storybook', () => {
    const paths = snapshotPaths('/repo/', 'nvidia-ampere');
    expect(paths.baseline('blocks-bar--top')).toBe(
      '/repo/work/storybook/baselines/nvidia-ampere/blocks-bar--top.png'
    );
    expect(paths.shot('blocks-bar--top')).toBe(
      '/repo/work/storybook/latest/nvidia-ampere/blocks-bar--top.png'
    );
  });

  test('a story alone in the preview frame', () => {
    expect(storyUrl('http://127.0.0.1:1', 'blocks-bar--top')).toBe(
      'http://127.0.0.1:1/iframe.html?id=blocks-bar--top&viewMode=story'
    );
    expect(
      storyUrl('http://127.0.0.1:1', 'hud-score--totals', 'glyphs:original')
    ).toBe(
      'http://127.0.0.1:1/iframe.html?id=hud-score--totals&viewMode=story&globals=glyphs:original'
    );
  });
});

// spec: docs/specs/ui/storybook.md#original-glyphs
describe('newestGlyphRelease', () => {
  test('takes the newest dated version by its numbers among those holding the glyph atlas', () => {
    const versions = [
      '2026-11-9-23.0.0',
      '2026-11-20-8.17.45',
      '2026-11-20-10.1.2',
      'dev',
      'notes'
    ];
    expect(newestGlyphRelease(versions, () => true)).toBe('2026-11-20-10.1.2');
    expect(
      newestGlyphRelease(versions, (version) => version !== '2026-11-20-10.1.2')
    ).toBe('2026-11-20-8.17.45');
    expect(newestGlyphRelease(['dev'], () => true)).toBeUndefined();
  });
});
