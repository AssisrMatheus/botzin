# The match scene

> **Status:** Partly built. The match's files sit in `scenes/match/` (T-376); the scene itself, its state, driver,
> camera rig, sim loop, net session, audio and effects are cut out of `renderer/match-engine.ts` by T-377 to T-393
> ([T-370](../../../tasks/open/T-370-match-scene.md)). Written per [file-layout.md](../engine/file-layout.md):
> "`scenes/<name>/`: that scene's own spec, written when the scene is specified".

The match is the scene that plays one game: it loads a map and its content, runs the simulation (local, or networked
through the rollback session), drives the render kit's views from each snapshot, and owns its camera rig, HUD wiring,
audio and effects. It follows the engine series: [engine-and-scene.md](../engine/engine-and-scene.md) for its lifecycle,
[scene-management.md](../engine/scene-management.md) for its params and registration, [state.md](../engine/state.md)
for its discrete state, [render-kit.md](../engine/render-kit.md) and [animation.md](../engine/animation.md) for what it
draws, and [principles.md](../engine/principles.md) throughout.

## Layout

| Folder               | Holds                                                                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scenes/match/`      | the camera rig, the controls, the HUD wiring and feeds (`hud-wiring.ts`, `hud-feeds.ts`, `match-hud*`)                                                                                                                                              |
| `scenes/match/sim/`  | the sim's WebAssembly session and its bridges (`sim-wasm.ts`), the match setup (`match-setup.ts`), the shapes blob (`shape-blob.ts`), the fixed loop and the tick driver, the input source, the scripted inputs and aim, the frame and input blocks |
| `scenes/match/net/`  | the room, the transport choice, the net link and driver, chat over the link                                                                                                                                                                         |
| `scenes/match/data/` | the match's tables (`audio-table.ts`, `ambient-table.ts`)                                                                                                                                                                                           |

What each module does stays in the specs and research it cites today (shell.md for the match loop, ADR 0024 and ADR
0029 for the frame and input blocks, `docs/research/camera.md` and `controls.md`); this page gains the scene's own
contract as T-378 (params, `resolve`, state) and T-379 (the registered scene) build it.

## Covers

- `apps/game/src/scenes/match/` the match scene's files (moved by T-376; the scene's composition follows in T-377 to T-393)
