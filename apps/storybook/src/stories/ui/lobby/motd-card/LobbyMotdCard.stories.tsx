// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyMotdCard } from '@botzin/ui/lobby/motd-card';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    motd: {
      body: 'Season 1 ranked ladders are open. New maps rotate every Friday.',
      title: 'Season 1'
    }
  },
  component: LobbyMotdCard,
  /** Draws the upper-left MOTD bulletin card. */
  render: (args) => <LobbyMotdCard {...args} />,
  title: 'Lobby/LobbyMotdCard'
});

/** Default bulletin card shown in the upper-left corner of the landing overlay. */
export const Default = meta.story({});

/** Bulletin card with a dismiss button wired to the container. */
export const Dismissible = meta.story({
  args: {
    /** No-op story callback. */
    onDismiss: () => undefined
  }
});
