# Audio

> **Status:** Built (T-393: the scene makes the player in `scene.ts`, the tick fan-out calls `handleTick` first; T-387: the engine's context, the render kit's voice pool, listener binding and loops, and
> the match's audio module; T-394: the sound trigger queue (`scenes/match/trigger-queue.ts`, owned by `createMatchAudio`)). Page 14 of the
> [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md),
> [`asset-loading.md`](asset-loading.md) and [`pools.md`](pools.md). What the original plays for each event, and the
> distance model, as ported today: [`../shell.md`](../shell.md#audio).

Sound split between the engine and the scenes: one audio context for the page, everything else per scene.

## Engine

- **One `AudioContext` per engine**, created on the first user gesture (`keydown` or `pointerdown`), because a context
  created earlier logs a warning and stays suspended. It is never closed by a scene, only by the engine's disposal.
- Each voice on the context carries its own gain, including the master and channel volumes.
- Every agent-browser session runs muted (`--mute-audio`, AGENTS.md); tests read the Web Audio graph, never the
  speakers.

## Decoding

Sound files are fetched by the asset runtime like any file. Decoding to `AudioBuffer` needs a context: it runs when the
engine's context exists, for every sound bundle already loaded and for each one that arrives later. An `AudioBuffer`
does not belong to the context that decoded it, so decoding before the gesture with an `OfflineAudioContext` would let
blocking sounds be ready at `scene:ready`; in Chrome it is warning-free and plays after the gesture (answered below, T-371).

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

The match's sound cues (`handleTick`'s choice, the footsteps, the water sounds, thunder, `playOneShot`) write a trigger
into the sound queue (4096 slots: kind, profile index resolved at load, position, delay, a has-position flag) and do not
start a voice themselves (T-394). `frame.ts` `draw` drains it once per frame after the world and before the HUD and
render, in FIFO order; `player.play` then starts the voice with the delay against the frame's clock, so a scheduled sound
is still state checked against the frame clock (no timer). A sound starts in the frame whose `draw` drains it: the frame after a tick that the rollback pump ran on its timer
between frames, and not at all in a capture draw (`present` false returns before the drain; the cue waits for the next
presented frame). A positional cue whose position was not written (a bot-anchored cue whose bot left the snapshot)
starts nothing, as before. A loop a tick starts (`sink.startLoop`, `player.trackLoop`) is not queued and takes its voice
at once, so a one-shot the same tick wrote takes its voice later, in the frame's drain; below `VOICE_CAP` nothing
differs, and at the cap it is the one-shot that is dropped and logged, where the direct path dropped whichever sound came
last. A full queue drops the trigger and logs once (development); a trigger written once the scene is
disposing is dropped. The voice cap stays `VOICE_CAP` and its drop is still logged. Loops start at activate and stop at
dispose as before.

## Player volumes

The Master, Music and Sound Effects controls store percentages from 0 to 100 in the browser profile. A match takes
those values when it creates its sound player. A fresh profile starts each Classic volume bar at 25 (owner, 2026-11-27); saved
values win. The match scales each device channel from the original mix (master 100, music 60, sound effects 100,
`defaults.cs:51-53`), so a bar at its original value plays the original gain. Each cue multiplies its description volume
by the master percentage and the percentage of its channel. Music uses the Music control. Ambient emitters, moving loops and simulation cues use Sound Effects.
The music start delay, spatial attenuation and scene disposal still follow the sound and listener rules.

Development reads sounds from the dev route. Production looks up sound paths in the client's pinned assets index,
including bundles reused from an earlier version. An absent file is handled by the existing playback failure path.

## Positional audio setting

T-554 (owner, 2026-12-04). The player setting `positionalAudio` (`PlayerSettings`, both menus) changes one sound: the
blimp's engine loop (`SFX_Dirigible`, the tracked loop, `AudioActorHalfLooping3d`: reference 50, maximum 100).

- **Off** (the original): the loop's panner is `inverse` with the datablock's distances, and the per-tick gate sets its
  gain to 0 at or beyond the maximum. This is today's graph and gains, unchanged.
- **On**: the panner is `linear` with the same distances, so the gain falls from full at the reference distance to 0 at
  the maximum, with no step there. The gate stays.
- No other sound changes in either state.
- A stored change applies to the running loop on the next tick (`onPlayerSettingsChange`); the match stops following
  when it is disposed. The panner is written only when the model changes, and nothing allocates per tick.
- A profile without the field reads on when it has no `onboarding` record or the record says `modern`, and off for any
  other record: a Classic profile, and the browser harnesses, whose record (`e2e`) is not a choice, so their checks hear
  the original's sound. Onboarding stores
  Classic off and Modern on ([classic-menu.md](../../ui/classic-menu.md#onboarding)).
- Development and debug builds have the lever `audio.positional` (`setting`, `off`, `on`): `off` or `on` wins over the
  setting until the page reloads. A production build has no lever (INV-LEVERS-002).

## Today

Built by T-387 from `apps/game/src/audio/`, which is gone:

- `engine/audio-context.ts`: `createAudioContextSource`, the page's one context. `EngineContext.audio` offers
  `context()`, `onContext(listener)` (now when the context exists, else on the first `keydown` or `pointerdown`; it
  returns the unsubscribe) and `dispose()`, which only `createEngine`'s disposal calls, after the active scene and
  before the loop. Each sound's one gain node carries the description, master and channel volume product
  (`scenes/match/audio.ts` `soundOf`).
- `render-kit/audio/`: `voice-pool.ts` (a gain and a panner kept wired `panner -> gain -> destination`, 16 built up
  front, cap `VOICE_CAP` 64, a start past the cap is dropped with a log line; a source node is one-shot and made per
  start), `listener.ts` (the movable listener, `isBeyondMaxAt`, the pose write that only writes changes) and
  `sound-player.ts` (decode once per file, start through a voice, the fixed 3D loops silenced at their maximum distance,
  the tracked loops, disposal that stops and disconnects every voice). It takes a `Sound` (final volume, looping,
  distances) and positions in Torque coordinates, and imports nothing from `scenes/` or the snapshot.
- `scenes/match/audio.ts` (`createMatchAudio`): the choice of cue for each event in `handleTick` from
  `data/audio-table.ts`, the thunder (`playOneShot`), the blimp loop (the `blimp` option), the mission's emitters and music
  (`audio/mission-audio.ts`, read from the content), and the bots' footsteps and water sounds (`audio/footsteps.ts`,
  `audio/water-sounds.ts`, which read the snapshot). `audio/listener.ts` writes the followed entity's pose into the kit's
  listener. A match started after the page's first gesture finds the context and starts everything at once.

One change of behaviour that the shared context makes necessary: a listener binding writes all six pose params on its
first pose (the context outlives a scene and keeps the previous scene's pose), where the match's own binding wrote
only the non-zero ones; later writes are unchanged.

## Open

1. **Answered for Chrome (2026-11-19).** In a muted headed agent-browser on the RTX 3070, 21 distinct files from the match's `PROFILES` decoded with `OfflineAudioContext` before any user gesture (`navigator.userActivation.hasBeenActive` false). Chrome's own log (CDP `Log.entryAdded`, not the page console, which cannot see the intervention) held no autoplay warning for the decode; a realtime `AudioContext` started on the same page before the gesture then put "The AudioContext was not allowed to start..." in the same log, so the reader does see it. After a keypress all 21 buffer sources ended in a running realtime `AudioContext` with a nonzero signal (peak 2.87). Record: `work/t371/runs/v2/195b13d-debe205cb82c86a8/t371-audio-v2.result`. An experiment only; the match's realtime decode path is unchanged.

## Covers

- `apps/game/src/engine/audio-context.ts` the page's one `AudioContext`, created on the first gesture, closed by the engine's disposal (T-387)
- `apps/game/src/render-kit/audio/voice-pool.ts` the voice pool: reused gain and panner nodes, the cap (T-387)
- `apps/game/src/render-kit/audio/listener.ts` the listener binding and the maximum-distance test (T-387)
- `apps/game/src/render-kit/audio/sound-player.ts` decoding, starts through voices, fixed and tracked loops, disposal (T-387)
- `apps/game/src/render-kit/audio/audio-params.ts` the Positional audio setting, its lever and followers (T-554)
- `apps/game/src/scenes/match/audio.ts` the match's audio: cues from the tables per tick, thunder, blimp loop, mission sounds (T-387)
- `apps/game/src/scenes/match/audio.test.ts` the match's cue routing and player volume checks
- `apps/game/src/scenes/match/audio/` the part that reads the sim: footsteps, water sounds, mission audio, the listener's follow rule (T-387)
- `apps/game/src/scenes/match/tick-fanout.ts` the tick's order: sound, effects, HUD (T-393)
- `apps/game/e2e/warm-up-measurement.ts` the offline decode before the gesture and the realtime playback after it, measured (T-371)
- `apps/game/src/scenes/match/trigger-queue.ts` the sound queue (and the effect queue, effects.md) (T-394)
