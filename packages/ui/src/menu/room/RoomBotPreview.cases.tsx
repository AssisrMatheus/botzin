import { roomBotArt } from './room-fixtures.ts';
// spec: docs/specs/ui/testing.md#server-rendering
import { RoomBotPreview } from './RoomBotPreview.tsx';
export default {
  /** Original room slot with representative data. */
  initial: () => (
    <RoomBotPreview alt="G1 BABYBOY" ready={false} src={roomBotArt} />
  )
};
