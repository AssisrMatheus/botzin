// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `GameLeaderboard` (`GameLeaderboard.test.tsx`).
import { GameLeaderboard } from './GameLeaderboard.tsx';

export default {
  /** The admin alone, team 2. */
  alone: () => (
    <GameLeaderboard
      rows={[{ botz: 1, id: 1, name: '@Player', points: 0, team: 2 }]}
    />
  ),
  /** Both teams, a header override and every variant set. */
  teams: () => (
    <GameLeaderboard
      header="Name Points Botz"
      preset="classic"
      rows={[
        { botz: 1, id: 1, name: '@Player', points: 30, team: 2 },
        { botz: 2, id: 2, name: 'Ana', points: 28, team: 1 }
      ]}
      theme="original"
    />
  )
};
