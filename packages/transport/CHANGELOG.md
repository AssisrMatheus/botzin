# @botzin/transport

## 2026.12.5-0.33.28

### Minor Changes

- Multiplayer matches keep running when a player disconnects or quits, including the host. Players have two minutes and thirty seconds to rejoin their original seat. The room transfers ownership to a remaining player. Ranked scoring verifies signed active play and directory-confirmed absences.

### Patch Changes

- Publish main commit `67f6a2d981d4b9db176c0c5dd27cf84cc2dd81c8`.

## 2026.12.2-22.13.15

### Minor Changes

- dde2df6: Find local lobbies for offline LAN play. Supported secure relays can carry match input over WebTransport datagrams alongside WebSocket players. Loading stays animated during GPU warm-up. Modern rendering caches static shadows, batches compatible scenery materials and blends foot targets through animation transitions. World-space damage, healing and pickup text share a glyph batch.

### Patch Changes

- Publish main commit `dde2df645c22727ce17f7c40f4a413ff7d3e4bc2`.

## 2026.12.1-0.21.2

### Patch Changes

- Publish main commit `83cad6dc71770c97007c094c020585a38d53866e`.

## 2026.11.30-16.55.12

### Minor Changes

- 3ee18d1: Rooms can now have CPU players. The host adds them from an "Add CPU" card under a team, choosing Novice, Advanced or Pro, as many as the team has free slots. A CPU takes its turns like any player, for everyone in the room to watch.

### Patch Changes

- Publish main commit `78064fd7d600417d872e6eed79c5f6d29f52abbc`.

## 2026.11.28-19.42.33

### Minor Changes

- e390fa8: Rooms now carry each player's attributes, and the room service refuses any allocation outside 50–200 per attribute or not adding up to 400.

### Patch Changes

- Publish main commit `e390fa890d910d520308542a7ef95f72f16fcb35`.

## 2026.11.25-2.18.43

### Minor Changes

- 9e88353: Support Classic rooms with up to ten players, per-player bot spawning and seat recovery during a match.
