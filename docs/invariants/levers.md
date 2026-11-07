# Invariants: levers (tweakable parameters)

> **Status:** Built

A **lever** is anything that lets a human or an agent change a design parameter without an edit-save-reload cycle,
see the result at once, and copy the chosen value back into source. How the port builds them:
[`../architecture/levers.md`](../architecture/levers.md).

## INV-LEVERS-001: Tunable parameters are exposed as grouped levers in dev and debug builds only

> **Status:** Active · **Decided:** 2026-11-07, owner rule

Wherever a parameter is worth tuning (rendering, presets, lighting, fog, post effects, camera, HUD layout, motion,
audio, performance knobs), it is exposed as a lever, in named groups, when the app runs in development or in debug
mode. Levers never ship active in a production build. The source stays the single source of truth: a lever's
defaults are the values in source, and a chosen value becomes permanent only by being written back into source.

A lever never changes what the deterministic simulation reads during a networked match. Values recovered from the
original keep the original's value as their default, and the Classic preset's values stay fixed by evidence.

## INV-LEVERS-002: Levers are readable and drivable by agents as well as humans

> **Status:** Active · **Decided:** 2026-11-07, owner rule

An agent can read every lever's current value and set it without a human, from the browser automation tool
(INV-PLATFORM-006) or the URL, and can export the current values as JSON to copy back into source. A lever that only
a human can operate does not meet this rule.
