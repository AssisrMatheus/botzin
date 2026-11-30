# Player attributes

> **Status:** Built (owner decision, 2026-11-28).

A player's four attributes (`ST`, `DX`, `IQ`, `HT`) belong to the player, not to the bot. The player sets them on the
Avatar screen. The selected bot changes only how the player looks: it adds nothing to the attributes. A CPU seat's attributes are
rolled by the simulation within the same budget ([CPU players](cpu-players.md#loadout)).

This departs from the original, where a client's attribute is the account's base plus the bot datablock's
(`script:base/server/clientConnection.cs:189 "%client.ST = %client.BaseST + %botType.ST"`) and the Avatar screen adds
XP bonus points on top of the bot's values (`avatarMenuGui.gui:890-913`, `:989-1018`). The modifiers keep the original
formulas (`STMod = ST / statScale`, `DXMod`, `IQMod`, `HTMod`, `clientConnection.cs:194-196`); only where `ST`, `DX`,
`IQ` and `HT` come from changes. The bot datablocks keep their attribute values in the content pack, unread by the
simulation.

## Budget

- Every allocation adds up to exactly **400** points (`ATTRIBUTE_BUDGET`), the sum of every G1 bot's attributes.
- Each attribute stays within **50..=200** (`ATTRIBUTE_MIN`, `ATTRIBUTE_MAX`). The cap is the original's per-attribute
  limit (`avatarMenuGui.gui:890,1004`). The floor keeps every modifier above zero, so `HTMod` never divides by zero and
  no bot is left without damage or speed.
- The default allocation, for a new player, is 100 in each attribute. A CPU seat's allocation is rolled at
  match start within the same budget and limits ([CPU players](cpu-players.md#loadout)).

The constants live in `packages/game-schema/src/common.rs` (Rust, used by the simulation and the menu) and are mirrored
in `packages/transport/src/classic-room.ts` (TypeScript, used by the room directory).

## Avatar screen

The Avatar screen keeps the original controls. Each row shows the points the player put above the floor (the value
minus 50) and the attribute's total; the gauge shows the total. "Points available" is the budget minus the four totals:
`400 − 4 × 50 = 200` points to place, all placed in the default allocation, so a new player sees 0 available.

- Lowering an attribute returns a point to the pool; it stops at the floor.
- Raising an attribute takes a point from the pool; it stops at the cap or when the pool is empty.
- One arrow click moves ten points, and a Shift-click moves one (port-only, owner 2026-11-30). A ten-point step that
  meets the floor, the cap or an empty pool stops there.
- The points and total columns scale three-digit values down to fit their slots instead of cutting them short.
- Changing the bot changes no attribute.
- The player cannot leave the Avatar screen while points remain unplaced; the menu reports why.
- The saved profile stores the allocation. A saved allocation that is out of range or does not add up to the budget is
  refused and replaced by the default; the refused save is kept for recovery.

## Validation

No party trusts an allocation it receives (INV-NET-008). An allocation is valid only when all four values are integers
in `50..=200` and they add up to exactly 400. Nothing is clamped or rescaled silently on the receiving side: an invalid
allocation is refused.

- **Room directory (server).** A join or profile update whose `attributes` is missing, malformed or invalid is refused
  (`isRoomProfile`, `packages/transport/src/classic-room.ts`). A member admitted without a profile gets the default.
  Every player in a room snapshot therefore carries a valid allocation.
- **Simulation.** The match setup document carries each client's `attributes`. A setup with an invalid allocation does
  not start (`packages/sim/src/ffi.rs`). A setup without the field (offline and AI-only setups, older tests) uses the
  default.
- **Menu.** The Avatar controls cannot produce an invalid allocation, and a saved profile is checked on load.

## Where a match gets them

The allocation is a profile value, never a URL param (owner, 2026-11-28). The local player's comes from the Avatar
profile. Each room player's comes from the room snapshot, which carries the room profiles the directory validated.
The menu passes them to the match page in memory. A standalone match keeps them in its browser-history entry beside its
setup, so a reload restores them. A URL that carries attributes, as `?attributes=` or inside a roster entry, has them
dropped. A room player left without a valid allocation stops the match from starting; nothing is defaulted.

The setup document leaves out a default allocation, which the simulation also applies when the key is absent. A dev
page that loads a sim released before this rule (`?sim=<version>`) therefore still runs default players.

## Covers

- `packages/game-schema/src/common.rs`
- `packages/transport/src/classic-room.ts`
- `packages/classic-directory/src/directory.ts`
- `packages/sim/src/damage.rs`
- `packages/sim/src/aim.rs`
- `packages/sim/src/setup.rs`
- `packages/sim/src/ffi.rs`
- `packages/classic-menu/src/state.rs`
- `packages/classic-menu/src/profile.rs`
- `apps/game/src/scenes/match/sim/match-setup.ts`
- `apps/game/src/scenes/match/resolve.ts`
- `apps/game/src/classic-network/client.ts`
- `apps/game/src/pages/_page-params.ts`
- `apps/game/src/pages/_match-navigation.ts`
- `apps/game/src/pages/_menu-navigation.ts`
