# The match scene

> **Status:** Built (T-393 deleted `renderer/match-engine.ts`): the scene composes its own modules
> ([T-370](../../../tasks/done/T-370-match-scene.md)). Written per [file-layout.md](../engine/file-layout.md):
> "`scenes/<name>/`: that scene's own spec, written when the scene is specified".

The match is the scene that plays one game: it loads a map and its content, runs the simulation (local, or networked
through the rollback session), drives the render kit's views from each snapshot, and owns its camera rig, HUD wiring,
audio and effects. It follows the engine series: [engine-and-scene.md](../engine/engine-and-scene.md) for its lifecycle,
[scene-management.md](../engine/scene-management.md) for its params and registration, [state.md](../engine/state.md)
for its discrete state, [render-kit.md](../engine/render-kit.md) and [animation.md](../engine/animation.md) for what it
draws, and [principles.md](../engine/principles.md) throughout.

## Layout

| Folder                | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scenes/match/`       | the scene module (`scene.ts`), `resolve.ts`, `plan-assets.ts`, `state.ts`, the driver (`driver.ts`), the camera rig, the controls, the HUD wiring and feeds (`hud-wiring.ts`, `hud-feeds.ts`, `match-hud*`; the feed also derives the HUD events of [`specs/ui/hud.md`](../../ui/hud.md#events) on state change, `hud-events.ts`, ADR 0040), the HUD (`hud.ts`, `hud/`), and the world (`world.ts`)                                                                                     |
| `scenes/match/sim/`   | the lobby's choices and their URL reading rules (`bot-count.ts`, `difficulty.ts`, `items.ts`, `map-param.ts`), the dev scenario (`scenario.ts`, `scenario-load.ts`), the sim's WebAssembly session and its bridges (`sim-wasm.ts`), the match setup (`match-setup.ts`), the shapes blob (`shape-blob.ts`), the fixed loop and the tick driver, the sim loop (`sim-loop.ts`), the boot files (`sim-files.ts`), the input source, the scripted inputs and aim, the frame and input blocks |
| `scenes/match/world/` | what only the match draws of its map: the scene objects (`match-scene-objects.ts`, `world-scene-objects.ts`, `world-effects.ts`, `movie-pose.ts`, `map-scenery.ts`), the sun flare (`sun-flare*.ts`), the replicated shapes (`match-replicas.ts`, `replicated-shapes.ts`), the precipitation, the projected shadows (`projected-shadow*.ts`) and the world's emitters (`world-emitters.ts`), each with its tests                                                                        |
| `scenes/match/net/`   | the room, the transport choice, the net link and driver, chat over the link                                                                                                                                                                                                                                                                                                                                                                                                             |
| `scenes/match/data/`  | the match's tables (`audio-table.ts`, `ambient-table.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                               |

What each module does stays in the specs and research it cites today (shell.md for the match loop, ADR 0024 and ADR
0029 for the frame and input blocks, `docs/research/camera.md` and `controls.md`); this page gains the scene's own
contract below (params, `resolve`, state and assets, T-378); the registered scene follows in T-379.

## The scene

`scenes/match/scene.ts` exports the one definition the registry loads. It is **exclusive**: the previous scene is
disposed before the match's assets load (ADR 0016). `create` builds the match's body on the engine's renderer and
KTX2 loader, hands its seams (`match`, `net`, `resources`) to the debug capability record when there is one, and
returns the scene the manager drives:

- `frame(info)`: one frame of the engine's loop. The delta is the loop's, clamped to 250 ms (a longer gap is a stall,
  not play time); the animation clock under the real clock is the loop's elapsed time. Under the manual clock the body
  feeds its fixed loop through the seam's `advance`, as before.
- `activate()`: attaches the bus bindings (reset, labels, pause), the viewport subscription, the key listeners and the
  chat's gesture commands, then fits the viewport. The first loop frame that draws a live snapshot publishes `renderer/ready`.
- Limit fps at Target fps (T-456): `create` attaches the body's graphics settings to the engine loop's frame cap
  (`loop.setFrameCap`) and detaches it with the scene, so the cap never outlives the match; all-classic leaves the
  loop uncapped ([`modern-rendering/dynamic-resolution.md`](../../../modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456)).
- `dispose()`: detaches them and releases everything the body created. The renderer, the KTX2 loader, the loop and the
  `pagehide` handling are the engine's.

The one-file body is gone (T-393). `create` composes the match in `scenes/match/scene.ts` (`composeMatch`, over an
injectable `matchModules` record so a unit test checks the order and arguments of the wiring without a renderer): the
boot files and world (`sim/sim-files.ts`, `world.ts`), the sim loop and entities (`sim/sim-loop.ts`, `driver.ts`), the
audio (`audio.ts`, below), the effects, the net session, the tick fan-out (`tick-fanout.ts`), the frame and draw
(`frame.ts`), the activation and viewport sync (`activation.ts`), the two teardowns (`teardown.ts`) and the warm-up
(`warm-up.ts`). The GPU timing (`gpu-timing.ts`) and the debug seam (`debug-seam.ts`: `match`, `net`, `resources` and
the Inspector's panels) are dynamic imports behind `DEBUG_BUILD`; a production build contains none of them, nor the dev
camera's and dev pose's parsers, which the scene hands to the rig and the driver from the seam module only.
A host shares its room through the page's
`shareRoom`, and a version reload goes through the page's `replace`: the match reads and writes no URL.

The effects left the body (T-386): `scenes/match/scene.ts` builds the decals, the footprint kit and the cannon's effects, then hands
them with the lightning to `createMatchEffects` and calls `onTick`, `advance`, `reset` and `dispose` on it; the kits are in
`render-kit/effects/`.

The match's lever groups (`camera`, `effects`, `trajectoryAid`, `lightning`, `missionAreaWall`, `skyBans`, `skyClouds`,
`sunFlare`, `bloom`, `tone`, `grade`, `radar`, `detailFade`, `groundDrop`, `audio`; names and keys unchanged) are listed in `scenes/match/match-params.ts`. The
scene binds them when it activates, before its body activates, through the binder in `context.debug.levers`, and
registers every unbinder on the scope's disposer ([scene-levers](../engine/scene-levers.md#rules)). With no binder it
binds nothing.

In a debug build behind `?debug`, params carrying `debug.devScene` (`?sink`, `?feature=<name>`) make `create` build a
validation scene instead of the match (`scenes/match/validation/`, a dynamic import behind the build gate; it runs the
match's composition over its own modules): [`validation.md`](validation.md#routing). `resolve` narrows the request
like every debug switch.

## Sandbox controls

Start a local sandbox with `?match&type=sandbox&debug&inspector`. The Inspector groups actions by roster, supplies
and turns. Choose the team and shape to add a bot, or select a living team member to kill. Supplies grant a weapon to
a bot or spawn a field item near it. Turn controls select a player for one turn or repeatedly until the loop is
cleared. The same actions are available through `window.botzin.sandbox`.

`sandbox.state()` lists the loaded bot definitions, weapons, care packages, players and living bots. A command
returns `queued` until the next simulation tick. Read `sandbox.state().status` or the Inspector status for the
result. Forcing a turn clears a previous loop. **Resume rotation** lets the current player finish their turn
before the usual rotation continues.

A production client can start or join a sandbox room (solo or multiplayer) and use its Escape menu controls. Direct local sandboxes (`?match&type=sandbox` without a sandbox room) require a development
or debug build. Demo and validation scenes always use ordinary match rules. The simulation checks the type fixed at
session creation before accepting a debug command. Ranked validation rejects sandbox setups, and a sandbox records no
replay (INV-NET-006). Scene disposal releases the controls and the bus binding, and a match restart starts with the
original setup.

### Sandbox rooms

A room whose match URL carries `type=sandbox` starts both peers' rollback sessions as sandboxes. Either player may
issue the same commands, and both peers apply each one after the same tick:

- The local peer stamps a command on its newest input tick whose frame has not been sent yet. The command then travels
  with that frame in the rollback message, under the optional `cmds` field (`packages/sim/src/net/message.rs`).
- Both peers apply the tick's commands after the tick, the lower client id's first. A command that arrives late rolls
  the match back like a late input. Prediction never guesses a command.
- A tick carries up to four of a peer's commands and up to sixteen may wait. Further commands are refused with code 17.
- Commands go to the rollback session only. Before the opponent joins, the route answers that the shared sandbox has
  not started, and the waiting local session is never changed.
- A peer's status reports its own commands once their tick is confirmed: `Queued`, then `Applied` or the simulation's
  refusal.

An ordinary room cannot be turned into a sandbox by a peer. A normal session refuses to queue a command and ignores
any it receives. The two session kinds also salt their exchanged checkpoint hashes differently, so a sandbox peer
facing a normal one stops as a desync at the first checkpoint, tick 30.

The operator panel talks to the match over the game bus, with no `?debug` or Inspector
(`scenes/match/sandbox-bus.ts`). A `sandbox/query` gets a `sandbox/view` of the content, the living bots, the
connected players and the status. A `sandbox/command` is narrowed to the six operator commands, rebuilt from their
known fields, queued, and answered with a view. Only a sandbox match binds the bus. On a `?debug` page the Inspector
groups and `window.botzin.sandbox` use the same route.

## Recording and demo playback

The game has no player-facing recording, playback or screenshot controls.

## World and boot

`loadSimFiles(map)` (`scenes/match/sim/sim-files.ts`) fetches what a match boots from: the content document, the sim
module, the terrain document and the shapes blob. A mission that places a terrain block also fetches its material data
and the terrain module, which has separate instances for the height field and materials. A mission without a terrain
block (for example `world_2`) carries an empty terrain document. Its world builds the sky, interiors and statics without
a height field, terrain mesh, or terrain lightmap. Each route is fetched once. A missing or wrong-typed part is a
`SimFileError` naming its part and problem, and a terrain module error is returned as reported.

A shapes document with zero bytes is refused at boot: the simulation's legacy API treats absent collision bytes as
terrain-only. A valid MessagePack map is required, including an encoded empty map for a map without shape assets.

`loadSimWasm` caches the latest compiled `WebAssembly.Module` promise by the digest of the exact supplied bytes.
Concurrent same-build loads and rematches reuse compilation; each load instantiates separate memory and exports.
Changed bytes compile anew, and a rejected compilation is evicted for retry.

`createMatchWorld` (`scenes/match/world.ts`) builds, in this order, the texture selections, the render stack, the
projected shadows, the map world, the bot model, the replicated shapes, the scenery, the precipitation (one `Precipitation`
per rule whose drop texture loads), the mission wall, the scene objects and the foliage (only where the map has a
replicator), then the Modern switch, the tone grade and the planted leak (debug builds), and adds the parts to the scene.
Every part registers its release with one disposer; `dispose` runs them last created first, and a failure part-way
releases what was built and returns the error. The foliage billboards' geometry and material and the loaded models of
the scene objects (the dirigible, static scenery, the actors) are freed with the world (T-390); before, they stayed on
the device after a reload. A map without an optional part builds without it and draws no placeholder.
Static scenery resolves its model from each `StaticShapeData.shapeFile` and loads each distinct model once.
The scene objects also supply steady [outdoor panel lights](../../../modern-rendering/emissives.md#outdoor-panel)
to the world's static emitter list.

The world's part of a frame is three calls the body makes at the places it always made them: `update` (the map world, the
scene objects, the drops), `syncFilter` (the underwater stage) and `finish` (the tone grade, then the projected shadows).
The map world takes its numbers through the `WORLD_*` cells of `render-kit/world/world-view-cells.ts` (the canvas height,
the detail height, the frame's milliseconds), so no double is passed boxed: `statics.update` reads the detail height and
`projectedShadows.update` the milliseconds from the cells. The debug switches (`fogStart`, `fullTerrain`,
`interiorHazeOnly`, `skyCloudPreview`, `preset`) are params of the match (`readWorldSwitches`); the world reads no URL.
The world also holds the per-setting graphics state over its pipeline (`graphics`, ADR 0050), created right after the
render stack with every setting at `classic`; it changes nothing until a lever or command sets a setting.

## Params

`SceneParams.match` (`scenes/params.ts`) is the match's contract with whoever starts it. It is plain data
([scene-management.md](../engine/scene-management.md#scenes-and-their-params)).

| Field      | Holds                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `versions` | the sim, client and assets versions the match runs                                                                                                            |
| `map`      | the mission stem (`world_1`, `iceland`)                                                                                                                       |
| `room`     | null for a local hot-seat match; else the page's room fragment, the `host` flag and the relay URL the page names. The fragment holds the secret (INV-NET-003) |
| `setup`    | the lobby's choices every peer starts from: the seed pair, bots per player (1 or 2), the difficulty, the item keys, a dev scenario (JSON or a file name)      |
| `debug`    | the test knobs and debug switches, below. They change how a page drives, times or inspects the match, never a rule                                            |

**The page reads the URL; the match receives params** ([the shell](../shell.md#the-page-url)). A match URL is
`?match&map=&seed=&seed2=&bots=&roster=&difficulty=&items=&scenario=&sim=`, `&host`, `&relay=` and the `#r=<room>&s=<secret>`
fragment, plus the knobs and switches of `debug`:

| `debug` field            | URL                             | Is                                                                                                                     |
| ------------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `script`, `aim`          | `script=fire`, `aim=enemy`      | fire by script; turn towards the other bot and bracket                                                                 |
| `idle`, `shots`          | `idle=`, `shots=`               | own turns left to the turn clock; shots the script fires                                                               |
| `lagMs`                  | `lag=`                          | milliseconds every received rollback frame is held back                                                                |
| `lagJitterMs`, `lagLoss` | `jitter=`, `loss=`              | extra uniform hold `0..jitter` ms per held frame (frames reorder); fraction of rollback frames dropped, 0 to 1 (T-516) |
| `clock`                  | `clock=manual`                  | the page steps time itself                                                                                             |
| `performance`            | `debug`                         | the debug session: performance marks and the switches below                                                            |
| `inspector`, `labels`    | `inspector`, `labels`           | the three.js Inspector; the debug labels from the start                                                                |
| `camera`, `pose`         | `camera=`, `pose=`              | a frozen dev camera or pose, as the text each parser takes                                                             |
| `preset`                 | `preset=`                       | the graphics preset the page asks for                                                                                  |
| `leak`                   | `leak=<kind>`                   | plant a known leak for the restart and allocation controls                                                             |
| `fogStart`               | `fogstart=<distance>`           | where the haze starts                                                                                                  |
| `fullTerrain`            | `terrainlod=off`                | the terrain at full detail everywhere                                                                                  |
| `interiorHazeOnly`       | `interiorhazeonly`              | interiors black under the haze (a readout)                                                                             |
| `skyCloudPreview`        | `levers=` (`skyClouds.preview`) | cloud layers to load before the lever registry installs                                                                |

A classic room's match URL adds `&roster=&turn=&wind=` (plus `&slot=` and the `#r=<room>&s=<secret>` fragment for multiplayer rooms). `roster` is the admitted seats’ kits in connection order, each `{ botDef, items, team, name }`, where `name` is the guest's room nickname (`classic-network/client.ts`). No match URL carries attributes: each seat's allocation comes from the room snapshot and the local player's from the Avatar profile ([Player attributes](../player-attributes.md#where-a-match-gets-them)). A lone classic room owner launches a local one-client match with a one-seat `roster` and no room fragment or `slot`; networked rooms still require at least two seats. The setup document passes each entry's `name` as its client's `name`; the sim plays that client under it in place of the offline `Player` connect argument, and the uniqueness rule still applies (`start_match_named`, `packages/sim/src/setup.rs`).
The roster supplies a name for every seat or uses the offline defaults for every seat. A name must be trimmed, 1 to 32 characters long and free of control characters (`isRoster`, `sim/match-setup.ts`); any other roster is refused. A direct `?match` has no roster and keeps `Player`, `Player.1`.

`matchParamsFromUrl` (`pages/_page-params.ts`) is the one function that reads that form, with each lobby choice's own
reading rule (`sim/bot-count.ts`, `difficulty.ts`, `items.ts`, `map-param.ts`). The Islands URL accepts lowercase `islands` and uses the canonical `Islands` mission stem in the match setup. The sim is the one `?sim=` names, else
the working tree's (`dev`); the scene manager adds the page's own client and assets versions. A number the URL does
not hold as a number stays `NaN` for `resolve` to refuse.

`versions.sim` is `dev` or a released dated version (`isVersion`); `null` and any other text make `resolve` return a
`MatchInputError`. The body loads `loadSimFiles(map, data.params.versions.sim)`: a released sim is fetched, ABI-checked
and hashed before anything runs; an `IntegrityError` fails the scene before tick 0. The body passes
`data.params.versions` to the net session (the active-match record) and to the transport's `hello`.

A `difficulty=g2` setup selects original mission type 888 and `BotG201Shape`. Its default equipment in the port is
`AssaultPistol`, the first free G2 weapon in the item registry. A match can select a loadout with `items=` and comma-separated
item class names. The server keeps items of the room's generation as in `base/server/clientConnection.cs:116`.

The optional `roster=` takes one original PlayerData key for both clients, or two comma-separated
keys in client order. For example, `?match&roster=Bot04Shape,Bot12Shape` pits Babyfat against Thinsmart.
The port additionally accepts `Bot07Shape` in G1 rooms using its shipped player model and constructor.
Each client uses its choice for both bots when `bots=2`, following `base/server/game.cs:675,689`.
The simulation checks the selected definitions against the loaded content and room generation.

## Resolve

`resolve` (`scenes/match/resolve.ts`) turns untrusted input into the data the match is created from, or returns the
`Error` that makes the input unusable. The input is params, whoever built them (the page from its URL, or another
scene): `resolve` reads no URL. In order:

1. **Narrow.** Every field is checked by one rule: types, a map that is a plain stem, 1 or 2 bots, a known
   difficulty, at least one item key of letters and digits, a seed of two `u32` values, whole non-negative `idle`,
   `shots` and `skyCloudPreview`, a finite non-negative `lagMs` and `lagJitterMs`, a `lagLoss` from 0 to 1, a finite `fogStart` or none, text or none for
   `camera`, `pose`, `preset` and `leak`, booleans for the switches. A value that fails is a `MatchInputError` naming
   the field; it is never replaced by a default. A number the URL did not hold as a number is refused here, not at the
   first tick.
2. **Versions.** A `client` or `assets` other than the page's is a `VersionMismatchError`
   ([scene-management.md](../engine/scene-management.md#versions-on-every-transition)). The sim must be `dev`: a
   released sim is fetched and checked from T-392 on.
3. **Room and transport.** No room request is the local match. A fragment joins its room and `host` makes a fresh one;
   a fragment that is present but unusable is an error, never a local match. A networked match gets its transport plan
   from the `planTransport` capability (the build's configuration, the relay the params name and whether the page
   joins or hosts); a bad configuration fails here, before anything connects. A local match plans none.
4. **Scenario.** A named scenario is fetched through the engine's `fetchText` under the transition's signal and
   parsed ([scenarios](../../../architecture/scenarios.md)); a refusal is the error. The Rust simulation refuses a
   scenario override in a normal rollback session at creation; the ranked validator independently refuses it in
   replay setup. Local development scenarios remain available.
5. **Setup.** The setup document the sim starts from is built from the params alone (`sim/match-setup.ts`
   `hotSeatSetup`); no module remembers a choice between two matches.

The result (`MatchData`) holds the checked params, the room choice, the setup document and the transport plan. The
scene manager calls `resolve` through the scene's definition, which adds the transport plan as a capability.

## State

The match's discrete state is one pure file, `scenes/match/state.ts` ([state.md](../engine/state.md)): its phase
(`playing`, then `over` when the simulation ends the match or `stopped` when a failure does), the network status the
panel shows (`local`, or `waiting`, `failed`, `playing`, `left`), the failure message, the room's public id and the
`Versions` it was loaded with. Whether this device holds the match's active-match record is derived
(`selectHoldsRecord`: the status is `playing` and the phase is `playing`), so it is not a field.

The reducer is the one home of these rules: the body's `netStatus` and `recordActive` variables are gone, and the net
session ([below](#the-net-session)) drives it:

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

The map and roster needed for the first frame finish loading before scene readiness. The roster's weapon, projectile and combat-effect requests start with the warm-up, which waits for them and stages them (T-552; `scene:ready` starts them only when the warm-up is skipped). Until those arrive, the driver can draw a plain projectile. Scope cancellation releases effects arriving after the match ends. Field items and deployed shapes request their models on first appearance.

`scenes/match/plan-assets.ts` is the match's `planAssets`. Both lanes are empty while the match fetches each file from
the dev server's `/__dev/` routes ([asset-bundles.md](../engine/asset-bundles.md)); the world boot (T-389) and the dev
assets index (T-392) make the plan a function of the resolved map.

## The sim loop

`scenes/match/sim/sim-loop.ts` (`createSimLoop`, T-380) owns the local match's one simulation session and what
surrounds it: the driver that turns frame time into ticks, the latest snapshot, the failure that stops the match, the
time block and alpha ring, and the rays over the running session. It holds no game rule. The body gives it the
documents (`files`), the setup, the content keys, an input-source factory, `onTick` and `onFail`, and whether the match is
local; net, the `onTick` fan-out and everything drawn stay in the body.

- **Start.** `start` creates the session from the files and `JSON.stringify(setup)`, lets `onSession` refuse it (the
  replicated shapes are drawn there), builds the driver and keeps the first snapshot. A failing start returns the error
  and frees the session first: nothing is left running, the first start included.
- **Advance.** The body writes the frame's milliseconds into `time.deltaMs` and calls `advance`. The loop feeds at most
  `MAX_FRAME_MS` (250) of it, so one call runs at most `MAX_TICKS_PER_FRAME` ticks; a longer stall is dropped, never
  replayed. `time.alpha` is the fraction of a tick left after the step (below 1), which the snapshot carries and
  `recordAlpha` keeps in a ring of `ALPHA_TRAIL` values.
- **Failure.** A session error stops the loop: `failure()` holds it, `onFail` reports it once, and `advance` does
  nothing after it. `fail(error)` is the same stop for a failure from outside (a desync). A restart does not clear it.
- **Restart and reset.** `restart(between)` frees the old session, runs `between` (the body drops what it drew of the
  old match), then starts a new session over the same documents and setup, from tick 0. A failed restart sets the failure
  without reporting it. `reset` is the HUD's reset: `restart` for a local match, nothing for a networked one (the other
  peer would not follow).
- **Stop and dispose.** `stop` frees the session and drops the driver; `dispose` does the same and forgets the rollback
  session. Each frees a session once; a second call does nothing.
- **Fed time.** The driver's fed time is a one-element number cell (`fedMs()`, a `[number]`: no indexed-read `?? 0`), which the manual clock reads; no `stats()`
  object is built on the frame path (T-380, allocation findings P3 and P6 of T-360).
- **Held time.** The fixed loop's held milliseconds live in an instance of their own class (`HeldTime` in
  `sim/fixed-loop.ts`), not a one-key literal: V8 gives every `{ left: … }` literal one hidden class, and the UI's
  tailwind-merge makes `{ left: scaleInset() }`, which tags the field, after which each double written to it is a new
  heap number per frame (T-415). The decals' clock has the same fix (`MsClock`, [effects](../engine/effects.md)).
- **Rays.** `rayCast`, `rayT` and `terrainCast` read the local session, else the rollback one the body hands over with
  `useNet`, and return the no-hit value (`-1`, normal zeros) when there is none.

## The net session

`scenes/match/net/net-session.ts` (`createMatchNet`, T-381) owns what happens when the opponent joins, sends, leaves
or never comes, and the match's state store (`state.ts`). It holds no game rule: rollback, prediction and the desync
check are inside the module. The body gives it the rollback session and driver factories, the sim loop's hand-over
methods (`useNet`, `useDriver`, `setLatest`, `advance`, `failure`, `fail`), the panel's `publish`, the storage of the
active-match record, the room id (null for a local match) and the versions the record carries.

- **Effects.** `dispatch(action)` folds the action through `matchReducer`, then runs each effect it returned once, in
  the order returned: `writeActiveMatch`, `publishNet`, `clearActiveMatch`. The reducer performs none.
- **Presentation.** A draw adds the elapsed time since the last advancing pump to its snapshot fraction,
  capped at the current tick pose. The draw uses a reused shallow snapshot with that fraction. Both visible and
  hidden pages keep the same timer, input sampling and send cadence.
- **Connect.** `connect(makeLink)` builds the link around the session's handlers, starts the pump on
  `setInterval(PUMP_MS)` (8 ms, ADR 0006) once and publishes the status. A local match, a second call and a disposed
  session do nothing. The scene calls it from `activate`, after the warm-up and its stage (T-503,
  [`shader-warm-up.md`](../engine/shader-warm-up.md#the-stage)), so a peer's rollback session and pump start only
  once that side is ready; before T-503 it ran in `create`.
- **Join.** The first join creates the rollback session, hands it and its driver to the loop, takes the first snapshot
  and only then dispatches `match/opponentJoined` (the record, then the status `playing`). A refused session or a first
  snapshot that is an error stops the match with that error and writes no record. A later join does nothing.
- **Message.** The driver applies it and the loop keeps the latest snapshot; one that is an error stops the match. A
  message before the join or after the loop stopped is dropped.
- **Leave.** A lost link during play enters reconnecting. An explicit departure or completed round releases the match record.
- **Stops.** The session reads the loop it holds itself (`observe`, private): right after each of its own failures (a
  refused session or a first snapshot that is an error in the join, a snapshot error in a message, a failure when the
  peer leaves) and at the end of each pump run that advanced the loop. A loop failure (a desync, a sim error) is
  dispatched as `match/stopped`, once per distinct failure (the session keeps the last one it reported and builds no
  action again), and a latest snapshot whose HUD phase is `over` as `match/over`; each clears the record the join
  wrote, once (T-366 mutants #184, #185, #187). The body no longer calls it. The record clear follows the failure's log
  line and its `renderer/failed` bus event, where the pre-cut body cleared it first (accepted by the owner,
  2026-11-18).
- **Pump.** Each run feeds the elapsed time (none on the first run after a join, at most `MAX_FRAME_MS`) to the loop,
  unless halted (paused, manual clock) or before the join, publishes the counters every `NET_HUD_MS` (250 ms) and then
  reports the loop's failure and phase as in "Stops". A halted pump reports nothing.
- **Ranked match** ([`match-report.md`](../../networking/match-report.md#the-ranked-match), T-528). With the `ranked`
  option the first join waits until the ranked commit-reveal settled (its `{ k: 'rank' }` frames go to every seat on the
  reliable channel, again every `SYNC_RETRY_MS`, and a seat that broke it fails the match before any session); each
  pump that advanced the loop sends the ranked side's chunk signatures, and from the first confirmed `over` tick it is
  told the verdict. A pump that does not advance (halted, exiting, reconnecting) does neither, so a quit never reports.
  Once the session records the signed header, the scene emits `match/rank-key` with the seat's key, commitment and
  match id for the room directory ([`classic-directory.md`](../../networking/classic-directory.md#ranked-key-registration));
  nothing waits on it.
- **Dispose.** Writes the checkpoint, clears the pump and the reconnect timers, closes the link, frees the rollback
  session and the store; a second call does nothing. `leave()` (the bus's `match/leave-round`) first dispatches
  `match/abandoned`, which clears the record and the checkpoint; a plain `dispose` (a page torn down) keeps both, so a
  reload resumes the match.

**CPU seats** ([`cpu-players.md`](../cpu-players.md#in-the-match-shell)). The body passes `people`, the number of
people in the setup: the departures that end the match ("every other seat left") count people only, never a CPU seat.
The link's seat count and the driver's peers are the people's client ids too, and a lone person with CPU seats plays a
local match.

A failed connection attempt (a refused version included, which the version gate reports through the same callback)
shows `failed` only while waiting; the link and the pump keep running, as before, so a later join still starts the match.

## Reconnecting

A directory seat stays assigned to its player when a link drops. While reconnecting the match pauses and the HUD displays connection status in the broadcast area. Both participants continue the existing round when the connection returns. Ending the match or confirming the Escape menu's leave action returns them to the room.

Refresh and tab takeover reuse the saved admission, roster slot and release versions. The returning player catches up using the same round setup and confirmed inputs. Its confirmed state must agree with the other peer before play continues.

Nothing ends a lost match by time (owner, 2026-11-24): only the device leaving on purpose, or the match being over or
stopped, ends it. The net session does it this way:

- **Pause.** A peer leaving while the match runs, or the browser's `offline` event, dispatches `match/connectionLost`:
  the status is `reconnecting`, the record stays, and the pump does not advance (the time passes; nothing is simulated
  or replayed later). The rollback session keeps waiting for the lost client's inputs; it is never told the peer left.
- **Reconnect** (`net/reconnect.ts`). With other team peers still joined, the link stays and the lost seat comes back
  through it (the team link seats a departed slot again). With no peer left, a fresh link (a new transport into the
  same room) is built after a grace of 6 s, then again after 2, 4, 8 and 15 s, the last window repeating without end;
  every delay but an immediate one is scaled by a random factor in [0.8, 1.2), so two peers do not relink in step. A
  backoff attempt leaves alone a link that heard its opponent in the last 5 s (`LINK_ALIVE_MS`): the other side is
  back on it, or the two are exchanging hand-overs. `offline` builds the first fresh link at once and `online` builds
  one at once and restarts the backoff, both replacing even a link that still seems to work (a connection kept open
  across the spell brings no join to resume on). The old transport is closed before the new one joins; a close that
  fails still lets it be built, and a newer attempt or a dispose meanwhile wins. The recovery runs until the hand-overs
  are exchanged, not only until the join. A page that has not had its first join yet relinks the same way when it
  loaded a checkpoint (a reload into a running match), when its first connection failed, or when it goes offline; a
  new match without any of these just waits. The client this device plays never changes on a rejoin. A two-peer link
  that loses its opponent while the opponent's new connection is already in the room takes that one, and a peer that
  joins while the opponent has been silent for 4 s (`STALE_OPPONENT_MS`) replaces it (the same player's old
  connection).
- **Hand-over** (`packages/sim/src/net/resume.rs`, `net/resume-transfer.ts`). After a join each live player sends what it knows of the match's inputs (the confirmed history as change runs, its own inputs
  past the confirmed tick, every other client's gap-free inputs past it, and the agreed departures; format v3) on the
  reliable channel, in parts of at most 128 KiB put back together per sender, and waits before it advances: a page
  that starts its session or builds a fresh link waits for every seat's hand-over, a page that sees one seat come back
  waits for that seat's only. Writing a hand-over for a seat first forgets that seat's inputs held past its last
  gap-free tick (it may stamp those ticks anew). A part says whether its sender still waits (`w`). A side
  that waits sends its hand-over again every 3 s (`SYNC_RETRY_MS`); a side that already finished answers a waiting
  hand-over with its own; a whole hand-over that arrives before this side has a session (its checkpoint still loading)
  is kept and merged as soon as the exchange starts. A checkpoint that takes more than 3 s to load is not waited for. Merging one simulates the confirmed ticks the session lacks
  straight from their inputs, adds the inputs known past them, re-simulates a speculative tick they change and checks
  the state hash of the author's last confirmed tick. An input is immutable once stamped, so a hand-over that changes
  a held input, or whose hash differs, stops the match like a desync. The match goes on (`match/reconnected`, status
  `playing`) once the other's hand-over is merged and no seat is lost. A sandbox match's hand-over also carries every
  operator command it knows, confirmed or stamped past the confirmed tick, each with its client's input of that tick,
  so a resumed sandbox applies each command once, on the same tick on both sides; a command queued on a page that
  reloads before it was stamped is lost, like an unsent key press. A hand-over of the other kind (sandbox or normal) is
  refused. Classic matches use stable seat numbers throughout the round, including across replacement tabs. Each live seat participates in recovery. A voluntary exit is recorded at its final stamped input tick. After that tick the simulation removes that player’s bots and checks the original turn and end-game rules. The directory preserves an encrypted copy of the final inputs for peers reconnecting after the exit.
- **Departure** (`NetSession::farewell`, `receive_departure`, `depart_at`). The leaver's departure names its last
  stamped tick T and carries its inputs still held (oldest left out past 4 KiB, `FAREWELL_MAX_BYTES`). Every peer
  uses its real inputs through T and neutral ones after, and runs `respawn::leave_client` right after tick T + 1 inside
  the rollback state; T + 1 cannot be confirmed before the departure is known, so every peer applies it on the same
  tick. A peer forwards a departure's bytes once to every other seat; one learned without bytes (the directory) waits
  for the inputs. A departure for another tick, or past a confirmed tick, is refused; the leaver's own seat merging a
  hand-over that names it gone is refused. A leave before the first join names tick 0, and the team link stops waiting
  for departed seats (its seat announcement carries them).
- **Pending exit** (`net/pending-exit.ts`). A page offers a departure only once its farewell is safe: its session merged
  every seat's hand-over in a full sync (the first join of the session or of a fresh link), or the page can never have
  stamped (no checkpoint, and the active-match record did not name the room). Before that, Escape stores the intent
  under the room (`botzin.pendingExit:<room>`), the match stops advancing, and the page keeps reconnecting and trading
  hand-overs; it offers the exit (`onExitReady`) the moment it caught up. The stored exit, intent or offered departure,
  survives refreshes and network loss and is cleared only when the directory acknowledged it; a page that loads with
  an offered departure re-offers it and plays nothing. A page that caught up once stays on the fast path while it
  lives.
- **Checkpoint** (`net/checkpoint-store.ts`). The session writes its own hand-over (itself the author) to IndexedDB
  under the room every 2 s, on every loss, when the page is hidden or torn down, and after a merge; it is cleared with
  the active-match record. A page that loads with a checkpoint plays the client the checkpoint names and merges it into
  its fresh session before the driver starts, then exchanges hand-overs as above; a checkpoint the module refuses is
  cleared and the session starts fresh. Stamped inputs never change, so what each side kept is a truthful part of the
  match, and the two merged give every input either side still knows: an input neither side kept was never confirmed
  by both and is stamped anew. Both peers reloading, offline first or not, resume this way.

## The driver

`scenes/match/driver.ts` (`createMatchDriver`, T-382) owns the match's entity objects: for each bot, projectile and field
item in the snapshot one holder in the scene, its shadow slot, its projectile shape, its animator and its plate. It
holds no game rule; everything it writes is read from the snapshot. The one presentation offset it adds is the
ground drop of a grounded bot's drawn body and, in its default `ik` mode, the leg solve that plants both soles
(`ground-drop-driver.ts`, T-534, T-535; [animation](../engine/animation.md#ground-drop),
[foot IK](../engine/animation.md#foot-ik)), run after the bot's pose and its dev-pose pin, which nothing the simulation
reads sees. The GPU-bound parts come in as capabilities (the bot
model and its animator, the shadows, the effects' projectile, the lighting, the two shape loaders, the plates and label
sinks, the scene), so a test drives it with fakes. The body creates one driver after the effects and disposes it with the match.
The driver places deployed walls by their source shape, applies each bot’s fade through its kept fade twins ([render-kit](../engine/render-kit.md#materials)) and mounts each image on its authored player socket. Animated projectile instances use the primary or child projectile’s shape.

It also takes `peaks` (`inFlightPeaks(content)`, `scenes/match/data/in-flight-data.ts`) and a growth `log`.
Its item and weapon loaders are `createShapeLoaders({ gpu, ktx, lighting })` (`scenes/match/shape-loaders.ts`, T-390):
each template leases its shape from the engine's GPU content cache, and the driver's `dispose` gives the leases back. The
world leases one player template per distinct setup datablock (`MatchWorldInputs.gpu`) and returns every lease when disposed. A match loaded again
builds none of them.

`scenes/match/camera-rig.ts` (`createMatchRig`, T-385) is the match's camera rig (the contract of
[camera-rigs.md](../engine/camera-rigs.md)). It owns the director, the rig target, `routeLook` (the mouse look the
input sources call each tick), `frameCamera` (as `rig.frame(snapshot)`), `placeCamera`, `eyeOf`, the dev camera and the
debug focus, and the FOV and aspect. It reads entities through the driver's `holderOf`, shakes through the effects'
`applyShake` and follows the engine's viewport through the scene context. `rig.update(info)` reads the frame delta from
the loop's cell and eases the third-person fraction; the body calls it where `rig.advance(delta / 1000)` was, so no double
is passed boxed. The match reads no window size: the body sets the render-scale cap on the context's viewport (`engine/viewport.ts`) when it is created, through `scenes/match/render-scale-cap.ts`, whose one restore sits on the scope's disposer; `activate` applies the size at that cap and takes it from the viewport.

The camera and the frame's mission-wall eye read share the `createControlEye` helper: cache the eye node (or holder
fallback) until the holder or its first visual child changes, then refresh only the node's ancestor path and its own
world matrix before reading. No whole-subtree forced matrix update on these per-frame paths.

When a followed projectile disappears near the end of a turn, a bot still in its death animation takes the camera
before item focus. The orbit stays at the last death position after destruction until an item takes focus or the next
turn begins. With no dying bot the usual impact-point and item sequence applies. On the first chase draw of a new
turn, the camera centers on the incoming bot's eye along its current heading and aim with no inherited free-look
offset. This also applies when the incoming bot has the same id.

- **Place.** `place(snapshot)` runs once per draw. For each entity of the snapshot, in order: build its object on first
  sight (below), write its position and heading at `lerp(prev, curr, alpha)` (alpha is 1 when `presentation.interpolate`
  is off) through the view's `TRANSFORM_*` cells, place a projectile's shape nose first, sync the bot's animator (look pitch
  and blend in the `SYNC_*` cells, the weapon model once loaded), hold the bot at the dev pose or release its pin, set
  visibility (alive or, for a bot, dead; a bot only while bots are shown; an item once its fade has begun) and write the
  bot's plate input into the plate sink (`bot-<id>`, refilled in place, once per frame). Then every entity the snapshot no
  longer holds is dropped.
- **Entity objects** (T-419). Every entity's object is an `EntityObject`, one class whose constructor sets every field in
  one order (the parts a kind lacks stay `undefined`), so a bot, a projectile and a field item share one V8 map that the
  bots keep alive. Object literals of three shapes, with fields added later, gave each kind its own maps; a projectile's
  map died with it, and a new one at a later shot deoptimised `place`, `stepEntity`, `holderOf` and the camera rig's
  `frame` ("wrong map"), which then boxed every double for up to a thousand frames.
- **Appeared and disappeared** ([render-kit.md](../engine/render-kit.md#appeared-and-disappeared)). `lists` holds two
  preallocated `Int32Array` lists with their counts: the ids built on first sight and the ids dropped, since the lists were
  last emptied. They empty when `place` sees another `snapshot.tick` (and on `clear`), so every `place` of one tick adds to
  the same lists. A list doubles its store when full (a rare growth, not a per-tick allocation).
- **First sight.** A bot takes an instance of the player model named by its snapshot `defId`, registers with lighting and receives an animator and projected shadow. A projectile with an authored model takes a pooled shape holder. Mounting the weapon starts loading both the primary and secondary projectile templates. If a shell appears during loading, the next snapshot with the template available attaches it to the same holder. The SingleCannon effects system supplies its own projectile shape. A projectile without a model uses the plain ball. Field items and deployed walls take an item holder and acquire their model when it loads. Each entity keeps its view until its id disappears from the snapshot.
- **View pools** ([pools.md](../engine/pools.md#rules), T-384). The projectile, shape and item views come from three pools the
  driver builds at `create`, each sized (and `maxRetained`) at the original's in-flight peak: items `fieldItems.maxItems`
  (`$Game::MaxItems`, `script:base/server/game.cs:6`), projectiles the largest `numProjectiles` of the content's weapons
  (`HYPOTHESIS`: a volley's shots are in flight together). A view is taken on first sight and given back when the entity is
  dropped, after the lighting forgot the holder, so no view is built at a spawn. A pool asked past its size builds and logs
  once. The ball is never added or removed at a spawn (a child-list edit allocates, so the shape holders are a pool of their own). A taken view is a fresh one (shown, at the origin, unturned, the ball's shadow flags cleared, an item holder
  empty); `clear` (a restart) and `dispose` return and then free every view, so `pools()` reads its baseline after a
  restart.
- **Drop.** `dropIfGone` releases the shadow slot, the projectile shape and the holder (the lighting forgets it, its
  meshes get a `dispose` event so the renderer frees their render objects, the scene drops it) and gives the pooled view back, removes the label and the
  plate, and forgets the id. Each is released once.
- **Parked bot views** (T-552). A dropped bot is parked instead, up to `MAX_PARKED_BOTS` per definition: its shadow slot
  is freed with `release(true)` (its meshes keep their render objects), its fade ends, its drones park (`BotDrones.park`:
  hidden, kept in the match), the lighting forgets the holder and the scene drops it, but no mesh gets a `dispose`. The
  next bot of that definition takes the parked view back: `captureShapeRest` (taken when the instance was made) puts every
  node's place, turn, scale and visibility back and takes off the weapon mounted since (its meshes get a `dispose`,
  except on a view the warm-up stage parked: that weapon goes to the stage's kept list, see
  [shader warm-up](../engine/shader-warm-up.md#the-stage), "Kept for play"),
  and the detail level is shown afresh, so it draws as a new instance; it gets a new animator, ground drop, shadow slot
  and plate. A respawn so builds no new instance, material or pipeline. A drone whose mask bit clears parks the same way
  and is taken back when the bit is set again. `clear` (a restart) parks the live bots too and keeps every parked view
  and the kept stage meshes, so the restarted match builds no pipeline and the counts after a restart equal the first
  start's; `dispose` frees them all (`retained()`: `{ kept, parked }`, back to 0).
- **Shapes.** `weaponModelFor(key)` answers the weapon shape once loaded and starts one load per key on the first request
  (`startWeaponLoad(mounted, shape)`; it holds no closure over the key, so a call that asks again allocates nothing, P1 of
  T-360). A failed load is remembered as `null` and not retried. The item shape loads on the first item.
- **Dev pose.** `setDevPose(text)` holds one bot at a Torque pose (the `pose` param's text, parsed by `parseDevPose`);
  `place` applies it to that bot only, and `null` releases it. A bad text is returned and changes nothing.
- **Dispose.** `clear` (a restart) releases every entity object. `dispose` clears, frees the item shape and every weapon
  shape, and marks the driver so a load still running frees its model when it arrives instead of keeping it.
- **Step.** `step()` advances every animator, mixer and item sampler once by `stepCell[0]` seconds, the cell the body
  writes each frame.
- **Debug.** `entities` (read-only), `holderOf`, `devPose`, `setBotsVisible`, `setPlateName` (applies only when the body
  says it is a development build) and `weaponShape` serve the camera, the debug seam and the warm-up.

The choice of which root, arm and image sequence each bot's threads play is `scenes/match/animation-driver.ts`
(`createBotAnimator`, T-383), called by the entity driver once per bot per frame (`syncFromCells`). It reads the snapshot
entity alone, so equal snapshots give equal choices; a sequence starts when its state is entered (or the weapon changes)
and is not restarted while the state holds; a weapon or state the table does not know plays nothing. The mapping is
`scenes/match/data/image-animation-table.ts`.

## Correction smoothing

`scenes/match/correction-smoothing.ts` (T-516) draws a rollback's correction as a slide, not a snap, as
[ADR 0006](../../../adr/0006-p2p-model-listen-server.md#3-where-each-part-runs) asks. Each `EntityObject` holds a
`Correction`: the `prev` and `curr` poses of the snapshot it last saw, that snapshot's tick, and a display offset
(position, yaw, pitch). The offset is presentation only; it lives on the driver's object and never reaches the
simulation (INV-PLATFORM-007).

- **Finding a correction.** The simulation's `prev` is its real state one tick earlier (`packages/sim/src/render.rs`),
  so without a rollback a snapshot of the same tick repeats the last one and a snapshot one tick on has a `prev` equal
  to the `curr` last seen, bit for bit. Any difference is a correction, and no snapshot flag is needed (the layout's
  `corrected` bit stays `false`). Same tick: the correction is `lerp(old - new)` of both poses at the frame's blend
  fraction, so the frame draws what it drew before. One tick on: old `curr` minus new `prev`, the same tick on the two
  timelines. Yaw takes the short arc.
- **Place.** `place` notes each entity's poses and adds the offset to its blended pose before the transform is
  written, so the holder, the drones, the projectile shape and the local lights all move with it. Things that read the
  snapshot itself (audio, the camera rig's angles, the HUD) draw the simulation's place.
- **Step.** `step` decays every offset by `exp(-dt / tauMs)` over the frame's seconds.
- **Snaps.** The first snapshot of an entity, a gap of two or more ticks (no old pose at a common tick), `tauMs = 0` and
  an offset longer than `snapDistance` world units (a respawn or teleport a rollback moved) clear the offset. A snap
  past `snapDistance` counts in `Correction.snaps`.
- **Levers.** The `netSmoothing` group (`scenes/match/correction-params.ts`, scope `presentation`): `tauMs`, default
  100 (ADR 0006's "about 100 ms"), and `snapDistance`, default 5 units (a bot walks under 4 units in the 8-tick rollback
  window).
- **Oracle.** `correction-smoothing.test.ts` replays `correction-smoothing.fixture.txt`, frames peer 0 drew of the
  remote bot over a 300 ms round trip with jitter and loss, written by the ignored sim test
  `packages/sim/src/net/correction_fixture_tests.rs`. Smoothing at least halves the frames whose drawn velocity changes
  by more than 0.05 units (120 to 34 when written).

## The HUD

`scenes/match/hud.ts` (`createHud`, T-388) owns what the match draws over the frame and what feeds the HUD: the world
labels, the GUI font, the nameplates and their height field, the wind arrow, the radar, the trajectory aid, the HUD wiring
and the match HUD's feed, and the chat's gesture commands. It decides no rule; it draws what the snapshot and the
controls hold. The overlay modules are placed in `scenes/match/hud/` (`gui-font.ts`, `nameplate.ts`, `nameplate-rules.ts`,
`radar.ts`, `radar-params.ts`, `wind-arrow*.ts`, `trajectory-aid*.ts`, `world-labels.ts`, with their tests) until a second
scene draws them. The GUI font's pure metrics and layout (`glyphOf`, `glyphLayout`, `parseGuiFontMetrics`) are
`shell/hud/gui-font-metrics.ts`, because the DOM HUD reads them too and the shell never imports `scenes/`; `hud/gui-font.ts`
loads the metrics for the name baseline and nominal size.

- **Build order and release.** `createHud` builds the labels, the font (a font that does not load is the returned error and
  releases the labels), the wind arrow and the radar (each optional: a missing one is logged and left out), then the
  nameplates over the match's height field. `loadAid` then loads the aid (dev builds only), puts its mesh in the scene and
  registers it, and `wire` builds the HUD wiring and the match HUD's feed. Every release is registered with one disposer
  (`engine/disposer.ts`) when its part is built, so `dispose` runs last created first: gestures, wiring, aid, plates, radar,
  wind arrow, labels. `clear` (a restart) frees the labels and the plates, and empties the combat feedback pool.
- **The frame.** `updateAid` (the aid's levers and the `T` mode: mode 1 hides it) runs where the body's `aid?.update` ran;
  `update` places the labels, then the plates; `render` draws the plates at the drawing buffer's size, the wind arrow (the
  layer hides when there is no wind or no arrow), then the radar. `warm` draws each overlay once with its warm inputs;
  `renderPlates` is the read-back's plate draw. All write into preallocated cells and tuples.
- **The tick.** `onTick(report)` uploads the aid's path (the sim loop's session, else the net session's, through the
  `session` capability) with the room's ceiling or the lever's override, then feeds the match HUD to the bus. It runs every
  tick: the aid has no changed-inputs check of its own. Before `wire`, `onTick` and `receive` do nothing, and `wire` itself
  publishes nothing.
- **Combat feedback (T-343).** Fresh, confirmed `combatFeedback` events supply a fixed world position and either a
  damage or heal number or a pickup description. The HUD lays each message out on arrival into a pooled texture layer. Each horizontal bucket indexes the overlapping glyphs in the bitmap atlas. One quad draws the message and a second draws the optional shadow. A slot update uploads only its layer.
  Released matches load the original Pixel EX damage and Pixel EX Green heal faces from their pinned game files.
  The batch shares the nameplate overlay after the resolve and evaluates projection, screen-space rise and opacity in
  TSL from the camera and frame clock. The match's terrain and static ray supplies anchor visibility on a camera or
  message change. Timing, text and profile evidence is in [World-space combat feedback](../../../research/damage-counters.md).
- **Chat.** The chat store is a capability passed to `createHud` (no scene to shell import). `activate` attaches
  `/1`..`/10` to the controls' `gesture` (T-181), registered with the disposer so `dispose` detaches it; it does nothing
  before `wire`.
- **The UI scale (T-420).** The radar, the wind compass and the nameplates follow the DOM HUD's user multiplier
  through one seam, `hud/ui-zoom.ts` (`createUiZoom`, ADR 0035 Decision 5): `wire` makes it follow the bus (it reads
  `settings.userScale` now and in a state subscription the disposer releases, never per frame), and `update`, `render`
  and `warm` call `sync` with the viewport, which works out `classicZoom` (`shell.md` "HUD scale") again only when the
  multiplier or the stage's CSS size changed. On a change the HUD calls `setZoom` on the radar, the wind arrow and the
  plates. The radar and the wind arrow lay their rectangle out again (`radarRect`, `windArrowRect` at the zoom, kept at
  their corner of the box), and the radar's points grow by the zoom. The plates draw their glyphs and bar at
  `plateDrawScale` (the box scale times the zoom) while the projected point is still cut to the box's authored grid, so
  a plate grows about the same point. At multiplier 1 every value is the one the 4:3 box alone gives.
  By owner decision, player names use regular-weight Arial/sans-serif rasterised at the overlay's physical pixel size.
  The browser shapes each complete name, including fallback characters. The overlay draws the resulting coverage
  one texel per output pixel, first as a black shadow and then in the team colour, above the same projected point.
  Names with deep descenders move up just enough to keep a pixel of clearance between the shadow and the life bar.
  The life bar snaps its 32×4 authored rectangle to output pixels and draws equal integer borders inward
  from opposite edges. The stepped fill follows the original health calculation. A roster or scale change refreshes the name sheet. Camera motion and opacity changes reuse it.
- **Parts.** `createHud` takes its GPU- and dev-server-bound parts as a second argument (`HudParts`), the real ones by
  default; `hud.test.ts` drives it with fakes that record their calls.

## Audio

`scenes/match/audio.ts` (`createMatchAudio`, T-387) is the match's sound on the engine's context
([audio.md](../engine/audio.md)); `scenes/match/scene.ts` makes it once with `audio: context.audio`, the content and
map (it reads the mission's emitters and music itself, `audio/mission-audio.ts`; unreadable data plays silently), the
`blimp` loop (`sceneObjects.engineSoundDelayMs` and `blimpPosition`) and the map's water volume. Its calls from the body
are four, pinned by `audio-wiring.test.ts` until the body is deleted (T-393): `handleTick(report)` before the effects'
`onTick`, `playOneShot` from the lightning's `onThunder`, `dispose()` from the scope's disposer and the body's own
disposal, and `stats()` in the debug seam's `resources.audio` (shape unchanged: `botLoops`, `emitters`, `tracked`; the
voice counts are `voices()`, outside the seam).

The sound player reads the browser's saved [player volumes](../engine/audio.md#player-volumes) at match creation.

`handleTick` writes the listener from the followed entity, reads each model’s DSQ foot triggers, resolves gesture sounds from the emitting player’s generation, and runs the water bookkeeping for every bot
(heard or not), updates the kit's loops and then starts the cue of each event once, on the tick it arrives. Disposal
stops waiting for the context, stops every loop and releases every voice; the context stays the engine's, so a second
match in the same page uses it.

**Trigger queues (T-394).** `handleTick` and the other cues start no voice: they write into the sound trigger queue
(`scenes/match/trigger-queue.ts`) that `frame.ts` `draw` drains once per frame, after the world and before the HUD and
render ([audio.md](../engine/audio.md#scene)). The cannon's effects and the footprint steps write into the effect
trigger queue `createMatchEffects` owns, drained after each tick's cannon triggers, at a splash or emitter start and at
the head of the frame's time advance ([effects.md](../engine/effects.md#the-trigger-queue-drained-once-per-frame)).
The sim reads the kits used to make live in the scene: `blow-up-point.ts` and `player-water.ts`.

## The warm-up and the render-scale cap

`create` returns the scene with a `warmUp(signal)` hook; the engine passes it to the manager's `warmUp` option, which
awaits it between `create` and `activate` ([shader-warm-up.md](../engine/shader-warm-up.md#the-step)). The match holds
its render-scale cap in `create`, before the warm-up (Q10 asked for `activate`; the owner kept `create` on 2026-11-18, T-393 Q-A): the warm-up renders at
`min(1, cap / dpr)` of the device size (`engine/viewport.ts`), so moving the cap would render it at the full device
size wherever dpr is above the cap (dpr 2, cap 1.75: 0.875 against 1.0). The restore is on the scope's disposer from
the moment it is held. See the task's Questions.

## The debug seam

`scenes/match/debug-seam.ts` builds the members the browser tests read (the shape of `apps/game/e2e/match-seam.ts` is
unchanged) from the match's pieces; it decides no rule. It also builds the `graphics` commands (`window.botzin.graphics`,
ADR 0050) over the world's settings.

## Precision

A port rule, not from the original (owner, 2026-11-28). A held "precision" binding scales the look: the mouse's motion,
a touchpad's pan and the pad's right stick and D-pad all pass through `mouseAmount` in `scenes/match/controls.ts`.

- Bindings: the `precision` command (default `C`, remappable in the shortcut editor), the mouse's back and forward side
  buttons (the browser's navigation is cancelled on them) and the pad's B. Each device holds its own bit, so one letting
  go never releases another; a reset, a lost scope and a detach clear them all.
- Scale: the Misc menu's Precision setting, `devicePreferences().precision` percent, 10 to 100, default 50. It
  multiplies the amount while any bit is held, after the FOV and sensitivity factors.
- Touch is excluded: the touch layer's `look` bypasses the factor, even while a key or the pad holds precision.
- The factor changes the look amount only; no sim rule or input field is added.

## Covers

- `apps/game/src/debug/sandbox-controls.ts` the sandbox's Inspector groups and console commands
- `apps/game/src/scenes/match/sandbox-bus.ts` the sandbox command route and its game-bus binding
- `packages/sim/src/debug_commands.rs` the sandbox command effects
- `packages/sim/src/net/session.rs` the rollback sandbox: command stamping, exchange, application and the checkpoint salt
- `packages/sim/src/net/message.rs` the `cmds` field of the rollback message

- `apps/game/src/scenes/match/` the match scene's files (moved by T-376; the scene's composition follows in T-377 to T-393)
- `apps/game/src/scenes/match/controls.ts` the precision hold (the rest of the file is governed by the touch and gamepad specs)
- `apps/game/src/scenes/match/match-params.ts` the lever groups the match binds
- `apps/game/src/scenes/match/world.ts` the match's world: its build order, disposer and the world part of a frame
- `apps/game/src/scenes/match/world/` the match's scenery, scene objects, sun flare, replicas, precipitation, projected shadows and emitters
- `apps/game/src/scenes/match/sim/sim-files.ts` the boot files and their named errors
- `apps/game/src/scenes/match/sim/sim-loop.ts` the match's sim loop: session, driver, failure, time block, alpha ring and rays (T-380)
- `apps/game/src/scenes/match/net/net-session.ts` the match's net session: join, message and leave handling, the rollback pump, the link and the state store with its effect runner (T-381); reconnecting, the hand-over exchange and the checkpoint
- `apps/game/src/scenes/match/net/reconnect.ts` the reconnect schedule: grace, backoff, offline and online
- `apps/game/src/scenes/match/net/resume-transfer.ts` the hand-over's parts on the reliable channel
- `apps/game/src/scenes/match/net/checkpoint-store.ts` the durable checkpoint in IndexedDB
- `apps/game/src/scenes/match/net/pending-exit.ts` the stored explicit exit: intent, offered departure, acknowledgement
- `apps/game/src/scenes/match/net/team-link.ts` the team link's seats: announcements, takeover by a newer page, departed seats
- `packages/sim/src/net/resume.rs` the hand-over format, merged by `NetSession::merge_resume` in `packages/sim/src/net/session.rs`
- `apps/game/src/scenes/match/correction-smoothing.ts`, `correction-params.ts` the rollback correction smoothing and its `netSmoothing` levers (T-516)
- `packages/sim/src/net/correction_fixture_tests.rs` the writer of the correction smoothing's recorded frames (T-516)
- `apps/game/src/scenes/match/driver.ts` the match's entity driver: views on first sight, placement, the appeared and disappeared lists, the dev pose and the shape loads (T-382), each shape registered with the warm-up queue before use and the stage's released meshes kept (T-552)
- `apps/game/src/scenes/match/effect-triggers.ts` the match's effect triggers: the cannon's (wind, control object, trails, explosion and blow-up events), the footprint steps, the lightning wiring and ground ray, and the drive of the effect parts in one order (T-386)
- `apps/game/src/scenes/match/singlecannon-effects.ts` the cannon's effects built from the render kit's effect kits and the match's datablocks (T-386)
- `apps/game/src/scenes/match/explosion-director.ts` the match's explosion rules (T-386)
- `apps/game/src/scenes/match/data/datablocks.ts`, `data/world-emitter-data.ts`, `data/effects-params.ts` the ported effect datablocks, the world emitters' reader and the `effects` lever group (T-386)
- `apps/game/src/scenes/match/sim/tick-driver.ts` the fixed-tick driver (`createTickDriver`, renamed from `createMatchDriver` in T-382)
- `apps/game/src/scenes/match/data/bot-presentation.ts` maps constructor indices to canonical actions and decodes foot triggers from the corresponding clips (T-486)
- `apps/game/src/scenes/match/animation-driver.ts` the animation choices (T-383)
- `apps/game/src/scenes/match/data/image-animation-table.ts` the image-state mapping (T-383)
- `apps/game/src/scenes/match/camera-rig.ts` the camera's rules and the match rig (`createMatchRig`, T-385)
- `apps/game/src/scenes/match/hud.ts` the match's HUD: its build order, disposer, the overlay part of a frame, the aid upload, the wiring and the chat gestures (T-388)
- `apps/game/src/scenes/match/hud/` the HUD's overlays: GUI font atlas, nameplates and their rules, radar, wind arrow, trajectory aid, world labels, the UI-scale seam (`ui-zoom.ts`, T-420), and their params (placed by T-388)
- `apps/game/src/scenes/match/audio.ts` and `apps/game/src/scenes/match/audio/` the match's audio module and the footsteps, water sounds, mission audio and listener rule it reads the sim through (T-387)
- `apps/game/src/scenes/match/shape-loaders.ts` the driver's item and weapon template loaders over the GPU content cache (T-390)
- `apps/game/src/shell/hud/gui-font-metrics.ts` the GUI font's pure metrics and layout, shared by the canvas overlays and the DOM HUD (split from `renderer/gui-font.ts` by T-388)
- `apps/game/src/scenes/match/scene.ts` the match's composition (`composeMatch`, `matchModules`) and `footprint-textures.ts` its footprint textures (T-393)
- `apps/game/src/scenes/match/control-eye.ts` caches and refreshes the camera and mission-wall control eye.
- `apps/game/src/scenes/match/frame.ts` the match's frame and draw; `tick-fanout.ts` its tick fan-out (T-393)
- `apps/game/src/scenes/match/activation.ts` the activation and viewport sync; `teardown.ts` the two teardowns (T-393)
- `apps/game/src/scenes/match/warm-up.ts` the match's warm-up frames (T-393)
- `apps/game/src/scenes/match/gpu-timing.ts`, `debug-seam.ts` the debug-only GPU timing and seam, dynamic imports behind `DEBUG_BUILD` (T-393)
