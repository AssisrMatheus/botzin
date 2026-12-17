# @botzin/game

## 2026.12.17-20.8.16

### Patch Changes

- Publish main commit `fe4364c4121144d68628a3af0390cf9edba295c8`.

## 2026.12.17-19.37.16

### Patch Changes

- Publish main commit `534f9e171ffb5f1e14594a0398050d3a9637bd82`.

## 2026.12.8-16.29.23

### Patch Changes

- Publish main commit `c4af13ead4a260d9b9a293022b74d91e78b89f01`.
- Texture quality and Texture filtering stay selectable on the WebGL 2 fallback.
- Updated dependencies
  - @botzin/graphics-presets@2026.12.8-16.29.23

## 2026.12.8-16.13.22

### Patch Changes

- Publish main commit `f06f3e326678a2a5d96ec736a622c84f1fdc11ee`.
- The game falls back to WebGL 2 when WebGPU fails to start, the fallback's welcome text and Video options show only what works there, and serde_json is patched.
- Updated dependencies
  - @botzin/account@2026.12.8-16.13.22
  - @botzin/classic-menu@2026.12.8-16.13.22
  - @botzin/i18n@2026.12.8-16.13.22
  - @botzin/snapshot@2026.12.8-16.13.22
  - @botzin/ui@2026.12.6-15.40.31
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.8-15.50.52

### Patch Changes

- Publish main commit `b39d984077f1ffef7a1cf35c1124cf27588ae54b`.
- The benchmark runs on the WebGL 2 fallback, and the Video options name WebGL 2 as the driver there.

## 2026.12.8-14.24.26

### Minor Changes

- Add a WebGL 2 fallback renderer shell (Classic look only) for browsers without WebGPU, such as Safari 26 on macOS Sequoia and older.

### Patch Changes

- Publish main commit `91dd32807899790afa559f55984b2cc7e79298d1`.
- Updated dependencies
  - @botzin/graphics-presets@2026.12.8-14.24.26
  - @botzin/i18n@2026.12.8-14.24.26
  - @botzin/ui@2026.12.6-15.40.31
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.6-21.44.10

### Patch Changes

- The game now starts in Firefox, which refused the high-precision canvas format.
- Publish main commit `dcaad3624a7782dccd987565b9e1c9768e7dfb64`.

## 2026.12.6-15.40.31

### Patch Changes

- Publish main commit `3841b960388590b4072b27e70d80cf5a7e8f0de8`.
- Updated dependencies
  - @botzin/ui@2026.12.6-15.40.31

## 2026.12.6-15.36.37

### Patch Changes

- Publish main commit `6ac7950b146c0a602cd82eaefb26ca94d7510cbc`.
- Updated dependencies
  - @botzin/ui@2026.12.6-15.36.37

## 2026.12.5-1.48.11

### Patch Changes

- Publish main commit `cdd1fe09a3d6c41058a46efc28205f951f851481`.

## 2026.12.5-1.44.3

### Minor Changes

- The lobby's "you are in a match" notice is now a link that takes you straight back to your match. It disappears once the match can no longer be rejoined, after the two minutes and thirty seconds a seat is held.

### Patch Changes

- Publish main commit `da12483f1bfad046e36cab14674b40f3a42507b9`.
- Updated dependencies
  - @botzin/i18n@2026.12.5-1.44.3
  - @botzin/ui@2026.12.5-1.44.3
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.5-0.57.15

### Patch Changes

- Bot01's idle foot knock plays again with Foot IK on: the heel lifts off the planted toe as animated, on flat ground and on slopes.
- Publish main commit `30d10216adac98a631bb205382b91fde2b9fc083`.

## 2026.12.5-0.33.28

### Minor Changes

- Multiplayer matches keep running when a player disconnects or quits, including the host. Players have two minutes and thirty seconds to rejoin their original seat. The room transfers ownership to a remaining player. Ranked scoring verifies signed active play and directory-confirmed absences.

### Patch Changes

- Publish main commit `67f6a2d981d4b9db176c0c5dd27cf84cc2dd81c8`.
- Updated dependencies
  - @botzin/i18n@2026.12.5-0.33.28
  - @botzin/transport@2026.12.5-0.33.28
  - @botzin/ui@2026.12.4-23.15.5
  - @botzin/relay-transport@2026.12.5-0.33.28
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.4-23.15.5

### Patch Changes

- Restore the original Avatar shop item frames and serve the missing room list artwork in English and Portuguese.
- Publish main commit `e39aaaa9efadcfc2d4fea1404251ebfce1351e70`.
- Updated dependencies
  - @botzin/ui@2026.12.4-23.15.5

## 2026.12.4-22.45.21

### Patch Changes

- Restore the original localized room cards in the Classic server list.
- Keep shader warm-up hidden behind the loading screen until the first match frame is drawn, including during graphics benchmarks.
- Publish main commit `240e77db2c0ec17c85e7497d907e24b3e99f7262`.
- Draw the trajectory dots with bilinear filtering again, as the original does, instead of blocky point sampling.
- Updated dependencies
  - @botzin/ui@2026.12.4-22.45.21

## 2026.12.4-22.37.16

### Patch Changes

- Publish main commit `fa82ef63f5dae928a96f5ff1bfdd8c51c2659820`.

## 2026.12.4-22.24.6

### Patch Changes

- Publish main commit `78fae9a073e531742b01eeab9b64eb2e6fbd6038`.

## 2026.12.4-22.17.31

### Patch Changes

- Publish main commit `bf18239c70102a7b4da5d8240182eb68b509d907`.

## 2026.12.4-22.14.50

### Minor Changes

- A new Positional audio switch, in the lobby settings and in Classic Options under More settings. Off plays the blimp's engine loop as the original does; on fades it smoothly to silence with distance. Classic starts with it off and Modern with it on.

### Patch Changes

- Publish main commit `eee2ac666d6142044787d6f7bbfa696373bbf52f`.
- Updated dependencies
  - @botzin/ui@2026.12.4-22.14.50
  - @botzin/i18n@2026.12.4-22.14.50
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.4-21.42.13

### Patch Changes

- The camera now follows the mouse in the same frame it moves, on your own turn, in free look and in the orbit camera. Room matches with several players draw smoother motion between simulation steps.
- Publish main commit `76ead6553cc36ea0573f6ed5cd60b9ebf4ccbb6b`.

## 2026.12.4-20.19.23

### Patch Changes

- Publish main commit `5ac4ccb8675f151f717ffa2e47bc1f831b8e3788`.

## 2026.12.4-19.45.15

### Patch Changes

- Publish main commit `8f1d6e52983eb80e9482b7e2fb18fdc02b366950`.

## 2026.12.4-19.39.17

### Patch Changes

- Publish main commit `aa619087cf40616f2b3bd07e1be2cb3a27b7b58c`.

## 2026.12.4-18.33.23

### Patch Changes

- Remove match stutters at the first weapon selection, shot, explosion, teleport, respawn and care package by compiling everything a match shows under the loading screen, which now takes a few seconds longer. On-screen messages no longer download their glyph sheets again.
- Publish main commit `6065ebc5c5aee4121acc9c5ea9ea8b1e077704f2`.

## 2026.12.4-13.21.30

### Patch Changes

- Nearby rooms appear automatically in the channel list. The game caches its release in the background and starts a local CPU match through Create when the room directory is unavailable.
- Publish main commit `ed2a752da61454f1e8ee3d29eefd64afa6825841`.

## 2026.12.4-13.7.46

### Patch Changes

- Restore menu audio streaming and use CORS for HUD image preloading from the private content CDN.
- Publish main commit `477a80d0326361b55509c8a4ecdd69763387b6df`.

## 2026.12.3-22.7.24

### Patch Changes

- Publish main commit `c9620e98c6c731b461da1fb7cc9e10e91a0c2f6e`.
- Shared room links show who invited you, the lobby map preview and how many players were in the room when it was shared.
- Updated dependencies
  - @botzin/i18n@2026.12.3-22.7.24
  - @botzin/ui@2026.12.3-20.33.25
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.3-20.55.40

### Patch Changes

- Publish main commit `826306c30e5d606af77e34ac915ee6ffdba696e0`.

## 2026.12.3-20.45.33

### Patch Changes

- Publish main commit `3cd0e3baebbd721ff58a08459b2f3a883665b526`.
- Show the original Botzin Windows icon when sharing a game link.

## 2026.12.3-20.33.25

### Minor Changes

- Show lifetime matches, verified wins and losses, and win percentage on the Rank screen.

### Patch Changes

- Publish main commit `a6ae398bd39e3df30e0df5d7aea27bde7732bf9d`.
- Updated dependencies
  - @botzin/i18n@2026.12.3-20.33.25
  - @botzin/terrain-view@2026.12.3-20.33.25
  - @botzin/terrain@2026.12.3-20.33.25
  - @botzin/ui@2026.12.3-20.33.25
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.3-19.58.17

### Patch Changes

- Publish main commit `ec1baf32f891afa7a52aa4fcfa7a333005881222`.
- Restore the original Botzin browser tab icon.

## 2026.12.3-19.7.42

### Patch Changes

- Publish main commit `b1db4a7756715bff92e0465e6e07004c672fca47`.
- Keep downloaded assets available across game updates that use the same asset version.

## 2026.12.3-18.56.36

### Patch Changes

- Publish main commit `600a070585c3105086582c558d826756f1cd87cd`.

## 2026.12.3-18.47.55

### Patch Changes

- Reduce background directory traffic while keeping room launches responsive and buddy presence online.
- Load versioned assets directly under the configured assets base and check the simulation's asset pin against the client's pin before loading a released match.
- Restrict CDN reads to the game origin and serve downloaded game content, including audio byte ranges, offline.
- Publish main commit `6e60c936a2a01d178604bd5529028671e2fdd118`.
- Updated dependencies
  - @botzin/classic-menu@2026.12.3-18.47.55
  - @botzin/snapshot@2026.12.3-18.47.55

## 2026.12.3-18.28.56

### Patch Changes

- Publish main commit `a8f2feaefa52a6bb5a0d79a982409f13f9c6bfc6`.

## 2026.12.3-17.55.30

### Patch Changes

- Read the public game content base from PUBLIC_ASSETS_BASE_URL for browser builds and deployments.
- Publish main commit `c574d297bafeb90257e7998a2133101e37dd28b8`.

## 2026.12.3-17.46.52

### Patch Changes

- Publish main commit `7f62a405e3c205195709d753ca4b72400f8f42d6`.

## 2026.12.3-17.38.1

### Minor Changes

- Load versioned game content directly from the static asset server. A local exporter writes textures, models, maps, validation documents and the offline inventory for upload. Publishing the app shell uses the committed content pin.

### Patch Changes

- Publish main commit `0a5bef8e6208199c55c77933fa1013fa906c4bad`.
- Updated dependencies
  - @botzin/i18n@2026.12.3-17.38.1
  - @botzin/ui@2026.12.3-17.5.17
  - @botzin/ui-behaviours@2026.11.27-22.24.20
  - @botzin/classic-menu@2026.12.3-17.38.1
  - @botzin/snapshot@2026.12.3-17.38.1

## 2026.12.3-17.14.31

### Patch Changes

- Publish main commit `d03ce9356e288559e926cfe59d2ea6f657dc50f6`.

## 2026.12.3-17.5.17

### Minor Changes

- 0ddebb6: Add independent, internal controls for generated normal, roughness and bump maps. The game streams only enabled material channels and preserves authored maps.

  Use the reviewed turn and damage glyphs, weapon pictures, radar, compass and reticles. Nearest-neighbor picks retain the original artwork at every quality.

### Patch Changes

- Publish main commit `0ddebb60880dabae4d141e07e32495e8a2513ee9`.
- Updated dependencies [0ddebb6](https://github.com/AssisrMatheus/botzin/commit/0ddebb60880dabae4d141e07e32495e8a2513ee9)
  - @botzin/terrain-view@2026.12.3-17.5.17
  - @botzin/ui@2026.12.3-17.5.17

## 2026.12.3-16.13.41

### Minor Changes

- 3c87263: Choose the original world textures or a reviewed resolution tier in graphics settings. While playing, the scene keeps drawing each texture until its replacement is ready. Matches load combat effects in the background once the scene is ready.

### Patch Changes

- Publish main commit `3c87263f9dad6c93306c9e3357c7aa3fb3419922`.
- Updated dependencies [3c87263](https://github.com/AssisrMatheus/botzin/commit/3c87263f9dad6c93306c9e3357c7aa3fb3419922)
  - @botzin/graphics-presets@2026.12.3-16.13.41
  - @botzin/i18n@2026.12.3-16.13.41
  - @botzin/ui@2026.12.3-16.13.41
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.3-16.2.10

### Patch Changes

- Publish main commit `60e72b82d38c42951f7a19d2abf1bc27bbdbe0fa`.

## 2026.12.3-15.51.56

### Patch Changes

- Publish main commit `fb88303f537f534249fb44c3efb77c7df0e1fe40`.

## 2026.12.3-14.58.5

### Patch Changes

- Publish main commit `7198e4a56fee3dc6940e1f6eaf3b0b7772e17b4f`.

## 2026.12.3-3.17.53

### Patch Changes

- 1595b65: Show loading activity with a left-to-right sweep of the power gauge until measured progress is available.
- a646fd8: Show match death announcements and the chat flood warning in each player’s selected language.
- Publish main commit `a646fd881a02ef4b0ccc4de00ada362b60918705`.
- Updated dependencies [a646fd8](https://github.com/AssisrMatheus/botzin/commit/a646fd881a02ef4b0ccc4de00ada362b60918705)
  - @botzin/i18n@2026.12.3-3.17.53
  - @botzin/ui@2026.12.3-1.37.58
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.3-1.48.11

### Patch Changes

- Publish main commit `d4557df3edcf21592dd0372c44c33618c9707821`.

## 2026.12.3-1.37.58

### Minor Changes

- 36e988c: Choose a Classic or Modern starting experience on a new onboarding screen after logging in or continuing as a guest.

### Patch Changes

- Publish main commit `a20617a293a1ee02ea809420a6a12a75d727dc94`.
- Updated dependencies [36e988c](https://github.com/AssisrMatheus/botzin/commit/36e988c5a9a8df6c1c992aa23c0e00ee23d504ee)
  - @botzin/ui@2026.12.3-1.37.58
  - @botzin/i18n@2026.12.3-1.37.58
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.3-1.25.3

### Patch Changes

- 82c2873: Fit the menu feedback label beside the mascot on two lines in English and Portuguese.
- Publish main commit `82c2873b53faac72d5cddc4e6319b146de51dd1a`.

## 2026.12.3-0.51.39

### Patch Changes

- 3988bda: Keep the match HUD in place on narrow screens by placing feedback in the chat strip. Use the Classic login checkbox for screenshot attachments.
- ddcc4a7: Keep localized game descriptions in search metadata and restore the full-screen game without page scrolling. Show the players and team scores in the match tab title.
- Publish main commit `ddcc4a7e9afcdba9db56a7948ef6f490944e7c11`.

## 2026.12.3-0.23.25

### Patch Changes

- eb5f46e: Show the message of the day behind the loading overlay alongside the rest of the match HUD.
- Publish main commit `eb5f46e413a960d77dca45f0c665ea439d895f54`.
- Updated dependencies [35fee74](https://github.com/AssisrMatheus/botzin/commit/35fee74b878b34dea08cd5e53b6401f77b0d13f8)
  - @botzin/ui@2026.12.3-0.23.25

## 2026.12.2-23.37.28

### Patch Changes

- 0ffe666: Remove earned XP from account standings and show the player's nickname on its own. Players can redistribute their attributes freely.
- Publish main commit `0ffe66626408326b58c1e8e800524d6cb53d29a1`.

## 2026.12.2-23.21.38

### Patch Changes

- d35d8d9: Show the current lobby or match status in the browser tab title.
- d35d8d9: Award 200 points per enemy kill and 300 for victory in ranked matches, with equal credits. The player information panel shows earned XP and committed credits.
- Publish main commit `d35d8d9a87f9f213722bd67ad7b4cb85395efac1`.
- d35d8d9: Show the archived weapon statistics and localized descriptions on shop tiles.
- Updated dependencies [d35d8d9](https://github.com/AssisrMatheus/botzin/commit/d35d8d9a87f9f213722bd67ad7b4cb85395efac1), [d35d8d9](https://github.com/AssisrMatheus/botzin/commit/d35d8d9a87f9f213722bd67ad7b4cb85395efac1)
  - @botzin/i18n@2026.12.2-23.21.38
  - @botzin/ui@2026.12.2-23.21.38
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.2-23.14.0

### Patch Changes

- 4ba68f3: Describe Botzin's robot classes and artillery in English and Brazilian Portuguese on the game entry pages and in search and sharing previews.
- Publish main commit `4ba68f31d29e8c24af3d687059f5f42a4b108236`.
- Updated dependencies [4ba68f3](https://github.com/AssisrMatheus/botzin/commit/4ba68f31d29e8c24af3d687059f5f42a4b108236)
  - @botzin/i18n@2026.12.2-23.14.0
  - @botzin/ui@2026.12.2-19.15.2
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.2-22.54.20

### Patch Changes

- Publish main commit `3431ba448928fe801176d9114f2d8d3c1dccbc7b`.

## 2026.12.2-22.48.13

### Patch Changes

- b3bec0f: Hide gameplay indicators while loading and explain startup failures with a button to return home.
- Publish main commit `b3bec0fcbbc8c902f4f058cfdebe835765ac3d5c`.

## 2026.12.2-22.44.36

### Minor Changes

- 2e09837: Send anonymous feedback from the menus or during a match. Your subject and Markdown message stay on this device until you send them successfully.

### Patch Changes

- Publish main commit `a08096515d9907c1055a3090bfaea7e52e17c8f9`.
- Updated dependencies [2e09837](https://github.com/AssisrMatheus/botzin/commit/2e098375af3983be09f36460fd42af202760d179)
  - @botzin/i18n@2026.12.2-22.44.36
  - @botzin/ui@2026.12.2-19.15.2
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.2-22.13.15

### Minor Changes

- dde2df6: Find local lobbies for offline LAN play. Supported secure relays can carry match input over WebTransport datagrams alongside WebSocket players. Loading stays animated during GPU warm-up. Modern rendering caches static shadows, batches compatible scenery materials and blends foot targets through animation transitions. World-space damage, healing and pickup text share a glyph batch.

### Patch Changes

- Publish main commit `dde2df645c22727ce17f7c40f4a413ff7d3e4bc2`.
- Updated dependencies [dde2df6](https://github.com/AssisrMatheus/botzin/commit/dde2df645c22727ce17f7c40f4a413ff7d3e4bc2)
  - @botzin/i18n@2026.12.2-22.13.15
  - @botzin/relay-transport@2026.12.2-22.13.15
  - @botzin/transport@2026.12.2-22.13.15
  - @botzin/ui@2026.12.2-19.15.2
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.2-21.30.52

### Patch Changes

- Publish main commit `c7ab51984457f16425cfde199bbf38e2a539b8a9`.
- c7ab519: Draw the swamp ground fog only at Volumetrics quality high and ultra, denser at ultra.
- Updated dependencies [c7ab519](https://github.com/AssisrMatheus/botzin/commit/c7ab51984457f16425cfde199bbf38e2a539b8a9)
  - @botzin/graphics-presets@2026.12.2-21.30.52

## 2026.12.2-21.20.21

### Patch Changes

- 69dbf79: Fixed a hard polygonal band across the sky where the Modern sky met the Classic fog bans, and a colour mismatch between the bans and the painted sky box under the Modern output.
- Publish main commit `869d948ed786ebd6fa2e8de0e0662648a42178cb`.
- 869d948: Swamp ground fog: lower and thinner, a smaller bot wake, and projectiles, impacts, jump landings and care packages now push the fog away.

## 2026.12.2-20.57.51

### Patch Changes

- Publish main commit `9479d87dc9af89e76bd34c9322ff5d25578e7dd8`.
- 9479d87: Make the swamp ground fog denser and brighter, and let bots and projectiles carve trails through it from Volumetrics quality medium.
- Updated dependencies [9479d87](https://github.com/AssisrMatheus/botzin/commit/9479d87dc9af89e76bd34c9322ff5d25578e7dd8)
  - @botzin/graphics-presets@2026.12.2-20.57.51

## 2026.12.2-20.15.3

### Minor Changes

- 03f369d: Add low-lying ground fog to the swamp map on Modern Volumetrics quality medium, high and ultra, with GPU bot disturbance trails on high and ultra.

### Patch Changes

- Publish main commit `03f369df656699da22373857150e7d3b04b87648`.
- Updated dependencies [03f369d](https://github.com/AssisrMatheus/botzin/commit/03f369df656699da22373857150e7d3b04b87648)
  - @botzin/graphics-presets@2026.12.2-20.15.3

## 2026.12.2-19.15.2

### Minor Changes

- c0052b2: The game now lives at `/en/game/` and `/br/game/`, the whole game scene. `/`, `/en/` and `/br/` redirect there, keeping the query and the fragment, so bookmarks, pinned versions and room or match links still open their game.

### Patch Changes

- Publish main commit `7a0ff9d33d6c2b67230aca127740957f6a6ea712`.
- a23987e: Place the Share button beside the room name, with breathing room around its icon.
- 7197a5e: Show live spectators the End game card after a round finishes or the last player leaves, and return them home like a player.
- Updated dependencies [a23987e](https://github.com/AssisrMatheus/botzin/commit/a23987ee5a5c43f1d0cee93e6d37c3ec24e90069)
  - @botzin/ui@2026.12.2-19.15.2

## 2026.12.2-18.34.28

### Patch Changes

- e8ff599: Show surprise-box pickup labels in the selected game language.
- Publish main commit `e8ff599808916362102f2643e9cae4464293309d`.

## 2026.12.2-18.30.7

### Patch Changes

- 87e302a: Translate match recovery notices and mission descriptions in the selected client language.
- b80b98e: Fix square shadows cast by projectile glow effects in Modern graphics.
- Publish main commit `b80b98ecc23da501f829f694f0a5c5817c1db368`.
- Updated dependencies [87e302a](https://github.com/AssisrMatheus/botzin/commit/87e302a657a97c6c01e83b86579c69ee41ef1749)
  - @botzin/i18n@2026.12.2-18.30.7
  - @botzin/ui@2026.12.2-18.19.27
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.2-18.19.27

### Patch Changes

- Publish main commit `070c6a55230318d879304e1fc043c74f415bf472`.
- Updated dependencies
  - @botzin/ui@2026.12.2-18.19.27

## 2026.12.2-18.15.1

### Patch Changes

- Publish main commit `35e03303b4b01b1a598b94fd0d193d7ac2af9ee9`.
- Updated dependencies [35e0330](https://github.com/AssisrMatheus/botzin/commit/35e03303b4b01b1a598b94fd0d193d7ac2af9ee9)
  - @botzin/ui@2026.12.2-18.15.1

## 2026.12.2-14.52.42

### Patch Changes

- Publish main commit `c82b3eee35a3d34edcb699e0e27d2c587e51bd5d`.
- Updated dependencies [c82b3ee](https://github.com/AssisrMatheus/botzin/commit/c82b3eee35a3d34edcb699e0e27d2c587e51bd5d)
  - @botzin/ui@2026.12.2-14.52.42

## 2026.12.2-14.38.45

### Minor Changes

- 477e8be: Replace Space World (`world_2`) atmospheric clouds with a fixed deterministic orbital sky (subtle depth-graded star dots, Earth with an illuminated Rayleigh/Mie/Ozone atmosphere, a bare cratered Moon, and a distant ringed Saturn) whenever Clouds quality is non-Classic and the native skybox is not rendering, all lit by the shared scene sun.

### Patch Changes

- Publish main commit `477e8be53ab50cfe866c1582af0e1e915ef47e4e`.

## 2026.12.2-14.8.55

### Minor Changes

- 70b15b5: CPU players look for safe walking routes and can teleport to reposition at every difficulty. Spectators following a CPU can read its inventory and aim.

### Patch Changes

- Publish main commit `70b15b5fd86d3a8c4ad22cfb74555ffe37737267`.

## 2026.12.2-13.23.11

### Minor Changes

- 6419913: Replace the Help screen with Rank: your badge, position and next badge beside a scrolling list of everyone ranked that opens on you and loads more as you scroll. Hovering or focusing a player shows their room card.

### Patch Changes

- Publish main commit `6419913ef7213cee819f7a517b6653a354907ac8`.
- Updated dependencies [6419913](https://github.com/AssisrMatheus/botzin/commit/6419913ef7213cee819f7a517b6653a354907ac8)
  - @botzin/i18n@2026.12.2-13.23.11
  - @botzin/ui@2026.12.2-13.23.11
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.2-13.5.46

### Patch Changes

- ead629e: Restore Bot 07’s full idle animation when no weapon is equipped.
- Publish main commit `ead629efa208f7edce8b77e9c7d15875617421e4`.

## 2026.12.2-3.3.53

### Patch Changes

- Publish main commit `1b2ccbe23c451c825ed8851e8e4698121d9770c8`.

## 2026.12.2-0.13.32

### Patch Changes

- Publish main commit `709a5c30aab3563485607d85eaba6ddf4ba66bc9`.

## 2026.12.1-20.31.39

### Patch Changes

- Publish main commit `95eb0790c1309c36aa1ab97c2e73c1fa2380f32d`.

## 2026.12.1-18.57.28

### Patch Changes

- 1d5dc8c: With Volumetric effects on Classic and other settings above it, the dark band below the horizon is gone: the frame
  there shows the map's fog colour, as the original does.
- Publish main commit `1d5dc8ce8b110b4206951181882c391b37bb6af3`.

## 2026.12.1-16.56.3

### Patch Changes

- Publish main commit `2ab5c3f00f02d986046594d8d5dc24f79b22a82a`.

## 2026.12.1-16.28.27

### Patch Changes

- Publish main commit `a4a653d057bd60c072bb7aa802315a5cf442811e`.

## 2026.12.1-16.20.26

### Minor Changes

- 2b02b9a: Bots now stand with their feet on the ground. On slopes the body settles onto the terrain and each leg bends so both soles rest on it, on every bot, near and far. A new "Foot IK" option turns the leg bending off.
- 43a9768: Modern skies keep the original's horizon colour band and painted sky at every level, and shaded ground is lit by
  boosted indirect light on world_4, iceland and swamp.

### Patch Changes

- Publish main commit `2ab48e630d95c2af62a6c996acf555f15f9240ab`.
- Updated dependencies [2b02b9a](https://github.com/AssisrMatheus/botzin/commit/2b02b9a034bcc34d7c95f637e3d7b68984168af2)
  - @botzin/ui@2026.12.1-16.20.26
  - @botzin/terrain-view@2026.12.1-16.20.26
  - @botzin/design-system@2026.12.1-16.20.26

## 2026.12.1-13.9.23

### Patch Changes

- df702cf: Bots stepping in or landing on water show the original's particles at every graphics level; the Modern drop
  silhouettes are off by default.
- Publish main commit `df702cf16d52bae30d05f25acd2073aa80c2eaba`.

## 2026.12.1-12.58.5

### Patch Changes

- Publish main commit `cb53fc850825274245cba0a7b051456931116eb1`.

## 2026.12.1-12.19.46

### Minor Changes

- 9cbd712: Creating an account now asks for an e-mail address. A link sent to that address confirms the account and logs you in;
  until then the account cannot log in. Accounts created earlier are unaffected.

### Patch Changes

- Publish main commit `9cbd7127900acdc1cd561a1bfd924b4fbcec8271`.
- Updated dependencies [9cbd712](https://github.com/AssisrMatheus/botzin/commit/9cbd7127900acdc1cd561a1bfd924b4fbcec8271)
  - @botzin/account@2026.12.1-12.19.46
  - @botzin/i18n@2026.12.1-12.19.46
  - @botzin/ui@2026.12.1-12.19.46
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.12.1-12.6.7

### Patch Changes

- Publish main commit `12e0f5aaae1cbf150461fb5316aa435e10e5aa4a`.

## 2026.12.1-0.21.2

### Patch Changes

- Publish main commit `83cad6dc71770c97007c094c020585a38d53866e`.
- Updated dependencies
  - @botzin/classic-menu@2026.12.1-0.21.2
  - @botzin/i18n@2026.12.1-0.21.2
  - @botzin/transport@2026.12.1-0.21.2
  - @botzin/ui@2026.12.1-0.21.2
  - @botzin/relay-transport@2026.12.1-0.21.2
  - @botzin/account@2026.11.28-22.17.28
  - @botzin/movie@2026.11.25-0.16.1
  - @botzin/snapshot@2026.11.30-16.55.12
  - @botzin/terrain@2026.11.25-0.16.1
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.30-19.22.25

### Patch Changes

- Publish main commit `950eaac5e3c77a6977bc5ece208ffae5e7e5755e`.

## 2026.11.30-18.49.40

### Patch Changes

- Publish main commit `0de3ccc2eac37be073cf91c5e67cd6d9d11350f8`.

## 2026.11.30-18.43.39

### Patch Changes

- Publish main commit `9534e4ada49361f753b9ca93a7fc630b9315b186`.

## 2026.11.30-18.40.25

### Patch Changes

- 91bdb0b: The Avatar screen's attribute arrows now move ten points per click, or one with Shift held, and three-digit attribute numbers shrink to fit instead of ending in "...".
- 41e96ad: A long message in the match's top-bar news panel now wraps to a second line before it ends in "...".
- Publish main commit `41e96adda3356f266588b63327104bf881d6aef5`.
- Updated dependencies [91bdb0b](https://github.com/AssisrMatheus/botzin/commit/91bdb0b1f2921f675ec481162c8ee3d7f7f072d0), [41e96ad](https://github.com/AssisrMatheus/botzin/commit/41e96adda3356f266588b63327104bf881d6aef5)
  - @botzin/ui@2026.11.30-18.40.25

## 2026.11.30-17.59.34

### Patch Changes

- 87c6a8f: The Add CPU card now turns into the Novice, Advanced and Pro rows in place, usable with the mouse, and its caption sits where a player's name does.
- Publish main commit `87c6a8ff4a28a11a6f66a73f79c0cdad20e44692`.
- Updated dependencies [87c6a8f](https://github.com/AssisrMatheus/botzin/commit/87c6a8ff4a28a11a6f66a73f79c0cdad20e44692)
  - @botzin/ui@2026.11.30-17.59.34
  - @botzin/design-system@2026.11.30-17.59.34

## 2026.11.30-16.55.12

### Minor Changes

- 3ee18d1: Rooms can now have CPU players. The host adds them from an "Add CPU" card under a team, choosing Novice, Advanced or Pro, as many as the team has free slots. A CPU takes its turns like any player, for everyone in the room to watch.

### Patch Changes

- Publish main commit `78064fd7d600417d872e6eed79c5f6d29f52abbc`.
- Updated dependencies [3ee18d1](https://github.com/AssisrMatheus/botzin/commit/3ee18d1a6b16dc8fc8fba4e0aed7a732140e8912)
  - @botzin/ui@2026.11.30-16.55.12
  - @botzin/transport@2026.11.30-16.55.12
  - @botzin/i18n@2026.11.30-16.55.12
  - @botzin/relay-transport@2026.11.30-16.55.12
  - @botzin/ui-behaviours@2026.11.27-22.24.20
  - @botzin/classic-menu@2026.11.30-16.55.12
  - @botzin/snapshot@2026.11.30-16.55.12

## 2026.11.30-14.22.32

### Patch Changes

- Publish main commit `ce55d29b41ff6489204dd903d188f2d216fcfdcb`.
- ce55d29: Every turn now starts with the bot's aim level, so the camera sits level behind the bot as on the first turn.
- 847dd4c: Show "Get Ready" and the row line at every turn start in released matches, and hold the camera level behind the bot, ignoring look input, until the turn begins.

## 2026.11.30-2.48.34

### Minor Changes

- 15607f9: Modern graphics are cleaner: restrained bloom, no white specks on high and ultra particles, matte terrain and painted surfaces, water, acid and lava that keep the original's surface, and a colour mood per map.

### Patch Changes

- Publish main commit `008701591295c7412cf672d41718cd09c3ca3ba9`.
- Updated dependencies [15607f9](https://github.com/AssisrMatheus/botzin/commit/15607f966d7269261bd4e6df3b8fe73b3701052a)
  - @botzin/graphics-presets@2026.11.30-2.48.34
  - @botzin/terrain-view@2026.11.30-2.48.34

## 2026.11.28-22.17.28

### Patch Changes

- Publish main commit `1d64cbcf87decf3caa95020738abb5667ef7869e`.
- Updated dependencies
  - @botzin/account@2026.11.28-22.17.28
  - @botzin/ui@2026.11.28-22.17.28

## 2026.11.28-21.57.0

### Patch Changes

- Publish main commit `08bdb1950db43294e84ff160fd6f20cd170e3ae1`.
- Updated dependencies
  - @botzin/i18n@2026.11.28-21.57.0
  - @botzin/ui@2026.11.28-21.57.0
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-21.38.29

### Patch Changes

- Publish main commit `b2d0b3ee9a3ef47d4c2c446fe2b6eda19d990265`.
- Updated dependencies
  - @botzin/i18n@2026.11.28-21.38.29
  - @botzin/ui@2026.11.28-21.38.29
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-21.22.55

### Patch Changes

- Publish main commit `d1cb5139d5a6fa67156b2582823af074770ada77`.
- Updated dependencies
  - @botzin/account@2026.11.28-21.22.55
  - @botzin/i18n@2026.11.28-21.22.55
  - @botzin/ui@2026.11.28-21.22.55
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-20.56.30

### Patch Changes

- Publish main commit `9ef6b31e103432220a7feffff94054bd58c8f4b7`.
- Updated dependencies
  - @botzin/account@2026.11.28-20.56.30
  - @botzin/classic-menu@2026.11.28-20.56.30
  - @botzin/i18n@2026.11.28-20.56.30
  - @botzin/ui@2026.11.28-20.56.30
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-19.42.33

### Minor Changes

- e390fa8: The Avatar screen now sets your own attributes from a fixed 400-point budget; every bot plays with them.
- e390fa8: Rooms now carry each player's attributes, and the room service refuses any allocation outside 50–200 per attribute or not adding up to 400.

### Patch Changes

- Publish main commit `e390fa890d910d520308542a7ef95f72f16fcb35`.
- 0edac89: The Wall Pistol's energy wall is see-through again, as in the original, instead of an opaque sheet.
- Updated dependencies [e390fa8](https://github.com/AssisrMatheus/botzin/commit/e390fa890d910d520308542a7ef95f72f16fcb35), [e390fa8](https://github.com/AssisrMatheus/botzin/commit/e390fa890d910d520308542a7ef95f72f16fcb35)
  - @botzin/classic-menu@2026.11.28-19.42.33
  - @botzin/transport@2026.11.28-19.42.33
  - @botzin/i18n@2026.11.28-19.42.33
  - @botzin/relay-transport@2026.11.28-19.42.33
  - @botzin/ui@2026.11.28-19.29.37
  - @botzin/ui-behaviours@2026.11.27-22.24.20
  - @botzin/snapshot@2026.11.28-19.42.33

## 2026.11.28-19.29.37

### Patch Changes

- 4e4faac: The password toggle in the Create Game dialog is a round padlock button again, as in the original: an open grey lock when the room has no password, and a closed gold lock on hover and when a password is set.
- 8450c9a: The detail fade between object detail levels is now always on, in every preset including Classic, and the Detail fade option is gone from the Video settings.
- Publish main commit `3e9e2d31743862256a9b20bb0a9f3b9fadf6fb9b`.
- ea5e120: Show the repair and shield drones, and make the repair drone heal, in published matches. The hosted release builds from the browser inputs archive, which still held map content from before the drone import. The archive is refreshed, and release staging now refuses map content derived from an older content pack than the build's.
- Updated dependencies [4e4faac](https://github.com/AssisrMatheus/botzin/commit/4e4faac22aa9c63c2d991e9716c9c4a631c4aae2), [8450c9a](https://github.com/AssisrMatheus/botzin/commit/8450c9a897b7d689c5128893350a250be24cc4d4)
  - @botzin/ui@2026.11.28-19.29.37
  - @botzin/design-system@2026.11.28-19.29.37
  - @botzin/graphics-presets@2026.11.28-19.29.37
  - @botzin/i18n@2026.11.28-19.29.37
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-19.16.1

### Minor Changes

- daa3117: Spectators now watch the match the way its players see it: the same cameras, the turn player's power, aim and weapon bar, mouse orbit around shots and the Q and Z camera keys, and Escape opens the match menu. The free camera (C) is slower, rises on E or Space, sinks on Q or Shift, turns with the mouse, still cuts to a care package drop, and 1 to 0 (Shift for the second team) orbit a team's bot until Escape. Leaving it returns to whatever the match is showing. The key list in the corner is gone.

### Patch Changes

- Publish main commit `daa31170bb0db2e433c1ab2b9b4ca39cffa4b3d7`.
- Updated dependencies [daa3117](https://github.com/AssisrMatheus/botzin/commit/daa31170bb0db2e433c1ab2b9b4ca39cffa4b3d7)
  - @botzin/i18n@2026.11.28-19.16.1
  - @botzin/ui@2026.11.28-16.5.53
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-19.3.9

### Patch Changes

- 1f2f9b7: Leaving a room no longer shows the "This action is not available on this screen" message.
- Publish main commit `1f2f9b70bcb18b7803eed9b501a334913ca5f605`.

## 2026.11.28-18.31.40

### Patch Changes

- Publish main commit `cf09529ed6c0c3957f22f61a453cd0194172aad7`.

## 2026.11.28-17.56.19

### Patch Changes

- Publish main commit `21c02844bece87b25e8098fd414a7c90b4435623`.

## 2026.11.28-17.15.36

### Minor Changes

- 260e63e: Objects no longer pop when they change detail level in Modern graphics. When a tree, prop, bot or weapon changes level, the old and new models now cross-fade with a short dither (a quarter of a second). The new **Detail fade** option in Video settings turns it on or off. Classic keeps the original game's instant swap.

### Patch Changes

- Publish main commit `a4a987e05cc8fb8d35e706d020422b4b62b5fd24`.
- Updated dependencies [260e63e](https://github.com/AssisrMatheus/botzin/commit/260e63ea2cf0f495fda8cf3cf5de947fdb0b8368)
  - @botzin/graphics-presets@2026.11.28-17.15.36
  - @botzin/i18n@2026.11.28-17.15.36
  - @botzin/ui@2026.11.28-16.5.53
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-16.13.55

### Patch Changes

- Publish main commit `d6688c547b31539b322a23f66e687fb878e7064d`.

## 2026.11.28-16.5.53

### Minor Changes

- 821e30d: The top-bar Exit button now goes back from wherever you are (closing a dialog, leaving the lobby, returning to the main menu) and only closes the tab from the main menu. The browser now asks for confirmation before the tab is closed or left.
- 98fd6a0: The room list updates itself: the Update button is gone, the list refreshes in the background while the tab is open and fetches again as soon as you come back to the tab. Back now sits where Update was.

### Patch Changes

- bdd757d: Contact shadows at high and ultra no longer draw a speckled hatch on bots and along shadow edges: an edge-aware denoise smooths them without bleeding across outlines.
- Publish main commit `6e0ddc56aea05a47d0b700f0280b53f9de5444f7`.
- Updated dependencies [98fd6a0](https://github.com/AssisrMatheus/botzin/commit/98fd6a00895f891a1d48d954e9e91a1d2cea91d1)
  - @botzin/i18n@2026.11.28-16.5.53
  - @botzin/ui@2026.11.28-16.5.53
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-15.41.58

### Minor Changes

- 6c02129: Precision mode: hold C, a mouse side button or B on a gamepad to slow the camera down for fine aiming through the sight. Options > Misc has a new Precision setting under Sensitivity that sets how slow (half speed by default). Touch screens are unchanged.

### Patch Changes

- Publish main commit `c9d4d2735684a294c34ea8e6ebc2377bca294757`.
- Updated dependencies
  - @botzin/i18n@2026.11.28-15.41.58
  - @botzin/ui@2026.11.28-13.22.20
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-13.22.20

### Minor Changes

- d75480c: On phones and tablets, holding FIRE now aims down the sight, as holding E does on a keyboard. While it is held, a CANCEL button on the left drops the charge without shooting. While FIRE is held, the left side of the screen turns the camera instead of walking. Otherwise the move stick works as before. The game also switches to full screen at your first tap wherever the browser allows it (Android, iPad). On iPhone, add the site to the Home Screen to play full screen.

### Patch Changes

- ea64233: The team scores and the turn clock show their digits on iPhone and iPad again. iOS browsers drew each digit as a solid box (red and white in the score, black in the clock).
- cd7ef26: The menu arrows and check boxes sit inside their frames on iPhone and iPad again. Safari had pushed them down, so the lobby's wind, botz, time and map arrows looked out of place.
- Publish main commit `31a099317bc66a2c79bbe409533df4503431bc4e`.
- Updated dependencies
  - @botzin/design-system@2026.11.28-13.22.20
  - @botzin/i18n@2026.11.28-13.22.20
  - @botzin/ui@2026.11.28-13.22.20
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.28-1.0.7

### Patch Changes

- Publish main commit `fb716913e4d230433b53a281f400687770e8055a`.
- fb71691: Laptop touchpads work in a match. A two-finger swipe turns the camera directly, and a pinch zooms the camera instead of the page. A mouse wheel still changes weapons.

## 2026.11.27-23.31.19

### Patch Changes

- Publish main commit `4d774628c2815ad0420b53b6f7ff0f503ea9c802`.
- Updated dependencies
  - @botzin/snapshot@2026.11.27-23.31.19

## 2026.11.27-22.24.20

### Minor Changes

- c343dda: Play with a gamepad: Xbox, PlayStation, Switch Pro and other Bluetooth pads. In a match the left stick walks, the right stick aims, holding the right trigger charges and releasing it fires, A jumps, the bumpers change weapons and Start opens the menu. In the menus the D-pad or stick moves a highlight between controls, A presses, B goes back, the bumpers switch tabs and an on-screen keyboard types names and chat. The game switches to gamepad mode only when you press a pad button, and back as soon as you use the keyboard, mouse or touch.
- fde2699: Play on phones and tablets. A stick appears under your left thumb to walk, dragging aims, a hold-to-charge button fires, a double tap jumps and a pinch zooms. Tap the weapon tray to pick a weapon, the score to open the player list and the chat log to talk. On small landscape phones the menus fill the screen width and scroll, and in portrait a hint asks you to rotate. Desktop controls do not change.

### Patch Changes

- Publish main commit `89e0a483c00607696d11f32c77c8d0653a4843ac`.
- Updated dependencies [c343dda](https://github.com/AssisrMatheus/botzin/commit/c343dda26de520666fb05729458063e4cdbe90e4), [fde2699](https://github.com/AssisrMatheus/botzin/commit/fde26997a839c838de5c70b8295175caf3a24687)
  - @botzin/ui@2026.11.27-22.24.20
  - @botzin/design-system@2026.11.27-22.24.20
  - @botzin/i18n@2026.11.27-22.24.20
  - @botzin/ui-behaviours@2026.11.27-22.24.20

## 2026.11.27-22.2.15

### Patch Changes

- 60fde34: Fade each drone with its bot, deploy it from the bot's position out to its mount, and snap it back when the bot is moved while faded out (teleport, decoy swap), as the original does.
- Publish main commit `63c9c1a4f9f7573bd6911d42c7a7de2cbd17834f`.

## 2026.11.27-20.2.58

### Patch Changes

- 9cb071a: Restore the original bitmap digits for floating damage and healing numbers in published matches.
- Publish main commit `9cb071a7a21654a657ba4dc257944868fc3edc21`.

## 2026.11.27-19.56.45

### Minor Changes

- aff4a0d: Draw each bot's equipped repair and shield drones in matches. The snapshot carries a per-bot `droneMask` from the owner's loadout, and the drones follow the bot with the original's eased motion and play their `ambient` or `active` loop.

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.
- Updated dependencies [aff4a0d](https://github.com/AssisrMatheus/botzin/commit/aff4a0d9cf2a1be90801510c69bb972838548bde)
  - @botzin/snapshot@2026.11.27-19.56.45
  - @botzin/relay-transport@2026.11.27-19.56.45
  - @botzin/ui@2026.11.27-19.56.45
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-19.40.22

### Patch Changes

- 8874f95: Match the original Classic foam trail while wading and the rings and bubbles on water entry. Remove the extra white spray fan on landing.
- Publish main commit `107f79ac49f6188913c0df2dd7cab6751821244a`.

## 2026.11.27-19.33.34

### Minor Changes

- 9d352ba: Extend Classic match bars to the sides on widescreen displays and anchor the scoreboard, chat, radar and wind readout to the screen edges. Classic menus use black margins.
- 5c97a44: Click the in-match bulletin to read and copy full server messages and open their links while the match continues.
- cfd71dc: Start new players at 25% volume and let players click a volume bar in Settings to choose a percentage.

### Patch Changes

- 8d2a85b: Opening an older game link outside a room now takes you to the latest stable release automatically. Match links and room recovery keep their required version.
- 9974a74: Classic rooms stay open while any player is connected and expire after everyone has been away for 90 seconds.
- 4a6a1d1: Restore the translucent Classic end-of-match scoreboard and align its columns to the original game.
- cc3b036: Show cargo in green, yellow, orange and red segments as items are added or removed. Avatar attributes use their original blue bars.
- 0f38553: Show the cursor that matches each control's state: a pointer on buttons, dropdowns and checkboxes, a text cursor in fields, an open and closed hand on sliders, and a not-allowed cursor on disabled controls.
- 2f1ce9d: Render menu model previews at the displayed canvas resolution, including on high-density screens.
- ef4e3a5: Let private browsers spectate hosted Classic matches through the encrypted room relay.
- Publish main commit `cc3b03619736766b22fbcc061f5aad805b3da4ba`.
- 236063e: Remove match recordings, playback and screenshots from the game, including their menu options and keyboard shortcuts.
- Updated dependencies [4a6a1d1](https://github.com/AssisrMatheus/botzin/commit/4a6a1d10575080ac604a957363669d6bf6ce5380)
- Updated dependencies [1a2f63f](https://github.com/AssisrMatheus/botzin/commit/1a2f63f0aea86ee2ddbf2b73f05f38b6dd2df9aa)
- Updated dependencies [cc3b036](https://github.com/AssisrMatheus/botzin/commit/cc3b03619736766b22fbcc061f5aad805b3da4ba)
- Updated dependencies [9d352ba](https://github.com/AssisrMatheus/botzin/commit/9d352ba27314195e6bd94167a653e1ccfce33519)
- Updated dependencies [0f38553](https://github.com/AssisrMatheus/botzin/commit/0f38553bfa545e2015eacf23c537b35650c947e8)
- Updated dependencies [5c97a44](https://github.com/AssisrMatheus/botzin/commit/5c97a442618c44bad5d757aaf7023677647ce259)
- Updated dependencies
- Updated dependencies [236063e](https://github.com/AssisrMatheus/botzin/commit/236063e41bcbaf4e2c81594a3d93691d57326bd9)
  - @botzin/ui@2026.11.27-19.33.34
  - @botzin/design-system@2026.11.27-19.33.34
  - @botzin/classic-menu@2026.11.27-19.33.34
  - @botzin/i18n@2026.11.27-19.33.34
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-18.53.47

### Patch Changes

- b462d1e: Close in-match Options after applying video settings.
- Publish main commit `b462d1e5fbf1baa0b345baa253cfab44f0790496`.
- f4e05ea: Use the first fire press after pointer lock is lost to capture the cursor. The next press fires.
- ad98de6: Restore the T-key trajectory preview for players in released matches.

## 2026.11.27-18.36.33

### Patch Changes

- Publish main commit `d3b3a9f12a1792f8482b248d4bc8e130b5e47418`.
- 818aeae: Player names use regular-weight lettering at display resolution. Life bars have sharp, even borders at fractional UI scales.

## 2026.11.27-18.22.3

### Patch Changes

- ad7f4f3: Draw the Classic match loading bar with the same meter design as the shot power bar.
- 235f8eb: Keep the camera and gameplay controls idle while using the in-game menu or its dialogs.
- Publish main commit `f3efda25fc6b06bda95e13c09d0ffffc87bdfb38`.
- 91dd26c: Player names above the health bar stay crisp at fractional screen scales instead of looking blurry.
- f3efda2: Show the wind speed and KM/H unit beneath the compass in released matches.

## 2026.11.27-17.35.26

### Patch Changes

- 7042daa: Allow the graphics benchmark to finish when a trial includes a disabled depth-of-field setting.
- Publish main commit `7042daaf2da4cb86823ec0d7bea21d80f96b6978`.

## 2026.11.27-17.25.26

### Minor Changes

- d45a1cf: Friends who open a live match link can join as spectators, follow play locally, and use All chat. Spectators can switch to a free camera and toggle their own trajectory preview.

### Patch Changes

- Publish main commit `d45a1cf34acfc4d6e03419242cfd4749fa852477`.
- Updated dependencies [d45a1cf](https://github.com/AssisrMatheus/botzin/commit/d45a1cf34acfc4d6e03419242cfd4749fa852477)
- Updated dependencies
  - @botzin/i18n@2026.11.27-17.25.26
  - @botzin/ui@2026.11.27-16.52.11
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-16.52.11

### Patch Changes

- 42ba501: Show the running graphics benchmark in a centered Classic dialog with a loading indicator and elapsed time. Review the graphs and applied settings in a larger dialog over the menu.
- 6060a63: Add and remove free inventory items in one click. Classic prompts use the original message-box artwork, and Exit Game asks for confirmation only in the match.
- 03fb936: Restore Classic video settings from the advanced Video menu.
- 9f44016: Hide depth of field in graphics options and keep the scene sharp even when an older preset enables it.
- 052ec12: Restore the Classic Escape menu and F1 reference in direct matches. Held modifiers show shortcuts in a compact HUD panel, and match loading uses the original frame.
- 184c664: Keep deep water visible on macOS with Modern liquid quality set to Medium, High or Ultra.
- bf4db8d: Open the latest game at `/en` or `/br`, or share a specific release with `?version=`. The home page shows a loading screen while it chooses your language. Older versions offer a main-menu link to the latest release.

  Match links show the round ID. Your bot, inventory and room settings stay with the game session.

- Publish main commit `184c664ce7a565490100341bd4a24d3599fbd96f`.
- Updated dependencies [42ba501](https://github.com/AssisrMatheus/botzin/commit/42ba501528ea162618c052eb6665fadca3c6f38a)
- Updated dependencies [6060a63](https://github.com/AssisrMatheus/botzin/commit/6060a63621b8d6eaa2011d0c176ea39096f8a2d6)
- Updated dependencies [03fb936](https://github.com/AssisrMatheus/botzin/commit/03fb9361e6ad6933da16e452b1a3e187271b1416)
- Updated dependencies [9f44016](https://github.com/AssisrMatheus/botzin/commit/9f440165dff1c353d5b0ae8b558c1adcdf553804)
- Updated dependencies [052ec12](https://github.com/AssisrMatheus/botzin/commit/052ec121ff8290a48e7154554e3b5a1a74462704)
- Updated dependencies [bf4db8d](https://github.com/AssisrMatheus/botzin/commit/bf4db8da4dca76ae9d8f97f45ae4c3f91aee505c)
- Updated dependencies
  - @botzin/i18n@2026.11.27-16.52.11
  - @botzin/ui@2026.11.27-16.52.11
  - @botzin/graphics-presets@2026.11.27-16.52.11
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-16.17.52

### Minor Changes

- 96cb08a: Run the graphics benchmark from advanced Video options to tune this player's rendering settings for about 70 FPS. Compare frame rates and lows across two maps before returning to the menu.
- 01d2ccf: Start a Classic match as the only player in the room. Room controls stay steady while you change match settings.

### Patch Changes

- Publish main commit `96cb08a5d1b980062cae5838f507b8a0d7ab4f31`.
- Updated dependencies [96cb08a](https://github.com/AssisrMatheus/botzin/commit/96cb08a5d1b980062cae5838f507b8a0d7ab4f31)
- Updated dependencies
  - @botzin/i18n@2026.11.27-16.17.52
  - @botzin/ui@2026.11.27-15.51.13
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-15.51.13

### Patch Changes

- c759b35: Classic dialogs close with the original X button, and the Add Friend X now sits inside its panel instead of far to the right.
- Publish main commit `c759b35227d150223b60c842cc38b487e443b388`.
- 48b6a5c: Prepare offline play in the background and show Play solo when the download finishes. The main menu no longer shows an installation or download banner.
- Updated dependencies [c759b35](https://github.com/AssisrMatheus/botzin/commit/c759b35227d150223b60c842cc38b487e443b388)
- Updated dependencies
  - @botzin/design-system@2026.11.27-15.51.13
  - @botzin/ui@2026.11.27-15.51.13

## 2026.11.27-15.35.25

### Minor Changes

- c3c1f40: Share a lobby link with a friend. First-time players can open it to join as a guest, and locked lobbies still ask for their password.

### Patch Changes

- f6a9cbf: Welcome players in English and Brazilian Portuguese with a note about the alpha, playing with friends, and the remastered graphics in Options.
- 63b70c0: Show the original Botzin icon in the browser tab on the game and recordings pages.
- Publish main commit `c3c1f40bcf87989611df67a1f06527b1b449a523`.
- Updated dependencies [f6a9cbf](https://github.com/AssisrMatheus/botzin/commit/f6a9cbfb1b881bef11e72a1435dcf7aa3aa5a974)
- Updated dependencies
- Updated dependencies [c3c1f40](https://github.com/AssisrMatheus/botzin/commit/c3c1f40bcf87989611df67a1f06527b1b449a523)
  - @botzin/i18n@2026.11.27-15.35.25
  - @botzin/ui@2026.11.27-15.35.25
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-15.22.57

### Patch Changes

- f76b632: Move Classic lobby global chat into the channel lobby's existing bottom blue transcript, input, and Send button instead of a floating overlay, automatically prefetch retained global chat history on login, and keep login, menu navigation, offline solo play, and replays unblocked when chat or the directory is unreachable.
- Publish main commit `3aab7fb9fb354c7ffef50eb23d75a31562b4d95b`.

## 2026.11.27-15.14.58

### Minor Changes

- 1bd0d29: Play the original soundtrack in Classic menus and lobby rooms, with sound feedback on buttons and volume adjustments.

### Patch Changes

- Publish main commit `1bd0d29ced2a9fab150269a3dab3c1a621e4d915`.

## 2026.11.27-14.57.11

### Patch Changes

- Publish main commit `a83cc00480d04df695c5d9d5101d09f0e94771cb`.

## 2026.11.25-2.18.43

### Minor Changes

- 9e88353: Support Classic rooms with up to ten players, per-player bot spawning and seat recovery during a match.

### Patch Changes

- 9e88353: Stamp changed packages and their consumers with the game’s UTC release date in a release PR and retain immutable game assets across browser releases.
- Updated dependencies [9e88353](https://github.com/AssisrMatheus/botzin/commit/9e88353d240e1475f884e9bc75f27fd40ca9920c)
  - @botzin/i18n@2026.11.25-2.18.43
  - @botzin/transport@2026.11.25-2.18.43
  - @botzin/ui@2026.11.25-2.18.43
  - @botzin/relay-transport@2026.11.25-2.18.43
  - @botzin/ui-behaviours@2026.11.25-0.16.1
