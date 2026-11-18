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

| Folder               | Holds                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scenes/match/`      | the scene module (`scene.ts`), `resolve.ts`, the URL form of the params (`url-params.ts`), `plan-assets.ts`, `state.ts`, the camera rig, the controls, the HUD wiring and feeds (`hud-wiring.ts`, `hud-feeds.ts`, `match-hud*`)                                                                                                                                                                                          |
| `scenes/match/sim/`  | the lobby's choices and their URL reading rules (`bot-count.ts`, `difficulty.ts`, `items.ts`, `map-param.ts`), the dev scenario (`scenario.ts`, `scenario-load.ts`), the sim's WebAssembly session and its bridges (`sim-wasm.ts`), the match setup (`match-setup.ts`), the shapes blob (`shape-blob.ts`), the fixed loop and the tick driver, the input source, the scripted inputs and aim, the frame and input blocks |
| `scenes/match/net/`  | the room, the transport choice, the net link and driver, chat over the link                                                                                                                                                                                                                                                                                                                                              |
| `scenes/match/data/` | the match's tables (`audio-table.ts`, `ambient-table.ts`)                                                                                                                                                                                                                                                                                                                                                                |

What each module does stays in the specs and research it cites today (shell.md for the match loop, ADR 0024 and ADR
0029 for the frame and input blocks, `docs/research/camera.md` and `controls.md`); this page gains the scene's own
contract below (params, `resolve`, state and assets, T-378); the registered scene follows in T-379.

## Params

`SceneParams.match` (`scenes/params.ts`) is the match's contract with whoever starts it. It is plain data
([scene-management.md](../engine/scene-management.md#scenes-and-their-params)).

| Field      | Holds                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `versions` | the sim, client and assets versions the match runs                                                                                                            |
| `map`      | the mission stem (`world_1`, `iceland`)                                                                                                                       |
| `room`     | null for a local hot-seat match; else the page's room fragment, the `host` flag and the relay URL the page names. The fragment holds the secret (INV-NET-003) |
| `setup`    | the lobby's choices every peer starts from: the seed pair, bots per player (1 or 2), the difficulty, the item keys, a dev scenario (JSON or a file name)      |
| `debug`    | the test knobs: `script`, `aim`, `idle`, `shots`, `lagMs`, `clock` (`manual` or `real`). They change how a page drives or times the match, never a rule       |

A page URL carries them as `?match&map=&seed=&seed2=&bots=&difficulty=&items=&scenario=`, the knobs
`&script=fire&aim=enemy&idle=&shots=&lag=&clock=manual`, `&host`, `&relay=` and the `#r=<room>&s=<secret>` fragment.
One function reads that form, `matchParamsFromUrl` (`scenes/match/url-params.ts`), with each lobby choice's own reading
rule (`sim/bot-count.ts`, `difficulty.ts`, `items.ts`, `map-param.ts`). The shell passes the query and the fragment
through untouched (`shell/match-input.ts`): no match rule or default lives on the shell side.

The other URL switches (`?debug`, `?inspector`, `?labels`, `?leak`, `?preset`, `?camera`, `?pose`) are not params yet;
the match still reads them from the page URL until the levers follow the scene (T-391) and the debug seam moves (T-393).

## Resolve

`resolve` (`scenes/match/resolve.ts`) turns untrusted input into the data the match is created from, or returns the
`Error` that makes the input unusable. In order:

1. **Narrow.** Input with a `url` (`search` and `hash`) is read as the URL form; any other input must already have the
   params' shape. Either way every field is then checked by one rule: types, a map that is a plain stem, 1 or 2 bots,
   a known difficulty, at least one item key of letters and digits, a seed of two `u32` values, whole non-negative
   `idle` and `shots`, a finite non-negative `lagMs`. A value that fails is a `MatchInputError` naming the field; it
   is never replaced by a default. A number the URL does not hold as a number is refused here, not at the first tick.
2. **Versions.** A `client` or `assets` other than the page's is a `VersionMismatchError`
   ([scene-management.md](../engine/scene-management.md#versions-on-every-transition)). The sim must be `dev`: a
   released sim is fetched and checked from T-392 on.
3. **Room and transport.** No room request is the local match. A fragment joins its room and `host` makes a fresh one;
   a fragment that is present but unusable is an error, never a local match. A networked match gets its transport plan
   from the `planTransport` capability (the build's configuration, the relay the params name and whether the page
   joins or hosts); a bad configuration fails here, before anything connects. A local match plans none.
4. **Scenario.** A named scenario is fetched through the `fetchText` capability under the transition's signal and
   parsed ([scenarios](../../../architecture/scenarios.md)); a refusal is the error.
5. **Setup.** The setup document the sim starts from is built from the params alone (`sim/match-setup.ts`
   `hotSeatSetup`); no module remembers a choice between two matches.

The result (`MatchData`) holds the checked params, the room choice, the setup document and the transport plan. Until
the match is a registered scene (T-379), `renderer/match-engine.ts` calls `resolve` itself, filling the page's
versions into a URL input as the manager will, and builds the match from the data.

## State

The match's discrete state is one pure file, `scenes/match/state.ts` ([state.md](../engine/state.md)): its phase
(`playing`, then `over` when the simulation ends the match or `stopped` when a failure does), the network status the
panel shows (`local`, or `waiting`, `failed`, `playing`, `left`), the failure message, the room's public id and the
`Versions` it was loaded with. Whether this device holds the match's active-match record is derived
(`selectHoldsRecord`: the status is `playing` and the phase is `playing`), so it is not a field.

The rules are the ones `renderer/match-engine.ts` applies today in its own variables (`netStatus`, `recordActive`,
`joined`, `left`, `stop`), which the reducer replaces when the net session is cut out (T-381):

- **Join.** The opponent's first join (from `waiting` or `failed`) shows `playing` and, while the match still runs,
  writes the record: the room id and the versions, never the secret (INV-NET-003,
  [versions](../../release/versions.md#carrying-the-versions)). A second join, or a peer that leaves and comes back,
  changes nothing: it does not restart the match. A local match ignores a join and writes no record.
- **Leave.** A leave while the status is `playing` shows `left`, also after the match is over or stopped, and clears a
  record the device still holds. A leave in any other status changes nothing.
- **Connection failure.** It shows `failed` only while the status is `waiting`.
- **Over and stop.** `over` follows only `playing`. A stop sets the failure message at any time, and a later failure
  replaces it. Each clears the record once; the engine's second, idempotent clear at a later leave is not repeated.
- Effects are plain data: `writeActiveMatch`, `clearActiveMatch`, `publishNet`.

## Assets

`scenes/match/plan-assets.ts` is the match's `planAssets`. Both lanes are empty while the match fetches each file from
the dev server's `/__dev/` routes ([asset-bundles.md](../engine/asset-bundles.md)); the world boot (T-389) and the dev
assets index (T-392) make the plan a function of the resolved map.

## Covers

- `apps/game/src/scenes/match/` the match scene's files (moved by T-376; the scene's composition follows in T-377 to T-393)
- `apps/game/src/shell/match-input.ts` the URL input the shell hands the match
