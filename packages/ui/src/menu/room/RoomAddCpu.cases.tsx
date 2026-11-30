import { roomCardArt } from './room-fixtures.ts';
import { RoomAddCpu } from './RoomAddCpu.tsx';
export default {
  /** The card with the three difficulties. */
  initial: () => (
    <RoomAddCpu
      cardArtSrc={roomCardArt}
      label="Add CPU"
      onSelect={() => undefined}
      options={[
        { label: 'Novice', value: 'novice' },
        { label: 'Advanced', value: 'advanced' },
        { label: 'Pro', value: 'pro' }
      ]}
    />
  ),
  /** The card showing its three difficulty rows. */
  open: () => (
    <RoomAddCpu
      cardArtSrc={roomCardArt}
      defaultOpen
      label="Add CPU"
      onSelect={() => undefined}
      options={[
        { label: 'Novice', value: 'novice' },
        { label: 'Advanced', value: 'advanced' },
        { label: 'Pro', value: 'pro' }
      ]}
    />
  )
};
