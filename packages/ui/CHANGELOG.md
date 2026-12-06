# @botzin/ui

## 2026.12.6-15.40.31

### Patch Changes

- Publish main commit `3841b960388590b4072b27e70d80cf5a7e8f0de8`.

## 2026.12.6-15.36.37

### Patch Changes

- Publish main commit `6ac7950b146c0a602cd82eaefb26ca94d7510cbc`.

## 2026.12.5-1.44.3

### Minor Changes

- The lobby's "you are in a match" notice is now a link that takes you straight back to your match. It disappears once the match can no longer be rejoined, after the two minutes and thirty seconds a seat is held.

### Patch Changes

- Publish main commit `da12483f1bfad046e36cab14674b40f3a42507b9`.

## 2026.12.4-23.15.5

### Patch Changes

- Restore the original Avatar shop item frames and serve the missing room list artwork in English and Portuguese.
- Publish main commit `e39aaaa9efadcfc2d4fea1404251ebfce1351e70`.

## 2026.12.4-22.45.21

### Patch Changes

- Restore the original localized room cards in the Classic server list.
- Publish main commit `240e77db2c0ec17c85e7497d907e24b3e99f7262`.

## 2026.12.4-22.14.50

### Minor Changes

- A new Positional audio switch, in the lobby settings and in Classic Options under More settings. Off plays the blimp's engine loop as the original does; on fades it smoothly to silence with distance. Classic starts with it off and Modern with it on.

### Patch Changes

- Publish main commit `eee2ac666d6142044787d6f7bbfa696373bbf52f`.

## 2026.12.3-20.33.25

### Minor Changes

- Show lifetime matches, verified wins and losses, and win percentage on the Rank screen.

### Patch Changes

- Publish main commit `a6ae398bd39e3df30e0df5d7aea27bde7732bf9d`.

## 2026.12.3-17.5.17

### Patch Changes

- 0ddebb6: Add independent, internal controls for generated normal, roughness and bump maps. The game streams only enabled material channels and preserves authored maps.

  Use the reviewed turn and damage glyphs, weapon pictures, radar, compass and reticles. Nearest-neighbor picks retain the original artwork at every quality.

- Publish main commit `0ddebb60880dabae4d141e07e32495e8a2513ee9`.

## 2026.12.3-16.13.41

### Patch Changes

- Publish main commit `3c87263f9dad6c93306c9e3357c7aa3fb3419922`.
- 3c87263: Choose the original world textures or a reviewed resolution tier in graphics settings. While playing, the scene keeps drawing each texture until its replacement is ready. Matches load combat effects in the background once the scene is ready.

## 2026.12.3-1.37.58

### Minor Changes

- 36e988c: Choose a Classic or Modern starting experience on a new onboarding screen after logging in or continuing as a guest.

### Patch Changes

- Publish main commit `a20617a293a1ee02ea809420a6a12a75d727dc94`.

## 2026.12.3-0.23.25

### Patch Changes

- Publish main commit `eb5f46e413a960d77dca45f0c665ea439d895f54`.
- 35fee74: Fit both ranking columns inside the blue menu background and show the full standing text beside a smaller badge.

## 2026.12.2-23.21.38

### Patch Changes

- Publish main commit `d35d8d9a87f9f213722bd67ad7b4cb85395efac1`.
- d35d8d9: Show the archived weapon statistics and localized descriptions on shop tiles.

## 2026.12.2-19.15.2

### Patch Changes

- a23987e: Place the Share button beside the room name, with breathing room around its icon.

## 2026.12.2-18.19.27

### Patch Changes

- Publish main commit `070c6a55230318d879304e1fc043c74f415bf472`.

## 2026.12.2-18.15.1

### Patch Changes

- 35e0330: Keep new chat and kill messages visible when the match chat window fills up.
- Publish main commit `35e03303b4b01b1a598b94fd0d193d7ac2af9ee9`.

## 2026.12.2-14.52.42

### Patch Changes

- c82b3ee: Prevent accidental text highlighting on game controls while keeping chat messages and input text selectable.
- Publish main commit `c82b3eee35a3d34edcb699e0e27d2c587e51bd5d`.

## 2026.12.2-13.23.11

### Minor Changes

- 6419913: Replace the Help screen with Rank: your badge, position and next badge beside a scrolling list of everyone ranked that opens on you and loads more as you scroll. Hovering or focusing a player shows their room card.

### Patch Changes

- Publish main commit `6419913ef7213cee819f7a517b6653a354907ac8`.

## 2026.12.1-16.20.26

### Patch Changes

- 2b02b9a: Bots now stand with their feet on the ground. On slopes the body settles onto the terrain and each leg bends so both soles rest on it, on every bot, near and far. A new "Foot IK" option turns the leg bending off.
- Updated dependencies
  - @botzin/design-system@2026.12.1-16.20.26

## 2026.12.1-12.19.46

### Minor Changes

- 9cbd712: Creating an account now asks for an e-mail address. A link sent to that address confirms the account and logs you in;
  until then the account cannot log in. Accounts created earlier are unaffected.

### Patch Changes

- Publish main commit `9cbd7127900acdc1cd561a1bfd924b4fbcec8271`.

## 2026.12.1-0.21.2

### Patch Changes

- Publish main commit `83cad6dc71770c97007c094c020585a38d53866e`.

## 2026.11.30-18.40.25

### Patch Changes

- 91bdb0b: The Avatar screen's attribute arrows now move ten points per click, or one with Shift held, and three-digit attribute numbers shrink to fit instead of ending in "...".
- 41e96ad: A long message in the match's top-bar news panel now wraps to a second line before it ends in "...".
- Publish main commit `41e96adda3356f266588b63327104bf881d6aef5`.

## 2026.11.30-17.59.34

### Patch Changes

- 87c6a8f: The Add CPU card now turns into the Novice, Advanced and Pro rows in place, usable with the mouse, and its caption sits where a player's name does.
- Publish main commit `87c6a8ff4a28a11a6f66a73f79c0cdad20e44692`.
- Updated dependencies
  - @botzin/design-system@2026.11.30-17.59.34

## 2026.11.30-16.55.12

### Minor Changes

- 3ee18d1: Rooms can now have CPU players. The host adds them from an "Add CPU" card under a team, choosing Novice, Advanced or Pro, as many as the team has free slots. A CPU takes its turns like any player, for everyone in the room to watch.

### Patch Changes

- Publish main commit `78064fd7d600417d872e6eed79c5f6d29f52abbc`.

## 2026.11.28-22.17.28

### Patch Changes

- Publish main commit `1d64cbcf87decf3caa95020738abb5667ef7869e`.

## 2026.11.28-21.57.0

### Patch Changes

- Publish main commit `08bdb1950db43294e84ff160fd6f20cd170e3ae1`.

## 2026.11.28-21.38.29

### Patch Changes

- Publish main commit `b2d0b3ee9a3ef47d4c2c446fe2b6eda19d990265`.

## 2026.11.28-21.22.55

### Patch Changes

- Publish main commit `d1cb5139d5a6fa67156b2582823af074770ada77`.

## 2026.11.28-20.56.30

### Patch Changes

- Publish main commit `9ef6b31e103432220a7feffff94054bd58c8f4b7`.

## 2026.11.28-19.29.37

### Patch Changes

- 4e4faac: The password toggle in the Create Game dialog is a round padlock button again, as in the original: an open grey lock when the room has no password, and a closed gold lock on hover and when a password is set.
- Publish main commit `3e9e2d31743862256a9b20bb0a9f3b9fadf6fb9b`.
- Updated dependencies [4e4faac](https://github.com/AssisrMatheus/botzin/commit/4e4faac22aa9c63c2d991e9716c9c4a631c4aae2)
  - @botzin/design-system@2026.11.28-19.29.37

## 2026.11.28-16.5.53

### Patch Changes

- Publish main commit `6e0ddc56aea05a47d0b700f0280b53f9de5444f7`.

## 2026.11.28-13.22.20

### Patch Changes

- Publish main commit `31a099317bc66a2c79bbe409533df4503431bc4e`.
- Updated dependencies
  - @botzin/design-system@2026.11.28-13.22.20

## 2026.11.27-22.24.20

### Minor Changes

- c343dda: Play with a gamepad: Xbox, PlayStation, Switch Pro and other Bluetooth pads. In a match the left stick walks, the right stick aims, holding the right trigger charges and releasing it fires, A jumps, the bumpers change weapons and Start opens the menu. In the menus the D-pad or stick moves a highlight between controls, A presses, B goes back, the bumpers switch tabs and an on-screen keyboard types names and chat. The game switches to gamepad mode only when you press a pad button, and back as soon as you use the keyboard, mouse or touch.
- fde2699: Play on phones and tablets. A stick appears under your left thumb to walk, dragging aims, a hold-to-charge button fires, a double tap jumps and a pinch zooms. Tap the weapon tray to pick a weapon, the score to open the player list and the chat log to talk. On small landscape phones the menus fill the screen width and scroll, and in portrait a hint asks you to rotate. Desktop controls do not change.

### Patch Changes

- Publish main commit `89e0a483c00607696d11f32c77c8d0653a4843ac`.
- Updated dependencies [c343dda](https://github.com/AssisrMatheus/botzin/commit/c343dda26de520666fb05729458063e4cdbe90e4), [fde2699](https://github.com/AssisrMatheus/botzin/commit/fde26997a839c838de5c70b8295175caf3a24687)
  - @botzin/design-system@2026.11.27-22.24.20

## 2026.11.27-19.56.45

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.

## 2026.11.27-19.33.34

### Minor Changes

- cc3b036: Show cargo in green, yellow, orange and red segments as items are added or removed. Avatar attributes use their original blue bars.
- 9d352ba: Extend Classic match bars to the sides on widescreen displays and anchor the scoreboard, chat, radar and wind readout to the screen edges. Classic menus use black margins.
- 5c97a44: Click the in-match bulletin to read and copy full server messages and open their links while the match continues.

### Patch Changes

- 4a6a1d1: Restore the translucent Classic end-of-match scoreboard and align its columns to the original game.
- 1a2f63f: Restore the Classic scrollbar appearance and keep the Options display's inset shadow visible around additional settings.
- 0f38553: Show the cursor that matches each control's state: a pointer on buttons, dropdowns and checkboxes, a text cursor in fields, an open and closed hand on sliders, and a not-allowed cursor on disabled controls.
- Publish main commit `cc3b03619736766b22fbcc061f5aad805b3da4ba`.
- Updated dependencies [cc3b036](https://github.com/AssisrMatheus/botzin/commit/cc3b03619736766b22fbcc061f5aad805b3da4ba)
- Updated dependencies
  - @botzin/design-system@2026.11.27-19.33.34

## 2026.11.27-16.52.11

### Patch Changes

- 6060a63: Add and remove free inventory items in one click. Classic prompts use the original message-box artwork, and Exit Game asks for confirmation only in the match.
- Publish main commit `184c664ce7a565490100341bd4a24d3599fbd96f`.

## 2026.11.27-15.51.13

### Patch Changes

- c759b35: Classic dialogs close with the original X button, and the Add Friend X now sits inside its panel instead of far to the right.
- Publish main commit `c759b35227d150223b60c842cc38b487e443b388`.
- Updated dependencies [c759b35](https://github.com/AssisrMatheus/botzin/commit/c759b35227d150223b60c842cc38b487e443b388)
- Updated dependencies
  - @botzin/design-system@2026.11.27-15.51.13

## 2026.11.27-15.35.25

### Patch Changes

- f6a9cbf: Welcome players in English and Brazilian Portuguese with a note about the alpha, playing with friends, and the remastered graphics in Options.
- Publish main commit `c3c1f40bcf87989611df67a1f06527b1b449a523`.

## 2026.11.25-2.18.43

### Minor Changes

- 9e88353: Support Classic rooms with up to ten players, per-player bot spawning and seat recovery during a match.
