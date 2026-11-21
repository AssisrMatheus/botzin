# Demo recording, 2026-11-21

> **Status:** Built

F3 and F4 capture browser match frames from the local and rollback tick drivers. The recordings page opens a saved
demo through the regular match scene. See the [recording and playback spec](../specs/game/scenes/match.md#recording-and-demo-playback)
and the [original evidence](../research/controls.md#recording-and-demo-playback).

The binding attachment lives in the match scene's activation. The parent keyboard task owns the editor and shortcut
routing. F3 and F4 are direct bindings outside the original remap table. Playback has its own release-only listener
and skips the live gameplay input listeners.

Browser demos persist in IndexedDB. Torque `.rec` compatibility needs the original's game connection, packet and
ghost layouts. The ranked replay format remains the separate confirmed-input log.
