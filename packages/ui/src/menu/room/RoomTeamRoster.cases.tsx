import {
  roomCardArt,
  roomFixtureAddCpu,
  roomFixtureCpu,
  roomFixturePlayers,
  roomReadyArt
} from './room-fixtures.ts';
// spec: docs/specs/ui/testing.md#server-rendering
import { RoomTeamRoster } from './RoomTeamRoster.tsx';
export default {
  /** The host sees the Add CPU card under a team with no CPU and a free slot. */
  addCpu: () => (
    <RoomTeamRoster
      addCpu={roomFixtureAddCpu}
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={roomFixturePlayers}
    />
  ),
  /** A CPU row is a ready player named by its difficulty, with the host's remove control. */
  cpuRow: () => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={[...roomFixturePlayers, roomFixtureCpu]}
    />
  ),
  /** Original room slot with representative data. */
  initial: () => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={roomFixturePlayers}
    />
  )
};
