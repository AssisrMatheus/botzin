# Lobby scene

> **Status:** Built

## Map and camera

Each mount chooses one mission from the served content document. A container can supply a mission ID to reproduce a
shot. Its first authored spawn anchors the camera and the centre of the lineup. The shared world renderer loads the
mission sky, lighting, terrain, water, statics and interiors. Each member stands on the ground under their slot.
The camera fits the ordered row to the canvas aspect. The container owns the canvas layout and the interactive menu.

## Appearance

The container supplies every party member, including the local player, in display order. Member IDs are unique.
The choices callback supplies the converted player and weapon directory names from the shape bundle and the shared
player idle and gesture clip names. Each member owns a posed player clone. An optional weapon attaches to its mount
node. The renderer advances clips and environment animation on presentation time. The settings callback supplies
the render stack's graphics controls.

## Lifetime

Mount returns update and dispose handles immediately. The canvas stays hidden until a complete lineup and map draw.
An update during preparation supersedes the older party snapshot. The last complete lineup remains visible while
replacement appearances load. Load errors reach the container through its error callback. Disposal stops frames,
aborts pending requests and releases owned resources when outstanding decoders return.

## Covers

- `apps/game/src/scenes/lobby/`
