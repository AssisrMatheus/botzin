# Player-owned attributes

T-506 makes the four attributes (ST, DX, IQ, HT) the player's own. The bot is now a visual choice for stats. The rules
are in [Player attributes](../specs/game/player-attributes.md): a fixed budget of 400, each attribute in 50..=200, and
100 in each by default for new players and AI bots.

- **Menu** (`packages/classic-menu`): the Avatar screen places 200 points above a floor of 50. Switching bots changes
  no attribute. The player cannot leave Avatar with points unplaced (`ActionStatus::UnplacedPoints = 19`, a localized
  notice). The save (version 2) stores the last complete allocation. Version 1 saves migrate to the default, and a
  tampered allocation refuses the save.
- **Room directory** (`packages/transport/src/classic-room.ts`, `packages/classic-directory`): every create, join and
  profile update must carry a valid allocation. Anything out of range, not adding up to 400, non-integer, or with
  missing or extra keys is refused, never clamped. Snapshots carry it; rooms stored earlier read the default.
- **Simulation** (`packages/sim`): the modifiers read only the client's allocation. The setup document's `attributes`
  is required to be valid (error code 18); when absent, the default applies.
- **Client**: the room profile carries the allocation to the directory. Attributes are never a URL param: the menu passes the room snapshot's allocations and the local profile's to the match page in memory, and a standalone match keeps them in its history entry for reloads. The setup document omits a default allocation, so older released sims still run default players.

The original-trace replay tests load `packages/game-schema/fixtures/state.mvp.json`. Its clients now hold 100 in each
attribute; Bot01Shape's values give the same modifiers as before. Two original rules (`clientConnection.cs:74` and
`:189`) are marked `replaced` in the rule mapping. The `sync.rs` golden hash was re-pinned because the hashed
`baseAttributes` field changed; no simulated value changed.

Open: bot payload capacity and item generation (G1/G2) still depend on the bot. This task covers the attributes only.
