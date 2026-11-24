import { roomMissionArt } from './room-fixtures.ts';
// spec: docs/specs/ui/testing.md#server-rendering
import { RoomMissionBanner } from './RoomMissionBanner.tsx';
export default {
  /** Original room slot with representative data. */
  initial: () => (
    <RoomMissionBanner
      alt="Brave River"
      src={roomMissionArt}
      title="Marksmanship is essential here"
    />
  )
};
