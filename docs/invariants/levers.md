# Invariants: levers (tweakable parameters)

> **Status:** Built

A **lever** is anything that lets a human or an agent change a design parameter without an edit-save-reload cycle,
see the result at once, and copy the chosen value back into source. How the port builds them:
[`../architecture/levers.md`](../architecture/levers.md).

## INV-LEVERS-001: Tunable parameters are exposed as grouped levers in dev and debug builds only

> **Status:** Active · **Decided:** 2026-11-07, owner rule · **Amended:** 2026-11-21, owner decision on Classic geometry detail

Wherever a parameter is worth tuning (rendering, presets, lighting, fog, post effects, camera, HUD layout, motion,
audio, performance knobs), it is exposed as a lever, in named groups, when the app runs in development or in debug
mode. Levers never ship active in a production build. The source stays the single source of truth: a lever's
defaults are the values in source, and a chosen value becomes permanent only by being written back into source.

A lever never changes what the deterministic simulation reads during a networked match. Values recovered from the
original keep the original's value as their default, and the Classic preset's values stay fixed by evidence.
The owner approved one exception for
[Geometry detail](../modern-rendering/quality-tiers.md#geometry-detail). Classic defaults to a multiplier of 1.5
on the original's geometry LOD thresholds. A multiplier of 1 is available for original-threshold comparisons.

## INV-LEVERS-002: Agents drive levers through debug console commands, never by clicking

> **Status:** Active · **Decided:** 2026-11-07, owner rule; refined the same day by the owner: console commands, not
> clicks, and only in debug mode

An agent reads, sets and exports levers by calling console commands directly (from the browser automation tool,
INV-PLATFORM-006), never by clicking or dragging panel controls. Every lever a panel shows is reachable through those
commands, and the current values can be exported as JSON to copy back into source.

The commands, like the panels, exist only in debug mode: a development or debug build. A production build players
use contains neither the commands nor the panels, and no URL parameter, storage value or console call can turn them
on there. Live players cannot tweak what they should not have access to.
