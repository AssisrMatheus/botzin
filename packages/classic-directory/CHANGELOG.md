# @botzin/classic-directory

## 2026.12.5-0.33.28

### Minor Changes

- Multiplayer matches keep running when a player disconnects or quits, including the host. Players have two minutes and thirty seconds to rejoin their original seat. The room transfers ownership to a remaining player. Ranked scoring verifies signed active play and directory-confirmed absences.

### Patch Changes

- Publish main commit `67f6a2d981d4b9db176c0c5dd27cf84cc2dd81c8`.
- Updated dependencies
  - @botzin/transport@2026.12.5-0.33.28

## 2026.12.2-23.21.38

### Patch Changes

- d35d8d9: Award 200 points per enemy kill and 300 for victory in ranked matches, with equal credits. The player information panel shows earned XP and committed credits.
- Publish main commit `d35d8d9a87f9f213722bd67ad7b4cb85395efac1`.

## 2026.12.2-22.13.15

### Patch Changes

- Updated dependencies [dde2df6](https://github.com/AssisrMatheus/botzin/commit/dde2df645c22727ce17f7c40f4a413ff7d3e4bc2)
  - @botzin/transport@2026.12.2-22.13.15

## 2026.12.1-20.31.39

### Patch Changes

- Publish main commit `95eb0790c1309c36aa1ab97c2e73c1fa2380f32d`.

## 2026.12.1-12.58.5

### Patch Changes

- Publish main commit `cb53fc850825274245cba0a7b051456931116eb1`.

## 2026.12.1-0.21.2

### Minor Changes

- ba99e9b: At the end of a ranked one-on-one match the room closes and your Bonus and Créditos are saved as pending; a validator replays the match on the server and then confirms or cancels them.

### Patch Changes

- Publish main commit `83cad6dc71770c97007c094c020585a38d53866e`.
- 00ba3af: Leaving a ranked one-on-one match early no longer cancels it: your opponent's result still counts, with your seat dropped. A report of another match is ignored, and one seat's bad report no longer stops the other seat's from counting.
- Updated dependencies
  - @botzin/transport@2026.12.1-0.21.2

## 2026.11.30-16.55.12

### Minor Changes

- 3ee18d1: Rooms can now have CPU players. The host adds them from an "Add CPU" card under a team, choosing Novice, Advanced or Pro, as many as the team has free slots. A CPU takes its turns like any player, for everyone in the room to watch.

### Patch Changes

- Publish main commit `78064fd7d600417d872e6eed79c5f6d29f52abbc`.
- Updated dependencies [3ee18d1](https://github.com/AssisrMatheus/botzin/commit/3ee18d1a6b16dc8fc8fba4e0aed7a732140e8912)
  - @botzin/transport@2026.11.30-16.55.12

## 2026.11.28-19.42.33

### Minor Changes

- e390fa8: Rooms now carry each player's attributes, and the room service refuses any allocation outside 50–200 per attribute or not adding up to 400.

### Patch Changes

- Publish main commit `e390fa890d910d520308542a7ef95f72f16fcb35`.
- Updated dependencies [e390fa8](https://github.com/AssisrMatheus/botzin/commit/e390fa890d910d520308542a7ef95f72f16fcb35)
  - @botzin/transport@2026.11.28-19.42.33

## 2026.11.28-16.5.53

### Patch Changes

- Publish main commit `6e0ddc56aea05a47d0b700f0280b53f9de5444f7`.

## 2026.11.27-19.56.45

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.

## 2026.11.27-19.33.34

### Patch Changes

- 9974a74: Classic rooms stay open while any player is connected and expire after everyone has been away for 90 seconds.
- Publish main commit `cc3b03619736766b22fbcc061f5aad805b3da4ba`.

## 2026.11.27-17.25.26

### Patch Changes

- d45a1cf: Friends who open a live match link can join as spectators, follow play locally, and use All chat. Spectators can switch to a free camera and toggle their own trajectory preview.
- Publish main commit `d45a1cf34acfc4d6e03419242cfd4749fa852477`.

## 2026.11.27-16.17.52

### Minor Changes

- 01d2ccf: Start a Classic match as the only player in the room. Room controls stay steady while you change match settings.

### Patch Changes

- Publish main commit `96cb08a5d1b980062cae5838f507b8a0d7ab4f31`.

## 2026.11.25-2.18.43

### Minor Changes

- 9e88353: Support Classic rooms with up to ten players, per-player bot spawning and seat recovery during a match.

### Patch Changes

- Updated dependencies [9e88353](https://github.com/AssisrMatheus/botzin/commit/9e88353d240e1475f884e9bc75f27fd40ca9920c)
  - @botzin/transport@2026.11.25-2.18.43
