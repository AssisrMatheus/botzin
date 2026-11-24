// spec: docs/specs/ui/classic-menu.md#control-layout
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { createSignal, untrack } from 'solid-js';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { type MenuLayouts } from './layout.ts';
import { type MenuBindings, MenuControls } from './MenuControls.tsx';

const layouts: MenuLayouts = {
  'test.gui': [
    {
      fields: {
        extent: '673 14',
        maxLength: '255',
        position: '21 571',
        profile: 'GuiBotzin01EditTextProfile'
      },
      line: 1,
      name: 'ServerLobbyChatEdit',
      parent: null,
      type: 'GuiTextEditCtrl'
    },
    {
      fields: {
        extent: '173 16',
        maxLength: '20',
        position: '80 60',
        profile: 'GuiBotzin02EditTextProfile'
      },
      line: 2,
      name: 'FindNick',
      parent: null,
      type: 'GuiTextEditCtrl'
    },
    {
      fields: {
        extent: '234 26',
        maxLength: '15',
        password: '1',
        position: '133 83',
        profile: 'GuiBotzin02eTextProfile'
      },
      line: 3,
      name: 'txtgamepass',
      parent: null,
      type: 'GuiTextEditCtrl'
    }
  ]
};

test('MenuControls renders original GuiTextEditCtrl profiles with TextField, Enter submit, disabled state and EN/PT labels', async () => {
  const user = setupUser();
  const [values, setValues] = createSignal<Record<string, string>>({});
  const activated: string[] = [];
  const bindings: MenuBindings = {
    /** Records Enter activations on edit controls. */
    activate: (control) => {
      activated.push(control.name);
    },
    /** Disables the password field to verify disabled semantics. */
    active: (control) => control.name !== 'txtgamepass',
    /** Stores typed text by control name. */
    change: (name, value) => {
      setValues((prev) => ({ ...prev, [name]: value }));
    },
    /** No checkable controls in this fixture. */
    checked: () => false,
    /** No shell-supplied contents in this fixture. */
    content: () => null,
    /** Shows all fixture controls. */
    shown: () => true,
    /** Reads the controlled value of each edit field. */
    text: (control) => values()[control.name] ?? ''
  };

  const view = render(() => (
    <MenuControls
      artRoot="/menu"
      bindings={bindings}
      file="test.gui"
      layouts={layouts}
    />
  ));
  try {
    const chat = view.getByRole('textbox', { name: 'Chat' });
    const nick = view.getByRole('textbox', { name: 'Nickname' });
    const pass = view.getByLabelText('Password');
    expect(chat).toHaveAttribute('data-slot', 'input');
    expect(chat).toHaveClass('typo-motd');
    expect(nick).toHaveClass('typo-menu-value');
    expect(pass).toHaveClass('typo-menu-value-lg');
    expect(pass).toHaveAttribute('type', 'password');
    expect(pass).toBeDisabled();
    expect(pass).toHaveAttribute('data-disabled', '');

    await user.type(chat, 'gg{Enter}');
    flush();
    expect(untrack(values).ServerLobbyChatEdit).toBe('gg');
    expect(activated).toEqual(['ServerLobbyChatEdit']);

    await user.type(nick, 'Alice');
    flush();
    expect(untrack(values).FindNick).toBe('Alice');
  } finally {
    view.unmount();
  }

  void setLocale('pt-BR', { reload: false });
  const ptView = render(() => (
    <MenuControls
      artRoot="/menu"
      bindings={bindings}
      file="test.gui"
      layouts={layouts}
    />
  ));
  try {
    expect(
      ptView.getByRole('textbox', { name: 'Apelido' })
    ).toBeInTheDocument();
    expect(ptView.getByLabelText('Senha')).toBeInTheDocument();
  } finally {
    ptView.unmount();
    void setLocale('en', { reload: false });
  }
});
