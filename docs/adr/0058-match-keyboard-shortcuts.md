# ADR 0058: TanStack Hotkeys for the match keyboard

> **Status:** Proposed, 2026-11-21 (T-485)

## Context

The owner requested portable commands, editable sequences, conflict detection and exclusive dialog scopes. The existing match device converts inputs to the fixed simulation input layout. The DOM HUD uses Solid 2.

## Decision

Use TanStack Hotkeys core in the game workspace. Share its app hotkey store, manager and recorder between the input device and Solid HUD. Use Solid's component lifecycle to scope registrations and synchronize the editor. Save overrides in origin-local browser storage. The simulation receives the same command regardless of its keyboard binding.

## Alternatives

The published Solid adapter 0.25.2 requires Solid 1.7 or later in the 1.x line. Its lifecycle dependency conflicts with the app's Solid 2.0.3. A hand-written DOM shortcut manager would duplicate platform, conflict and sequence handling.

## Consequences

The app owns a Solid 2 binding for the core store and keyboard scopes. Physical movement keys follow the keyboard cluster, and layout-based commands use the character typed. Modifier display follows the OS. The browser controls delivery of reserved system shortcuts.
