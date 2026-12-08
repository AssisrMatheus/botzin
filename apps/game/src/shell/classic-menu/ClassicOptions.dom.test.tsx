// spec: docs/specs/ui/classic-menu.md#control-layout
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  selectBackend,
  setRendererPreference
} from '../../engine/backends/backend.ts';
import {
  loadPlayerGraphics,
  readTextureQuality,
  setDebugTextureQuality
} from '../../engine/player-graphics.ts';
import { ClassicOptions } from './ClassicOptions.tsx';
import { type MenuLayouts } from './layout.ts';
import { type MenuBindings } from './MenuControls.tsx';
import {
  optionLeverGroups,
  optionsClassicOnly,
  setOptionLever
} from './option-levers.ts';

const layouts = {
  'optionsMenuGui.gui': [
    {
      fields: { extent: '20 20', position: '404 442' },
      line: 1,
      name: 'tickv',
      parent: null,
      type: 'GuiCheckBoxCtrl'
    },
    {
      fields: { extent: '67 19', position: '630 569' },
      line: 2,
      name: 'Back',
      parent: null,
      type: 'GuiBitmapButtonCtrl'
    }
  ]
} satisfies MenuLayouts;

const bindings = {
  /** The original controls can still invoke their usual actions. */
  activate: () => undefined,
  /** The original hardware settings are available in this fixture. */
  active: () => true,
  /** This fixture has no editable original text fields. */
  change: () => undefined,
  /** The fixture starts without fullscreen. */
  checked: () => false,
  /** The fixture has no shell-supplied control contents. */
  content: () => null,
  /** Both native controls belong to the original options view. */
  shown: () => true,
  /** The two fixture controls do not use dynamic text. */
  text: () => ''
} satisfies MenuBindings;

test('switches between original controls and grouped levers, and refreshes all four field types after writes', async () => {
  const user = setupUser();
  const [tab, setTab] = createSignal(0);
  let scale = 1;
  let shadows = false;
  let tier = 'low';
  let tint = '#aabbcc';
  /** Mimics a deferred registry write that may reject or change another lever. */
  const writeLever: Parameters<typeof ClassicOptions>[0]['writeLever'] = async (
    id,
    value
  ) => {
    await Promise.resolve();
    if (id === 'scale' && typeof value === 'number') {
      if (value === 3) return false;
      scale = value;
      tier = 'high';
    }
    if (id === 'shadows' && typeof value === 'boolean') shadows = value;
    if (id === 'tier' && typeof value === 'string') tier = value;
    if (id === 'tint' && typeof value === 'string') tint = value;
    return true;
  };
  const view = render(() => (
    <ClassicOptions
      onResults={() => undefined}
      artRoot="/menu"
      bindings={bindings}
      layouts={layouts}
      tab={tab()}
      readLevers={(selected) =>
        selected === 0
          ? [
              {
                controls: [
                  {
                    id: 'scale',
                    kind: 'number',
                    label: 'Scale',
                    max: 4,
                    min: 0.5,
                    step: 0.5,
                    value: scale
                  },
                  {
                    id: 'shadows',
                    kind: 'boolean',
                    label: 'Shadows',
                    value: shadows
                  },
                  {
                    choices: ['low', 'high'],
                    id: 'tier',
                    kind: 'enum',
                    label: 'Quality',
                    value: tier
                  },
                  { id: 'tint', kind: 'color', label: 'Tint', value: tint }
                ],
                name: 'Graphics'
              }
            ]
          : []
      }
      writeLever={writeLever}
    />
  ));

  try {
    const more = view.getByRole('button', { name: 'More settings' });
    expect(
      view.getByRole('checkbox', { name: 'Settings' })
    ).toBeInTheDocument();
    more.focus();
    await user.keyboard('{Enter}');
    expect(more).toHaveAttribute('aria-pressed', 'true');
    expect(view.queryByRole('checkbox', { name: 'Settings' })).toBeNull();
    expect(view.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    const region = view.getByRole('region', { name: 'More settings' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(view.getByRole('group', { name: 'Graphics' })).toBeInTheDocument();
    await user.tab();
    expect(document.activeElement).toBe(region);
    await user.tab();
    const number = view.getByRole('slider', { name: 'Scale' });
    expect(document.activeElement).toBe(number);
    if (!(number instanceof HTMLInputElement))
      throw new Error('Missing number input');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(number.value).toBe('2');
    expect(document.activeElement).toBe(number);
    const select = view.getByRole('combobox', { name: 'Quality' });
    expect(select).toHaveTextContent('High');
    await user.click(select);
    await user.click(view.getByRole('option', { name: /Low/u }));
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(tier).toBe('low');
    expect(select).toHaveTextContent('Low');
    const checkbox = view.getByRole('checkbox', { name: 'Shadows' });
    checkbox.focus();
    await user.keyboard(' ');
    expect(shadows).toBe(true);
    expect(checkbox).toBeChecked();
    const color = view.getByLabelText('Tint');
    if (!(color instanceof HTMLInputElement))
      throw new Error('Missing color input');
    color.value = '#112233';
    color.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(tint).toBe('#112233');
    expect(color.value).toBe(tint);

    number.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(view.container.querySelector('p[role=status]')).toBeInTheDocument();
    expect(number.value).toBe('2.5');
    setTab(1);
    flush();
    expect(view.queryByRole('button', { name: 'More settings' })).toBeNull();
    expect(
      view.getByRole('checkbox', { name: 'Settings' })
    ).toBeInTheDocument();
  } finally {
    view.unmount();
  }
});

test('names the settings view in Brazilian Portuguese', async () => {
  void setLocale('pt-BR', { reload: false });
  const user = setupUser();
  const view = render(() => (
    <ClassicOptions
      onResults={() => undefined}
      artRoot="/menu"
      bindings={bindings}
      layouts={layouts}
      tab={3}
      readLevers={() => [
        {
          controls: [
            {
              choices: ['low', 'high'],
              id: 'quality',
              kind: 'enum',
              label: 'Qualidade',
              value: 'high'
            }
          ],
          name: 'Câmera'
        }
      ]}
      writeLever={() => true}
    />
  ));
  try {
    await user.click(view.getByRole('button', { name: 'Mais configurações' }));
    expect(view.getByRole('group', { name: 'Câmera' })).toBeInTheDocument();
    const ptSelect = view.getByRole('combobox', { name: 'Qualidade' });
    expect(ptSelect).toHaveTextContent('Alta');
    await user.click(ptSelect);
    expect(view.getByRole('option', { name: /Alta/u })).toBeInTheDocument();
  } finally {
    view.unmount();
    void setLocale('en', { reload: false });
  }
});

// spec: docs/modern-rendering/quality-tiers.md#texture-quality
test('Video options expose localized Texture quality select in en and pt-BR and update readTextureQuality', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      /** Reads one stored key in this test's browser profile. */
      getItem: (key: string) => entries.get(key) ?? null,
      /** Writes one stored key in this test's browser profile. */
      setItem: (key: string, value: string) => entries.set(key, value)
    }
  });
  setDebugTextureQuality(undefined);
  loadPlayerGraphics();
  void setLocale('en', { reload: false });
  const user = setupUser();
  const view = render(() => (
    <ClassicOptions
      onResults={() => undefined}
      artRoot="/menu"
      bindings={bindings}
      layouts={layouts}
      tab={0}
      readLevers={optionLeverGroups}
      writeLever={setOptionLever}
    />
  ));
  try {
    await user.click(view.getByRole('button', { name: 'More settings' }));
    const select = view.getByRole('combobox', { name: 'Texture quality' });
    expect(select).toHaveTextContent('Classic');
    await user.click(select);
    expect(
      view
        .getAllByRole('option')
        .map((option) => option.textContent.replace(/✓/gu, '').trim())
    ).toEqual(['Classic', 'Low', 'Medium', 'High', 'Ultra']);
    await user.click(view.getByRole('option', { name: /Ultra/u }));
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(readTextureQuality()).toBe('ultra');
    expect(select).toHaveTextContent('Ultra');
  } finally {
    view.unmount();
  }

  void setLocale('pt-BR', { reload: false });
  const ptView = render(() => (
    <ClassicOptions
      onResults={() => undefined}
      artRoot="/menu"
      bindings={bindings}
      layouts={layouts}
      tab={0}
      readLevers={optionLeverGroups}
      writeLever={setOptionLever}
    />
  ));
  try {
    await user.click(
      ptView.getByRole('button', { name: 'Mais configurações' })
    );
    const ptSelect = ptView.getByRole('combobox', {
      name: 'Qualidade de texturas'
    });
    expect(ptSelect).toHaveTextContent('Ultra');
    await user.click(ptSelect);
    await user.click(ptView.getByRole('option', { name: /Alta/u }));
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(readTextureQuality()).toBe('high');
    expect(ptSelect).toHaveTextContent('Alta');
  } finally {
    ptView.unmount();
    setDebugTextureQuality(undefined);
    void setLocale('en', { reload: false });
    if (originalStorage === undefined) {
      Reflect.deleteProperty(globalThis, 'localStorage');
    } else {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    }
    loadPlayerGraphics();
  }
});

// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
test('on the WebGL 2 fallback the Video options say graphics run in Classic and offer only the texture look settings', async () => {
  const getContext = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext'
  );
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    /** A browser that has WebGL 2: the probe gets a context. */
    value: (kind: string) =>
      kind === 'webgl2'
        ? {
            /** No extension to lose the scratch context with. */
            getExtension: () => null
          }
        : null
  });
  setRendererPreference('webgl2');
  void setLocale('en', { reload: false });

  expect(await selectBackend()).toBe('webgl2');
  expect(optionsClassicOnly()).toBe(true);

  const user = setupUser();
  const view = render(() => (
    <ClassicOptions
      onResults={() => undefined}
      artRoot="/menu"
      bindings={bindings}
      classicOnly={optionsClassicOnly()}
      layouts={layouts}
      tab={0}
      readLevers={optionLeverGroups}
      writeLever={setOptionLever}
    />
  ));

  try {
    await user.click(view.getByRole('button', { name: 'More settings' }));
    expect(
      view.getByText('This browser has no WebGPU, so graphics run in Classic.')
    ).toHaveAttribute('role', 'status');
    // Textures pick files and filters, not renderer features: they stay selectable.
    expect(
      view.getByRole('combobox', { name: 'Texture quality' })
    ).toBeInTheDocument();
    expect(view.queryByRole('combobox', { name: 'Shadow quality' })).toBeNull();
    // The player's comfort settings stay.
    expect(view.getAllByText('Limit fps').length).toBeGreaterThan(0);
    expect(view.getByRole('button', { name: 'Run benchmark' })).toBeEnabled();
    // Everything is Classic already: a button that changes nothing is not drawn.
    expect(view.queryByRole('button', { name: 'Classic settings' })).toBeNull();
  } finally {
    view.unmount();
    setRendererPreference('auto');
    if (getContext === undefined) {
      Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
    } else {
      Object.defineProperty(
        HTMLCanvasElement.prototype,
        'getContext',
        getContext
      );
    }
  }

  expect(optionsClassicOnly()).toBe(false);
});
