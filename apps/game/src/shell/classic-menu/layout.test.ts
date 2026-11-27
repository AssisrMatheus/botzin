// spec: docs/specs/ui/classic-menu.md#control-layout
import { expect, test } from 'bun:test';

import { placeMenuControls } from './layout.ts';

test('main menu panel positions are relative to the backdrop and retain declaration order', () => {
  const placed = placeMenuControls(
    {
      menu: [
        {
          fields: { extent: '800 442', position: '0 158' },
          line: 11,
          name: '',
          parent: null,
          type: 'GuiBitmapCtrl'
        },
        {
          fields: { extent: '191 422', position: '18 8' },
          line: 23,
          name: '',
          parent: 0,
          type: 'GuiBitmapButtonCtrl'
        }
      ]
    },
    'menu'
  );
  expect(placed[1]).toMatchObject({
    height: 422,
    left: 18,
    top: 166,
    visible: true,
    width: 191
  });
});

test('both localized bot selectors clear the painted Avatar heading and leave the bot name between the arrows', () => {
  const file = 'gameLobbyGui.gui';
  const layout = {
    [file]: [
      {
        fields: { extent: '15 15', position: '65 170' },
        line: 137,
        name: 'GameLobbyBotDec',
        parent: null,
        type: 'GuiBitmapButtonCtrl'
      },
      {
        fields: { extent: '100 14', position: '86 171' },
        line: 171,
        name: 'GameLobbyBotName',
        parent: null,
        type: 'GuiTextCtrl'
      },
      {
        fields: { extent: '15 15', position: '193 170' },
        line: 154,
        name: 'GameLobbyBotInc',
        parent: null,
        type: 'GuiBitmapButtonCtrl'
      }
    ]
  };
  for (const portuguese of [true, false]) {
    const [left, label, right] = placeMenuControls(layout, file, portuguese);
    if (!left || !label || !right) throw new Error('Missing bot selector');
    expect(left.left).toBeGreaterThanOrEqual(portuguese ? 108 : 59);
    expect(left.left + left.width).toBeLessThanOrEqual(label.left);
    expect(label.left + label.width).toBeLessThanOrEqual(right.left);
  }
});

test('the Add Friend close X sits inside its panel, not at the original 380 5 past the 284-wide art', () => {
  const file = 'findContactsDlg.gui';
  const placed = placeMenuControls(
    {
      [file]: [
        {
          fields: { extent: '284 297', position: '258 151' },
          line: 22,
          name: '',
          parent: null,
          type: 'GuiChunkedBitmapCtrl'
        },
        {
          fields: {
            bitmap: './menu/buddylist/b03',
            extent: '15 15',
            position: '380 5'
          },
          line: 113,
          name: '',
          parent: 0,
          type: 'GuiBitmapButtonCtrl'
        }
      ]
    },
    file
  );
  expect(placed[1]).toMatchObject({ left: 258 + 264, top: 156 });
});
