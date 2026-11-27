# @botzin/game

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
- Updated dependencies [4a6a1d1]
- Updated dependencies [1a2f63f]
- Updated dependencies [cc3b036]
- Updated dependencies [9d352ba]
- Updated dependencies [0f38553]
- Updated dependencies [5c97a44]
- Updated dependencies
- Updated dependencies [236063e]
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
- Updated dependencies [d45a1cf]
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
- Updated dependencies [42ba501]
- Updated dependencies [6060a63]
- Updated dependencies [03fb936]
- Updated dependencies [9f44016]
- Updated dependencies [052ec12]
- Updated dependencies [bf4db8d]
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
- Updated dependencies [96cb08a]
- Updated dependencies
  - @botzin/i18n@2026.11.27-16.17.52
  - @botzin/ui@2026.11.27-15.51.13
  - @botzin/ui-behaviours@2026.11.25-0.16.1

## 2026.11.27-15.51.13

### Patch Changes

- c759b35: Classic dialogs close with the original X button, and the Add Friend X now sits inside its panel instead of far to the right.
- Publish main commit `c759b35227d150223b60c842cc38b487e443b388`.
- 48b6a5c: Prepare offline play in the background and show Play solo when the download finishes. The main menu no longer shows an installation or download banner.
- Updated dependencies [c759b35]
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
- Updated dependencies [f6a9cbf]
- Updated dependencies
- Updated dependencies [c3c1f40]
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
- Updated dependencies [9e88353]
  - @botzin/i18n@2026.11.25-2.18.43
  - @botzin/transport@2026.11.25-2.18.43
  - @botzin/ui@2026.11.25-2.18.43
  - @botzin/relay-transport@2026.11.25-2.18.43
  - @botzin/ui-behaviours@2026.11.25-0.16.1
