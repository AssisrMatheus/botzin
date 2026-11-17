# The Elm architecture, and what this design takes from it

> **Status:** Planned. Page 1 of the [engine series](index.md). Depends on [`principles.md`](principles.md).

The state design of this series ([`state.md`](state.md)) is the Elm architecture, written in TypeScript under Redux
names and cut down wherever a feature would cost work on the frame path. This page says what the architecture is,
what it gives, what it costs, and, feature by feature, what this design adopts, adapts, or does not use for now.

Source: the official guide, read on 2026-11-17 ([the architecture](https://guide.elm-lang.org/architecture/),
[commands and subscriptions](https://guide.elm-lang.org/effects/),
[structuring web apps](https://guide.elm-lang.org/webapps/structure.html),
[optimisation](https://guide.elm-lang.org/optimization/), [JavaScript interop](https://guide.elm-lang.org/interop/)).
Points marked **(guide)** come from it; the rest is this project's analysis.

## What it is

- **Three parts (guide).** The **Model** is the application's state, the **View** turns the state into HTML, and
  **Update** changes the state in answer to messages. A program waits for input, turns it into a message, runs
  `update` to get the next model, runs `view`, shows the result, and waits again.
- **Pure update (guide).** `update : Msg -> Model -> Model`. With effects it becomes
  `Msg -> Model -> (Model, Cmd Msg)`: the new model plus a description of work to do.
- **The runtime does the impure work (guide).** It renders the `Html` the view returns (diffing a virtual DOM and
  applying only the needed changes), turns clicks and typing into messages, and performs commands. Application code
  never touches the DOM.
- **`init`** builds the first model, and with effects the first commands; **flags** are the values the host page passes
  in at start, decoded when `init` runs (guide).
- **Commands (`Cmd`)** describe work for the runtime (an HTTP request, a random value, the current time zone); the
  result comes back later as an ordinary message (`GotText (Result Http.Error String)`) (guide).
- **Subscriptions (`Sub`)** say, as a function of the model, which outside events to listen to (`Time.every`) (guide).
- **Program kinds (guide)**: `Browser.sandbox` (no effects), `Browser.element` (commands, subscriptions, flags), and
  `Browser.application` for whole sites.
- **Interop (guide)**: no foreign function interface. JavaScript talks to Elm through **flags** at start, **ports**
  (outgoing as commands, incoming as subscriptions) and **custom elements**.

## What it gives

From the guide:

- **No runtime exceptions from bad data**: JSON is decoded and validated at the boundary before it enters the program.
- **Cheap, reliable refactoring**: the compiler finds every place a change breaks.
- **One architecture for everything**, with no components to design.
- **Fast DOM updates** and small assets.

From this project's analysis:

- **Predictability.** Every change of state goes through one function, in one order. To know why the state is what it
  is, read the messages that led to it.
- **Testing without mocks.** An update is a pure function: give it a model and a message, check the model and the
  effects it returns. No GPU, no network, no clock, no fake timers.
- **Logging and replay.** The message stream is plain data. Logging it, or folding a recorded list again, reproduces
  the state.
- **Effects as data.** Because commands are values, an effect can be inspected, tested, dropped or batched before it
  runs, and its outcome is just another message.
- **Exhaustiveness.** A closed message type makes "a new message nobody handles" a compile error.

## What it costs

Acknowledged by the guide:

- **Interop friction.** No foreign function interface: everything crosses through flags, ports and custom elements,
  and ports are "not designed for" wrapping every JavaScript function.

From this project's analysis, and the costs this design avoids:

- **Allocation per change.** Each update returns a new model and, with the view, a new virtual tree. In a UI that changes
  on clicks this is negligible; in a game redrawing sixty times per second with fifty moving things, a message per
  frame or a model per frame is thousands of objects per second. This is the cost that shapes every adaptation below.
- **A whole view per update.** The view is rebuilt and diffed on every change; the guide's own fix is `Html.Lazy` and
  `Html.Keyed`, which skip unchanged subtrees. A retained three.js scene graph has no virtual tree to diff.
- **Ceremony for small things.** Every interaction, however small, is a message, a case in `update`, and a model field.
- **Nested modules get verbose.** Composing modules that each have a model and update means wrapping their messages and
  commands (`Cmd.map`, `Html.map`); the guide's answer is to avoid components altogether.
- **No language-enforced purity in TypeScript.** Elm guarantees purity; TypeScript does not. This design approximates
  it with a lint zone on file names, which catches accidents, not intent ([state.md](state.md#purity-by-file-name)).
- **Immutability without help.** TypeScript has no persistent data structures in the language; immutable updates are
  spreads, and freezing to catch mutation costs time, so it runs only in development and only on the action path.

## Feature by feature

| Elm                                                         | Here                                                                                                                            | Status                         | Why, or when it would fit                                                                                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Model as plain data                                         | State as plain data, JSON round trip tested                                                                                     | Adopted                        | The guide's "capture the details as data"; replay and tests depend on it                                                                                                       |
| Msg, a closed union                                         | Actions, a literal union with an exhaustive `switch`                                                                            | Adopted                        | Exhaustiveness and one update path                                                                                                                                             |
| `update : Msg -> Model -> (Model, Cmd)`                     | `(state, action, emit) => state`, effects pushed into a caller-owned queue                                                      | Adapted                        | Returning a pair allocates a wrapper per update; `emit` does not. Same purity: `emit` reads nothing and returns nothing                                                        |
| `Cmd` with a result message                                 | Commands with named outcome actions                                                                                             | Adopted                        | The guide's `Http.expectString GotText` shape; async work stays out of the reducer                                                                                             |
| `Sub` as a function of the model                            | Listeners registered by the owner with its disposer                                                                             | Not used for now               | Deriving subscriptions from state means diffing them after each change. Would fit an owner whose listeners change often with its state (a lobby subscribing to rooms it shows) |
| `view : Model -> Html Msg`, virtual DOM                     | Frame code writing into objects created ahead of time                                                                           | Adapted                        | A virtual tree per frame is the allocation rule 1 forbids ([principles.md](principles.md#1-performance-first)). The frame code is the view with the diff removed               |
| `Html.Lazy` (skip by reference)                             | Reducers return the same reference when nothing changed; subscribers and frame code skip work on an unchanged reference         | Adapted                        | The guide's reference-equality idea, applied as a dirty check instead of a memoised subtree                                                                                    |
| `Html.Keyed` (stable keys)                                  | Stable ids for views, pool slots and registry entries                                                                           | Adapted                        | Matching items across insertions and removals, without a diff                                                                                                                  |
| One root model per program                                  | One store per owner (each scene, the manager, the asset scope, the shell bus)                                                   | Adapted                        | A scene's state lives and dies with the scene. The guide's "modules built around a central type" fits one model per owner                                                      |
| Components with their own model and update                  | None                                                                                                                            | Not used, as the guide advises | The guide calls trying to make components "a recipe for disaster". Here a view or kit has no model; its owner holds the state                                                  |
| Frame or tick as a message (`Time.every`, animation frames) | Never per frame; time passed as an argument                                                                                     | Not used for now               | A message per frame allocates per frame. A slow clock (once per second, a countdown) may be a message                                                                          |
| `Time.Posix`, zone only for display                         | Time is a number argument; formatting happens at the edge                                                                       | Adopted                        | The guide's advice to keep human time out of the model                                                                                                                         |
| `Random.generate` as a command                              | Presentation randomness from a seeded generator whose seed is state or owned by a kit; the simulation's randomness is the sim's | Adapted                        | A command per random value adds a round trip; a seed carried in state keeps reducers pure and deterministic without one                                                        |
| JSON decoders at the boundary                               | Schema validation of every delivered JSON before use                                                                            | Adopted                        | The guide's "no runtime exceptions from bad data"                                                                                                                              |
| Flags                                                       | Engine options: bases, `Versions`, the scene registry, validated at boot                                                        | Adopted                        | Boot configuration as decoded data                                                                                                                                             |
| Ports, few and rich                                         | The fixed binary frame and input block to the sim (ADR 0024, ADR 0029); the shell bus to React                                  | Adapted                        | The guide's advice of few channels carrying rich messages; bytes in place instead of JSON for the sim, to allocate nothing                                                     |
| Custom elements                                             | None                                                                                                                            | Not used for now               | Would fit embedding a third-party widget in the DOM HUD                                                                                                                        |
| `Cmd.map`, `Html.map` for nesting                           | Manual routing from a scene to its parts                                                                                        | Not used for now               | One level of nesting is less code by hand. Would fit if owners nest several levels deep                                                                                        |
| The runtime                                                 | The store (about fifty lines), each owner's effect runner, the frame loop                                                       | Adapted                        | Nothing generic beyond the store; each owner runs its own effects                                                                                                              |

## Practices from the guide this design follows

- **Build each module around one central type** (guide: "all modules should be built around a central type"). An
  owner's state file holds its state type and everything that changes it.
- **Do not split by layer.** The guide warns against separate model, update and view modules ("Do not do this!"). By
  default an owner keeps its state type, actions, effects, reducer and selectors in **one pure file**, and splits it only
  when it grows unwieldy ([state.md](state.md#purity-by-file-name)). The fixed file names exist for the lint zone, not
  to force a split.
- **Do not plan ahead; grow modules.** The guide rejects "prefer shorter files" as a JavaScript habit and accepts files
  of several hundred lines. This matches [principles.md](principles.md#3-decouple-for-reuse-not-for-readability): split
  for reuse, not for length.
- **No components.** A view, a kit or a rig holds no model of its own; its owner does.
- **Validate at the boundary**, once, and trust the data inside.
- **Few, rich channels across a boundary**, each with one owner of the state on each side.

## Where this design goes further than Elm

- **Two paths.** Elm has one path: every change is a message. This design has the action path, where the Elm
  architecture applies, and the frame path, where pure selectors read state with time as an argument and impure frame
  code writes into owned buffers ([principles.md](principles.md#where-mutation-is-allowed)).
- **Scheduled effects as state.** A delayed effect (a sound due at an impact time) is a due time in state, checked by the
  frame code, then dispatched once when crossed. Elm would use a command or a subscription; a timer would read another
  clock and keep firing after a scene stops.
- **The simulation is outside.** Elm has one program; here the match's model is a deterministic WebAssembly module with
  its own fixed tick, and the shell reads it like the runtime reads a port.
