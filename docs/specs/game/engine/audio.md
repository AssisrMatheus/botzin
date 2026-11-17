# Audio

> **Status:** Planned. Page 14 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md),
> [`asset-loading.md`](asset-loading.md) and [`pools.md`](pools.md). What the original plays for each event, and the
> distance model, as ported today: [`../shell.md`](../shell.md#audio).

Sound split between the engine and the scenes: one audio context for the page, everything else per scene.

## Engine

- **One `AudioContext` per engine**, created on the first user gesture (`keydown` or `pointerdown`), because a context
  created earlier logs a warning and stays suspended. It is never closed by a scene, only by the engine's disposal.
- The master gain and the channel gains (the original's `$pref::Audio::channelVolume*`) hang off it.
- Every agent-browser session runs muted (`--mute-audio`, AGENTS.md); tests read the Web Audio graph, never the
  speakers.

## Decoding

Sound files are fetched by the asset runtime like any file. Decoding to `AudioBuffer` needs a context: it runs when the
engine's context exists, for every sound bundle already loaded and for each one that arrives later. An `AudioBuffer`
does not belong to the context that decoded it, so decoding before the gesture with an `OfflineAudioContext` would let
blocking sounds be ready at `scene:ready`; whether that is warning-free in Chrome is open (below).

## Scene

- **Listener.** The scene says where the listener is, once per frame, from its camera rig or the entity the sim
  follows (the match's rule today). It re-reads the camera after a rig's `onCameraChange`.
- **Voices.** Each scene owns a voice pool ([pools.md](pools.md)): a source node and its panner, reused. The cap on
  concurrent voices is the scene's; when the cap drops a sound, it logs that, never silently.
- **Sound triggers, mixed per frame.** Sounds to start are written into a preallocated **sound trigger queue** (fixed
  capacity, fields written in place: sound index, position, profile index, plus a count), by the driver or the effect
  runner; no object is created per sound. The scene drains it once per frame at a fixed point, so distance culling and
  merging two starts of the same buffer in one frame decide globally, then sets the count to 0.
- **Scheduled sounds are state.** A sound due later (the original's `schedule(1000, playAudio, …)` for the death
  explosion) is a due time stored in the scene's state and checked against the frame clock, never a `setTimeout`.
  Where precision below a frame matters, `source.start(when)` on the audio clock is the tool, never a JS timer.
- **Loops** (mission emitters, music) start when the scene activates and stop when it is disposed; their distance
  gating is checked per tick or per frame by the scene, as today.
- **Disposal** stops every voice and loop and disconnects every node the scene created.

## Today

`apps/game/src/audio/` (`audio-table.ts`, `ambient-table.ts`, `listener.ts`, `match-audio.ts`) is the match's audio,
wired at one point in `match-engine.ts`. The tables (what the original plays) stay as data; `match-audio.ts` splits
into the engine's context and the match scene's listener, voices and loops.

## Open

1. Is decoding with an `OfflineAudioContext` before the first gesture warning-free in Chrome, and are its buffers
   playable in the later realtime context? To be measured before relying on it.
