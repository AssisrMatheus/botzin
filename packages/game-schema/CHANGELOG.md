# @botzin/game-schema

## 2026.12.8-16.13.22

### Patch Changes

- Publish main commit `f06f3e326678a2a5d96ec736a622c84f1fdc11ee`.

## 2026.12.3-18.47.55

### Patch Changes

- Load versioned assets directly under the configured assets base and check the simulation's asset pin against the client's pin before loading a released match.
- Publish main commit `6e60c936a2a01d178604bd5529028671e2fdd118`.

## 2026.12.3-17.38.1

### Patch Changes

- Load versioned game content directly from the static asset server. A local exporter writes textures, models, maps, validation documents and the offline inventory for upload. Publishing the app shell uses the committed content pin.
- Publish main commit `0a5bef8e6208199c55c77933fa1013fa906c4bad`.

## 2026.11.30-16.55.12

### Patch Changes

- Publish main commit `78064fd7d600417d872e6eed79c5f6d29f52abbc`.

## 2026.11.28-19.42.33

### Patch Changes

- Publish main commit `e390fa890d910d520308542a7ef95f72f16fcb35`.

## 2026.11.27-23.31.19

### Patch Changes

- Publish main commit `4d774628c2815ad0420b53b6f7ff0f503ea9c802`.
- 4d77462: Repair drones now heal the amount the original script computes, 2 for G1 and 4 for G2, at the end of every turn. The original passed an unassigned global and healed nothing; the port fixes that bug by owner decision.

## 2026.11.27-19.56.45

### Minor Changes

- aff4a0d: Record each bot's original drone shapes and offsets (`bots.*.droneMounts`, from `droneShapeName[n]` and `droneOffset[n]` after `PlayerData` inheritance) in the content pack, and give each bot bundle a `drone_<slot>` role for the shape of that slot.

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.
