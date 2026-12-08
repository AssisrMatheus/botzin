# @botzin/content-import

## 2026.12.8-16.13.22

### Patch Changes

- Publish main commit `f06f3e326678a2a5d96ec736a622c84f1fdc11ee`.

## 2026.12.3-20.33.25

### Patch Changes

- Publish main commit `a6ae398bd39e3df30e0df5d7aea27bde7732bf9d`.

## 2026.12.3-18.47.55

No changes in this release.

## 2026.12.3-17.38.1

No changes in this release.

## 2026.11.30-16.55.12

No changes in this release.

## 2026.11.28-19.42.33

No changes in this release.

## 2026.11.27-23.31.19

### Patch Changes

- Publish main commit `4d774628c2815ad0420b53b6f7ff0f503ea9c802`.
- 4d77462: Repair drones now heal the amount the original script computes, 2 for G1 and 4 for G2, at the end of every turn. The original passed an unassigned global and healed nothing; the port fixes that bug by owner decision.

## 2026.11.27-19.56.45

### Minor Changes

- aff4a0d: Record each bot's original drone shapes and offsets (`bots.*.droneMounts`, from `droneShapeName[n]` and `droneOffset[n]` after `PlayerData` inheritance) in the content pack, and give each bot bundle a `drone_<slot>` role for the shape of that slot.

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.
