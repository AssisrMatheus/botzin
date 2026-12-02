// spec: docs/specs/ui/classic-menu.md#control-layout
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { RoomShareButton } from '@botzin/ui/menu/room';
import { expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { type MenuControl, type MenuLayouts } from './layout.ts';
import { type MenuBindings, MenuControls } from './MenuControls.tsx';

// The original declarations these fixtures copy: optionsMenuGui.gui:274 (tickv), gameLobbyGui.gui:480 (GameLobbyWind),
// loginGui.gui:187, and the `options/dec` and `inc` arrows of gameLobbyGui.gui:152 and :169.
const layouts: MenuLayouts = {
  'test.gui': [
    {
      fields: {
        extent: '20 20',
        position: '404 214',
        profile: 'GuiGLCheckBoxProfile'
      },
      line: 274,
      name: 'tickv',
      parent: null,
      type: 'GuiCheckBoxCtrl'
    },
    {
      fields: {
        extent: '15 15',
        position: '93 410',
        profile: 'GuiGLCheckBoxLobbyProfile'
      },
      line: 480,
      name: 'GameLobbyWind',
      parent: null,
      type: 'GuiCheckBoxCtrl'
    },
    {
      fields: {
        extent: '20 20',
        position: '525 443',
        profile: 'GuiGLCheckBoxWhiteProfile'
      },
      line: 187,
      name: '',
      parent: null,
      type: 'GuiCheckBoxCtrl'
    },
    {
      fields: {
        bitmap: './menu/options/dec',
        extent: '15 15',
        position: '20 100'
      },
      line: 152,
      name: '',
      parent: null,
      type: 'GuiBitmapButtonCtrl'
    },
    {
      fields: {
        bitmap: './menu/options/inc',
        buttonType: 'ToggleButton',
        extent: '15 15',
        position: '60 100'
      },
      line: 169,
      name: '',
      parent: null,
      type: 'GuiBitmapButtonCtrl'
    },
    {
      fields: {
        bitmap: './menu/buddylist/b03',
        extent: '15 15',
        position: '380 5'
      },
      line: 108,
      name: '',
      parent: null,
      type: 'GuiBitmapButtonCtrl'
    }
  ]
};

/**
 * Bindings that record activations, with the wind box on and inactive and the decrease arrow inactive.
 * @param activated the list each activation is pushed to
 * @returns the bindings
 */
const bindingsFor = (activated: string[]): MenuBindings => ({
  /** Records which control the user acted on. */
  activate: (control) => {
    activated.push(control.id);
  },
  /** The wind box and the decrease arrow are inactive, as for a room guest. */
  active: (control) => control.line !== 480 && control.line !== 152,
  /** No text fields here. */
  change: () => undefined,
  /** Wind is on; the increase toggle is on; everything else is off. */
  checked: (control: MenuControl) =>
    control.line === 480 || control.line === 169,
  /** No shell contents. */
  content: () => null,
  /** Every fixture control shows. */
  shown: () => true,
  /** No dynamic text. */
  text: () => ''
});

test('original check boxes become Checkbox in their profile tone, keeping value, inactive state and activation', async () => {
  void setLocale('en', { reload: false });
  const activated: string[] = [];
  const view = render(() => (
    <MenuControls
      artRoot="/art"
      bindings={bindingsFor(activated)}
      file="test.gui"
      layouts={layouts}
    />
  ));
  try {
    const [options, login] = view.getAllByRole('checkbox', {
      name: 'Settings'
    });
    const wind = view.getByRole('checkbox', { name: 'Wind' });
    expect(options?.querySelector('svg')?.getAttribute('viewBox')).toBe(
      '0 0 20 20'
    );
    expect(wind.querySelector('svg')?.getAttribute('viewBox')).toBe(
      '0 0 15 15'
    );
    expect(login?.parentElement).toHaveClass('text-game-fg-inverse');
    expect(wind).toHaveAttribute('aria-checked', 'true');
    expect(wind).toBeDisabled();
    expect(options).toHaveAttribute('aria-checked', 'false');
    expect(
      view.container.querySelector('input[type="checkbox"].classic-check')
    ).toBeNull();
    if (options === undefined) throw new Error('Missing tickv');
    await setupUser().click(options);
    await setupUser().click(wind);
    expect(activated).toEqual(['test.gui:274']);
  } finally {
    view.unmount();
  }
});

test('step arrows and the dialog X keep their art, accessible names and actions in both locales', async () => {
  for (const [locale, decrease, increase, closeLabel] of [
    ['en', 'Decrease', 'Increase', 'Close'],
    ['pt-BR', 'Diminuir', 'Aumentar', 'Fechar']
  ] as const) {
    void setLocale(locale, { reload: false });
    const activated: string[] = [];
    const view = render(() => (
      <MenuControls
        artRoot="/art"
        bindings={bindingsFor(activated)}
        file="test.gui"
        layouts={layouts}
      />
    ));
    try {
      const dec = view.getByRole('button', { name: decrease });
      const inc = view.getByRole('button', { name: increase });
      expect(dec).toHaveAttribute('data-direction', 'left');
      expect(dec).toHaveAttribute('data-menu-art', 'options/dec');
      expect(dec).toBeDisabled();
      expect(dec).not.toHaveAttribute('aria-pressed');
      expect(inc).toHaveAttribute('data-direction', 'right');
      expect(inc).toHaveAttribute('aria-pressed', 'true');
      expect(inc.textContent).toBe('');
      expect(inc.querySelector('polygon')).not.toBeNull();
      await setupUser().click(dec);
      await setupUser().click(inc);
      const close = view.getByRole('button', { name: closeLabel });
      expect(close.textContent).toBe('');
      expect(close).toHaveAttribute('data-direction', 'close');
      await setupUser().click(close);
      expect(activated).toEqual(['test.gui:169', 'test.gui:108']);
    } finally {
      view.unmount();
    }
  }
  void setLocale('en', { reload: false });
});

test('toggle buttons update aria-pressed without remounting or losing focus', () => {
  void setLocale('en', { reload: false });
  const [pressed, setPressed] = createSignal(false);
  const toggleLayout: MenuLayouts = {
    'toggle.gui': [
      {
        fields: {
          bitmap: './menu/lobby/b04',
          buttonType: 'ToggleButton',
          extent: '72 22',
          position: '0 0'
        },
        line: 107,
        name: 'GameLobbyReady',
        parent: null,
        type: 'GuiBitmapButtonCtrl'
      },
      {
        fields: {
          bitmap: './menu/options/inc',
          buttonType: 'ToggleButton',
          extent: '15 15',
          position: '80 0'
        },
        line: 169,
        name: 'ToggleArrow',
        parent: null,
        type: 'GuiBitmapButtonCtrl'
      }
    ]
  };
  const bindings: MenuBindings = {
    /** Unused in this reactivity check. */
    activate: () => undefined,
    /** Both controls stay active across pressed toggles. */
    active: () => true,
    /** No text fields here. */
    change: () => undefined,
    /** Drives both toggle buttons from a reactive signal. */
    checked: () => pressed(),
    /** No shell contents. */
    content: () => null,
    /** Every fixture control shows. */
    shown: () => true,
    /** No dynamic text. */
    text: () => ''
  };
  const view = render(() => (
    <MenuControls
      artRoot="/art"
      bindings={bindings}
      file="toggle.gui"
      layouts={toggleLayout}
    />
  ));
  try {
    const ready = view.getByRole('button', { name: 'Ready' });
    const arrow = view.getByRole('button', { name: 'Increase' });
    ready.focus();
    expect(document.activeElement).toBe(ready);
    expect(ready).toHaveAttribute('aria-pressed', 'false');
    expect(arrow).toHaveAttribute('aria-pressed', 'false');

    setPressed(true);
    flush();

    expect(view.getByRole('button', { name: 'Ready' })).toBe(ready);
    expect(view.getByRole('button', { name: 'Increase' })).toBe(arrow);
    expect(document.activeElement).toBe(ready);
    expect(ready).toHaveAttribute('aria-pressed', 'true');
    expect(arrow).toHaveAttribute('aria-pressed', 'true');

    setPressed(false);
    flush();

    expect(view.getByRole('button', { name: 'Ready' })).toBe(ready);
    expect(document.activeElement).toBe(ready);
    expect(ready).toHaveAttribute('aria-pressed', 'false');
  } finally {
    view.unmount();
  }
});

test('room title keeps the Share action adjacent as the name changes', () => {
  const [name, setName] = createSignal('Room');
  const view = render(() => (
    <MenuControls
      artRoot="/art"
      bindings={{
        ...bindingsFor([]),
        /** Renders the room action beside its name. */
        roomShare: () => (
          <RoomShareButton label="Share" onClick={() => undefined} />
        ),
        text: name
      }}
      file="room.gui"
      layouts={{
        'room.gui': [
          {
            fields: {
              extent: '360 18',
              position: '400 166',
              profile: 'GuiBotzin02nameTextProfile'
            },
            line: 1,
            name: 'GameLobbyServerName',
            parent: null,
            type: 'GuiTextCtrl'
          }
        ]
      }}
    />
  ));
  try {
    const title = view.getByText('Room');
    const button = view.getByRole('button', { name: 'Share' });
    expect(title.nextElementSibling).toBe(button);
    expect(title.parentElement).toHaveClass('flex', 'items-center');
    expect(title).toHaveClass('w-auto', 'min-w-0', 'truncate');
    expect(button).toHaveClass('shrink-0', 'py-2');
    setName('A much longer room name');
    flush();
    expect(title.textContent).toBe('A much longer room name');
    expect(title.nextElementSibling).toBe(button);
  } finally {
    view.unmount();
  }
});
