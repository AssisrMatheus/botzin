# @botzin/graphics-presets

## 2026.12.8-16.29.23

### Patch Changes

- Publish main commit `c4af13ead4a260d9b9a293022b74d91e78b89f01`.

## 2026.12.8-14.24.26

### Patch Changes

- Publish main commit `91dd32807899790afa559f55984b2cc7e79298d1`.

## 2026.12.3-16.13.41

### Minor Changes

- 3c87263: Choose the original world textures or a reviewed resolution tier in graphics settings. While playing, the scene keeps drawing each texture until its replacement is ready. Matches load combat effects in the background once the scene is ready.

### Patch Changes

- Publish main commit `3c87263f9dad6c93306c9e3357c7aa3fb3419922`.

## 2026.12.2-21.30.52

### Patch Changes

- Publish main commit `c7ab51984457f16425cfde199bbf38e2a539b8a9`.
- c7ab519: Draw the swamp ground fog only at Volumetrics quality high and ultra, denser at ultra.

## 2026.12.2-20.57.51

### Patch Changes

- Publish main commit `9479d87dc9af89e76bd34c9322ff5d25578e7dd8`.
- 9479d87: Make the swamp ground fog denser and brighter, and let bots and projectiles carve trails through it from Volumetrics quality medium.

## 2026.12.2-20.15.3

### Minor Changes

- 03f369d: Add low-lying ground fog to the swamp map on Modern Volumetrics quality medium, high and ultra, with GPU bot disturbance trails on high and ultra.

### Patch Changes

- Publish main commit `03f369df656699da22373857150e7d3b04b87648`.

## 2026.11.30-2.48.34

### Minor Changes

- 15607f9: Modern graphics are cleaner: restrained bloom, no white specks on high and ultra particles, matte terrain and painted surfaces, water, acid and lava that keep the original's surface, and a colour mood per map.

### Patch Changes

- Publish main commit `008701591295c7412cf672d41718cd09c3ca3ba9`.

## 2026.11.28-19.29.37

### Patch Changes

- 8450c9a: The detail fade between object detail levels is now always on, in every preset including Classic, and the Detail fade option is gone from the Video settings.
- Publish main commit `3e9e2d31743862256a9b20bb0a9f3b9fadf6fb9b`.

## 2026.11.28-17.15.36

### Minor Changes

- 260e63e: Objects no longer pop when they change detail level in Modern graphics. When a tree, prop, bot or weapon changes level, the old and new models now cross-fade with a short dither (a quarter of a second). The new **Detail fade** option in Video settings turns it on or off. Classic keeps the original game's instant swap.

### Patch Changes

- Publish main commit `a4a987e05cc8fb8d35e706d020422b4b62b5fd24`.

## 2026.11.27-16.52.11

### Patch Changes

- 9f44016: Hide depth of field in graphics options and keep the scene sharp even when an older preset enables it.
- Publish main commit `184c664ce7a565490100341bd4a24d3599fbd96f`.
