// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyCustomizationDialog } from '@botzin/ui/lobby/customization-dialog';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    bots: [
      { id: 'babyboy', label: 'G1 Babyboy', subtitle: 'Balanced' },
      { id: 'titan', label: 'G2 Titan', subtitle: 'Heavy' },
      { id: 'spark', label: 'G2 Spark', subtitle: 'Agile' }
    ],
    idles: [
      { id: 'ready', label: 'Combat Ready' },
      { id: 'salute', label: 'Salute' },
      { id: 'taunt', label: 'Victory' }
    ],
    nickname: 'AceBot',
    /** No-op story callback. */
    onNicknameChange: () => undefined,
    open: true,
    value: {
      botId: 'babyboy',
      idleId: 'ready',
      weaponId: 'single-cannon'
    },
    weapons: [
      { id: 'single-cannon', label: 'G1 Single Cannon' },
      { id: 'rocket', label: 'G1 Rocket Launcher' },
      { id: 'sniper', label: 'G1 Sniper Rifle' }
    ]
  },
  component: LobbyCustomizationDialog,
  /** Draws the bot customization dialog. */
  render: (args) => <LobbyCustomizationDialog {...args} />,
  title: 'Lobby/LobbyCustomizationDialog'
});

/** Open dialog with nickname, bot, idle pose, and showcase weapon selectors. */
export const Open = meta.story({});
