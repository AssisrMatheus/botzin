# @botzin/classic-directory-worker

## 2026.12.5-0.33.28

### Patch Changes

- Publish main commit `67f6a2d981d4b9db176c0c5dd27cf84cc2dd81c8`.
- Updated dependencies
  - @botzin/classic-directory@2026.12.5-0.33.28

## 2026.12.4-22.37.16

### Patch Changes

- Load the original Botzin artwork from the CDN in verification and password-reset emails.
- Publish main commit `fa82ef63f5dae928a96f5ff1bfdd8c51c2659820`.

## 2026.12.3-22.7.24

### Patch Changes

- Publish main commit `c9620e98c6c731b461da1fb7cc9e10e91a0c2f6e`.
- Shared room links show who invited you, the lobby map preview and how many players were in the room when it was shared.

## 2026.12.3-18.47.55

### Patch Changes

- Load versioned assets directly under the configured assets base and check the simulation's asset pin against the client's pin before loading a released match.
- Restrict CDN reads to the game origin and serve downloaded game content, including audio byte ranges, offline.
- Publish main commit `6e60c936a2a01d178604bd5529028671e2fdd118`.

## 2026.12.3-17.55.30

### Patch Changes

- Read the public game content base from PUBLIC_ASSETS_BASE_URL for browser builds and deployments.
- Publish main commit `c574d297bafeb90257e7998a2133101e37dd28b8`.

## 2026.12.3-17.38.1

### Patch Changes

- Load versioned game content directly from the static asset server. A local exporter writes textures, models, maps, validation documents and the offline inventory for upload. Publishing the app shell uses the committed content pin.
- Publish main commit `0a5bef8e6208199c55c77933fa1013fa906c4bad`.

## 2026.12.2-23.37.28

### Patch Changes

- Updated dependencies
  - @botzin/progression-wasm@2026.12.2-23.37.28

## 2026.12.2-23.21.38

### Patch Changes

- d35d8d9: Award 200 points per enemy kill and 300 for victory in ranked matches, with equal credits. The player information panel shows earned XP and committed credits.
- Publish main commit `d35d8d9a87f9f213722bd67ad7b4cb85395efac1`.
- Updated dependencies [d35d8d9](https://github.com/AssisrMatheus/botzin/commit/d35d8d9a87f9f213722bd67ad7b4cb85395efac1)
  - @botzin/progression-wasm@2026.12.2-23.21.38
  - @botzin/classic-directory@2026.12.2-23.21.38

## 2026.12.2-22.13.15

### Patch Changes

- Updated dependencies
  - @botzin/classic-directory@2026.12.2-22.13.15

## 2026.12.2-19.15.2

### Minor Changes

- c0052b2: The game now lives at `/en/game/` and `/br/game/`, the whole game scene. `/`, `/en/` and `/br/` redirect there, keeping the query and the fragment, so bookmarks, pinned versions and room or match links still open their game.

### Patch Changes

- Publish main commit `7a0ff9d33d6c2b67230aca127740957f6a6ea712`.

## 2026.12.2-13.23.11

### Patch Changes

- Updated dependencies
  - @botzin/progression-wasm@2026.12.2-13.23.11

## 2026.12.1-20.31.39

### Patch Changes

- Publish main commit `95eb0790c1309c36aa1ab97c2e73c1fa2380f32d`.
- Updated dependencies
  - @botzin/classic-directory@2026.12.1-20.31.39

## 2026.12.1-12.58.5

### Patch Changes

- Publish main commit `cb53fc850825274245cba0a7b051456931116eb1`.
- Updated dependencies
  - @botzin/classic-directory@2026.12.1-12.58.5

## 2026.12.1-12.6.7

### Patch Changes

- Publish main commit `12e0f5aaae1cbf150461fb5316aa435e10e5aa4a`.

## 2026.12.1-0.21.2

### Minor Changes

- ba99e9b: At the end of a ranked one-on-one match the room closes and your Bonus and Créditos are saved as pending; a validator replays the match on the server and then confirms or cancels them.

### Patch Changes

- Publish main commit `83cad6dc71770c97007c094c020585a38d53866e`.
- 00ba3af: Leaving a ranked one-on-one match early no longer cancels it: your opponent's result still counts, with your seat dropped. A report of another match is ignored, and one seat's bad report no longer stops the other seat's from counting.
- Updated dependencies [00ba3af](https://github.com/AssisrMatheus/botzin/commit/00ba3af8a7014940bf75438068f82146d182f514), [ba99e9b](https://github.com/AssisrMatheus/botzin/commit/ba99e9bcbadaf2c4fd914a6c1acb477e0683ec57)
  - @botzin/classic-directory@2026.12.1-0.21.2
  - @botzin/progression-wasm@2026.12.1-0.21.2

## 2026.11.30-16.55.12

### Patch Changes

- Updated dependencies [3ee18d1](https://github.com/AssisrMatheus/botzin/commit/3ee18d1a6b16dc8fc8fba4e0aed7a732140e8912)
  - @botzin/classic-directory@2026.11.30-16.55.12

## 2026.11.28-22.17.28

### Patch Changes

- Publish main commit `1d64cbcf87decf3caa95020738abb5667ef7869e`.

## 2026.11.28-21.22.55

### Patch Changes

- Publish main commit `d1cb5139d5a6fa67156b2582823af074770ada77`.

## 2026.11.28-20.56.30

### Patch Changes

- Publish main commit `9ef6b31e103432220a7feffff94054bd58c8f4b7`.

## 2026.11.28-19.42.33

### Patch Changes

- Updated dependencies [e390fa8](https://github.com/AssisrMatheus/botzin/commit/e390fa890d910d520308542a7ef95f72f16fcb35)
  - @botzin/classic-directory@2026.11.28-19.42.33

## 2026.11.28-16.5.53

### Patch Changes

- Updated dependencies
  - @botzin/classic-directory@2026.11.28-16.5.53

## 2026.11.27-19.56.45

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.
- Updated dependencies
  - @botzin/classic-directory@2026.11.27-19.56.45

## 2026.11.27-19.33.34

### Patch Changes

- 8d2a85b: Opening an older game link outside a room now takes you to the latest stable release automatically. Match links and room recovery keep their required version.
- 9974a74: Classic rooms stay open while any player is connected and expire after everyone has been away for 90 seconds.
- Publish main commit `cc3b03619736766b22fbcc061f5aad805b3da4ba`.
- Updated dependencies [9974a74](https://github.com/AssisrMatheus/botzin/commit/9974a74977c078a148f5aa9f8fd5b002ae6ed096)
- Updated dependencies
  - @botzin/classic-directory@2026.11.27-19.33.34

## 2026.11.27-17.25.26

### Patch Changes

- Updated dependencies [d45a1cf](https://github.com/AssisrMatheus/botzin/commit/d45a1cf34acfc4d6e03419242cfd4749fa852477)
- Updated dependencies
  - @botzin/classic-directory@2026.11.27-17.25.26

## 2026.11.27-16.52.11

### Patch Changes

- bf4db8d: Open the latest game at `/en` or `/br`, or share a specific release with `?version=`. The home page shows a loading screen while it chooses your language. Older versions offer a main-menu link to the latest release.

  Match links show the round ID. Your bot, inventory and room settings stay with the game session.

- Publish main commit `184c664ce7a565490100341bd4a24d3599fbd96f`.

## 2026.11.27-16.17.52

### Patch Changes

- Updated dependencies
- Updated dependencies [01d2ccf](https://github.com/AssisrMatheus/botzin/commit/01d2ccff41755d7ca71691d2e71ceec5c4cb1d5e)
  - @botzin/classic-directory@2026.11.27-16.17.52

## 2026.11.27-15.22.57

### Patch Changes

- Publish main commit `3aab7fb9fb354c7ffef50eb23d75a31562b4d95b`.

## 2026.11.25-2.18.43

### Minor Changes

- 9e88353: Support Classic rooms with up to ten players, per-player bot spawning and seat recovery during a match.

### Patch Changes

- Updated dependencies [9e88353](https://github.com/AssisrMatheus/botzin/commit/9e88353d240e1475f884e9bc75f27fd40ca9920c)
  - @botzin/classic-directory@2026.11.25-2.18.43
