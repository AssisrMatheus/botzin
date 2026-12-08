# @botzin/asset-pack

## 2026.12.8-16.13.22

### Patch Changes

- Publish main commit `f06f3e326678a2a5d96ec736a622c84f1fdc11ee`.

## 2026.12.3-20.33.25

### Patch Changes

- Publish main commit `a6ae398bd39e3df30e0df5d7aea27bde7732bf9d`.

## 2026.12.3-17.5.17

### Minor Changes

- 0ddebb6: Add independent, internal controls for generated normal, roughness and bump maps. The game streams only enabled material channels and preserves authored maps.

  Use the reviewed turn and damage glyphs, weapon pictures, radar, compass and reticles. Nearest-neighbor picks retain the original artwork at every quality.

### Patch Changes

- Publish main commit `0ddebb60880dabae4d141e07e32495e8a2513ee9`.

## 2026.12.3-16.13.41

### Minor Changes

- 3c87263: Choose the original world textures or a reviewed resolution tier in graphics settings. While playing, the scene keeps drawing each texture until its replacement is ready. Matches load combat effects in the background once the scene is ready.

### Patch Changes

- Publish main commit `3c87263f9dad6c93306c9e3357c7aa3fb3419922`.

## 2026.12.1-20.31.39

### Patch Changes

- Publish main commit `95eb0790c1309c36aa1ab97c2e73c1fa2380f32d`.

## 2026.11.28-21.57.0

### Patch Changes

- Publish main commit `08bdb1950db43294e84ff160fd6f20cd170e3ae1`.

## 2026.11.27-19.56.45

### Minor Changes

- aff4a0d: Record each bot's original drone shapes and offsets (`bots.*.droneMounts`, from `droneShapeName[n]` and `droneOffset[n]` after `PlayerData` inheritance) in the content pack, and give each bot bundle a `drone_<slot>` role for the shape of that slot.

### Patch Changes

- Publish main commit `aff4a0d9cf2a1be90801510c69bb972838548bde`.
