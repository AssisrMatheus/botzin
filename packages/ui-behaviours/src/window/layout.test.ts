// spec: docs/specs/ui/behaviours.md#windows
import { describe, expect, test } from 'bun:test';

import { layerTarget, type Placement } from '../anchor/model.ts';
import { windowAttrs } from './attrs.ts';
import { nudgeOf, nudgePlacement } from './keyboard.ts';
import {
  windowEntry,
  type WindowLayout,
  windowLayoutReducer
} from './layout.ts';
import {
  parsePlacement,
  parseWindowLayout,
  serializeWindowLayout,
  windowLayoutVersion
} from './persist.ts';
import { isTop, pushTop, raise, removeFromStack, zIndexOf } from './z-order.ts';

const onLayer: Placement = {
  offset: [8, 8],
  selfSite: 'top-left',
  target: layerTarget,
  targetSite: 'top-left'
};
/** A placement under another window. */
const under = (id: string): Placement => ({
  offset: [0, 4],
  selfSite: 'top-left',
  target: { id, kind: 'element' },
  targetSite: 'bottom-left'
});

const layout: WindowLayout = {
  stack: ['chat', 'score'],
  windows: {
    chat: windowEntry(onLayer),
    score: windowEntry(under('chat')),
    timer: windowEntry(onLayer)
  }
};

describe('z-order and focus', () => {
  test('raise moves an open id to the top and leaves the rest in order', () => {
    expect(raise(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a']);
  });

  test('raising the top or a closed id returns the same stack', () => {
    const stack = ['a', 'b'];
    expect(raise(stack, 'b')).toBe(stack);
    expect(raise(stack, 'z')).toBe(stack);
  });

  test('pushTop opens on top; removeFromStack closes', () => {
    expect(pushTop(['a'], 'b')).toEqual(['a', 'b']);
    expect(removeFromStack(['a', 'b'], 'a')).toEqual(['b']);
  });

  test('z-index follows the stack from the base; closed has none', () => {
    expect(zIndexOf(['a', 'b', 'c'], 'a')).toBe(1);
    expect(zIndexOf(['a', 'b', 'c'], 'c', 10)).toBe(12);
    expect(zIndexOf(['a'], 'z')).toBeUndefined();
    expect(isTop(['a', 'b'], 'b')).toBe(true);
  });

  test('focus raises without touching placements', () => {
    const next = windowLayoutReducer(layout, { id: 'chat', type: 'focus' });
    expect(next.stack).toEqual(['score', 'chat']);
    expect(next.windows).toBe(layout.windows);
    expect(windowLayoutReducer(layout, { id: 'score', type: 'focus' })).toBe(
      layout
    );
  });
});

describe('the window reducer', () => {
  test('open puts a remembered window on top, or creates one from the given entry', () => {
    expect(
      windowLayoutReducer(layout, { id: 'timer', type: 'open' }).stack
    ).toEqual(['chat', 'score', 'timer']);
    const created = windowLayoutReducer(layout, {
      entry: windowEntry(onLayer),
      id: 'map',
      type: 'open'
    });
    expect(created.stack.at(-1)).toBe('map');
    expect(created.windows.map?.placement).toBe(onLayer);
    expect(windowLayoutReducer(layout, { id: 'map', type: 'open' })).toBe(
      layout
    );
  });

  test('place commits a placement; a locked window refuses it', () => {
    const moved: Placement = { ...onLayer, offset: [40, 40] };
    expect(
      windowLayoutReducer(layout, {
        id: 'chat',
        placement: moved,
        type: 'place'
      }).windows.chat?.placement
    ).toBe(moved);
    const locked = windowLayoutReducer(layout, {
      id: 'chat',
      locked: true,
      type: 'lock'
    });
    expect(
      windowLayoutReducer(locked, {
        id: 'chat',
        placement: moved,
        type: 'place'
      })
    ).toBe(locked);
  });

  test('place refuses a dangling target and a cycle', () => {
    expect(
      windowLayoutReducer(layout, {
        id: 'chat',
        placement: under('ghost'),
        type: 'place'
      })
    ).toBe(layout);
    expect(
      windowLayoutReducer(layout, {
        id: 'chat',
        placement: under('score'),
        type: 'place'
      })
    ).toBe(layout);
    expect(
      windowLayoutReducer(layout, {
        id: 'chat',
        placement: under('chat'),
        type: 'place'
      })
    ).toBe(layout);
  });

  test('lock changes only the flag', () => {
    const locked = windowLayoutReducer(layout, {
      id: 'chat',
      locked: true,
      type: 'lock'
    });
    expect(locked.windows.chat).toEqual({
      ...windowEntry(onLayer),
      locked: true
    });
    expect(locked.stack).toBe(layout.stack);
    expect(
      windowLayoutReducer(locked, { id: 'chat', locked: true, type: 'lock' })
    ).toBe(locked);
  });

  test('collapse toggles and takes the placement that keeps the handle still', () => {
    const top: Placement = { ...onLayer, offset: [8, 0] };
    const collapsed = windowLayoutReducer(layout, {
      id: 'chat',
      placement: top,
      type: 'collapse'
    });
    expect(collapsed.windows.chat).toEqual({
      collapsed: true,
      locked: false,
      placement: top
    });
  });

  test('close leaves the stack and rewrites the reified children', () => {
    const reified: Placement = { ...onLayer, offset: [8, 112] };
    const closed = windowLayoutReducer(layout, {
      id: 'chat',
      reifiedChildren: { score: reified },
      type: 'close'
    });
    expect(closed.stack).toEqual(['score']);
    expect(closed.windows.score?.placement).toBe(reified);
    expect(
      windowLayoutReducer(closed, {
        id: 'chat',
        reifiedChildren: {},
        type: 'close'
      })
    ).toBe(closed);
  });

  test('hydrate replaces the layout', () => {
    expect(
      windowLayoutReducer(layout, {
        layout: { stack: [], windows: {} },
        type: 'hydrate'
      })
    ).toEqual({ stack: [], windows: {} });
  });
});

describe('frame attributes', () => {
  test('a window renders its state as data attributes and its geometry as custom properties', () => {
    const attrs = windowAttrs(layout, 'score');
    expect(attrs?.['data-window']).toBe('score');
    expect(attrs?.['data-top']).toBe('');
    expect(attrs?.['data-locked']).toBeUndefined();
    expect(attrs?.style['--window-z']).toBe('2');
    expect(attrs?.style['--anchor-name']).toBe('--anchor-score');
    expect(attrs?.style['--anchor-inset-top']).toBe(
      'calc(anchor(--anchor-chat bottom, 0px) + 4px)'
    );
  });

  test('a closed window has no z-index; an unknown one has no attributes', () => {
    expect(windowAttrs(layout, 'timer')?.style).not.toHaveProperty(
      '--window-z'
    );
    expect(windowAttrs(layout, 'ghost')).toBeNull();
  });
});

describe('keyboard', () => {
  test('Arrow nudges one unit, Shift+Arrow ten; Alt and other keys are unbound', () => {
    expect(
      nudgeOf({ altKey: false, key: 'ArrowRight', shiftKey: false })
    ).toEqual([1, 0]);
    expect(nudgeOf({ altKey: false, key: 'ArrowUp', shiftKey: true })).toEqual([
      0, -10
    ]);
    expect(
      nudgeOf({ altKey: true, key: 'ArrowLeft', shiftKey: false })
    ).toBeNull();
    expect(nudgeOf({ altKey: false, key: 'a', shiftKey: false })).toBeNull();
  });

  test('a nudge moves only the offset, so a docked window slides along its dock', () => {
    const docked = under('chat');
    expect(nudgePlacement(docked, [-10, 0])).toEqual({
      ...docked,
      offset: [-10, 4]
    });
  });
});

describe('persistence', () => {
  const defaults = layout;

  test('a stored layout round-trips', () => {
    const stored = JSON.parse(
      JSON.stringify(serializeWindowLayout(layout))
    ) as unknown;
    expect(parseWindowLayout(stored, { defaults, maxOffset: 2000 })).toEqual(
      layout
    );
  });

  test('a wrong version or shape gives the defaults', () => {
    expect(
      parseWindowLayout(
        { ...serializeWindowLayout(layout), version: 99 },
        { defaults, maxOffset: 2000 }
      )
    ).toBe(defaults);
    expect(parseWindowLayout('nonsense', { defaults, maxOffset: 2000 })).toBe(
      defaults
    );
  });

  test('a malformed entry falls back per window and per field; unknown ids are dropped', () => {
    const parsed = parseWindowLayout(
      {
        stack: ['chat', 'chat', 'ghost', 7],
        version: windowLayoutVersion,
        windows: {
          chat: {
            collapsed: 'yes',
            locked: true,
            placement: {
              offset: [9000, -3],
              selfSite: 'top',
              target: { kind: 'layer' },
              targetSite: 'top'
            }
          },
          ghost: { collapsed: false, locked: false, placement: onLayer },
          score: { collapsed: true, placement: { offset: 'x' } }
        }
      },
      { defaults, maxOffset: 2000 }
    );
    expect(parsed.stack).toEqual(['chat']);
    expect(Object.keys(parsed.windows).sort()).toEqual([
      'chat',
      'score',
      'timer'
    ]);
    expect(parsed.windows.chat).toEqual({
      collapsed: false,
      locked: true,
      placement: {
        offset: [2000, -3],
        selfSite: 'top',
        target: layerTarget,
        targetSite: 'top'
      }
    });
    expect(parsed.windows.score).toEqual({
      collapsed: true,
      locked: false,
      placement: under('chat')
    });
  });

  test('a cyclic or dangling anchor is reset to its default', () => {
    const stored = serializeWindowLayout({
      stack: [],
      windows: {
        chat: windowEntry(under('score')),
        score: windowEntry(under('chat')),
        timer: windowEntry(under('ghost'))
      }
    });
    const parsed = parseWindowLayout(stored, { defaults, maxOffset: 2000 });
    expect(parsed.windows.chat?.placement).toEqual(onLayer);
    expect(parsed.windows.score?.placement).toEqual(under('chat'));
    expect(parsed.windows.timer?.placement).toEqual(onLayer);
  });

  test('parsePlacement rejects unknown sites and targets', () => {
    expect(parsePlacement({ ...onLayer, selfSite: 'middle' }, 100)).toBeNull();
    expect(
      parsePlacement({ ...onLayer, target: { id: '', kind: 'element' } }, 100)
    ).toBeNull();
    expect(parsePlacement(onLayer, 100)).toEqual(onLayer);
  });
});
