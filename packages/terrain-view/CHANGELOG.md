# @botzin/terrain-view

## 2026.12.3-20.33.25

### Patch Changes

- Publish main commit `a6ae398bd39e3df30e0df5d7aea27bde7732bf9d`.
- Updated dependencies
  - @botzin/terrain@2026.12.3-20.33.25

## 2026.12.3-17.5.17

### Patch Changes

- 0ddebb6: Add independent, internal controls for generated normal, roughness and bump maps. The game streams only enabled material channels and preserves authored maps.

  Use the reviewed turn and damage glyphs, weapon pictures, radar, compass and reticles. Nearest-neighbor picks retain the original artwork at every quality.

- Publish main commit `0ddebb60880dabae4d141e07e32495e8a2513ee9`.

## 2026.12.1-16.20.26

### Patch Changes

- 2b02b9a: Bots now stand with their feet on the ground. On slopes the body settles onto the terrain and each leg bends so both soles rest on it, on every bot, near and far. A new "Foot IK" option turns the leg bending off.

## 2026.11.30-2.48.34

### Patch Changes

- 15607f9: Modern graphics are cleaner: restrained bloom, no white specks on high and ultra particles, matte terrain and painted surfaces, water, acid and lava that keep the original's surface, and a colour mood per map.
- Publish main commit `008701591295c7412cf672d41718cd09c3ca3ba9`.
