// spec: docs/specs/ui/testing.md#server-rendering
import { RoomCard, type RoomCardProps } from './RoomCard.tsx';

/** Localized sample passed in by the calling screen. */
export const sample = {
  bots: 1,
  count: 1,
  map: 'Brave River',
  name: 'Training room',
  turnSeconds: 15
} as const satisfies RoomCardProps;
export default {
  /** The initial appearance without client JavaScript. */
  initial: () => <RoomCard {...sample} />,
  /** A selected password-protected room from the localized directory. */
  locked: () => (
    <RoomCard
      {...sample}
      art={{
        down: '/bs01_d.png',
        hover: '/bs01_h.png',
        lock: '/lock_n.png',
        normal: '/bs01_n.png'
      }}
      lockedLabel="Password required"
      preview="/world_1_sl.png"
      selected
    />
  )
};
