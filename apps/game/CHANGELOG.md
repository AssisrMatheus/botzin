# @botzin/game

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
