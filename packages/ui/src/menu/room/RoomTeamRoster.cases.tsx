import {
  roomCardArt,
  roomFixturePlayers,
  roomReadyArt
} from './room-fixtures.ts';
// spec: docs/specs/ui/testing.md#server-rendering
import { RoomTeamRoster } from './RoomTeamRoster.tsx';
export default {
  /** Original room slot with representative data. */
  initial: () => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={roomFixturePlayers}
    />
  )
};
