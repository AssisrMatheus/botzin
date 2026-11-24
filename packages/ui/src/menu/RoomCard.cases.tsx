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
  initial: () => <RoomCard {...sample} />
};
