import { RoomCard, type RoomCardProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    art: {
      down: new URL(
        '../../../../../../originals/game/lang/en-us/base/client/ui/menu/serverlist/bs01_d.png',
        import.meta.url
      ).href,
      hover: new URL(
        '../../../../../../originals/game/lang/en-us/base/client/ui/menu/serverlist/bs01_h.png',
        import.meta.url
      ).href,
      lock: new URL(
        '../../../../../../originals/game/base/client/ui/menu/serverlist/lock_n.png',
        import.meta.url
      ).href,
      normal: new URL(
        '../../../../../../originals/game/lang/en-us/base/client/ui/menu/serverlist/bs01_n.png',
        import.meta.url
      ).href
    },
    bots: 1,
    count: 1,
    map: 'Brave River',
    name: 'Training room',
    preview: new URL(
      '../../../../../../originals/game/base/data/missions/world_1_sl.png',
      import.meta.url
    ).href,
    turnSeconds: 15
  } as const,
  component: RoomCard,
  /** The original channel reserves a fixed slot for the portrait. */
  render: (args: RoomCardProps) => <RoomCard {...args} />,
  title: 'Blocks/RoomCard'
});
/** Default presentation. */
export const Default = meta.story({});
/** An alternative state of the same control. */
export const Sandbox = meta.story({
  args: { modeLabel: 'Sandbox mode', sandboxLabel: 'Sandbox', selected: true }
});
