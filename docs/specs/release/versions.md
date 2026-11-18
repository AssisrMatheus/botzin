# Sim, client and assets versions

> **Status:** Partly built (the `Versions` type and `VersionMismatchError`, T-362; the release tool, T-365; the client's
> boot check, record and fit rules, T-366). Page 3 of the [engine series](../game/engine/index.md). Decision:
> [ADR 0032](../../adr/0032-sim-client-and-asset-versions.md). Rules: INV-RELEASE-001, INV-RELEASE-002, INV-RELEASE-003
> ([`invariants/release.md`](../../invariants/release.md)).

The game ships as three things that change at different speeds: the **simulation** that decides outcomes, the
**client** (the shell: renderer, HUD, I/O) that presents it, and the **assets** the client draws and plays. Each has
its own version. This page says what each version identifies, which one requires which, where each is declared, how
the three travel between scenes, peers and replays, and what happens when they do not fit.

Owner requirements (2026-11-17):

- A shell fix (a UI bug) ships without changing the sim. Matches are played on one specific sim version, and a sim
  version requires a specific client.
- The client says which assets version it requires.
- An assets version covers **all** assets at once, never one asset. The shell may change while the assets stay.
- The versions are carried everywhere: between scenes, between peers, into replays.

Owner answers the same day: a match runs one sim version (INV-RELEASE-001); a client pins one assets version, and a
player who opens the game while in a match loads the version that match requires (INV-RELEASE-002); every peer in a
match runs the same client version; published version folders never change (INV-RELEASE-003). Nothing is served
publicly for now: everything runs locally, laid out and served exactly as it would be from a CDN ([Serving](#serving)).

## The three versions

| Version    | Identifies                                                                                                                                                                                   | Form                                 | Declared in                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------- |
| **sim**    | One release of everything the simulation reads: the sim `.wasm`, the content pack, and the map data `tooling/sim-derive` derives for it (heights-only terrain, collision-only shapes blob)   | Release id `YYYY.MM.DD.N`            | The sim release file, `<sim base>/<sim>/release.json`      |
| **client** | One build of the shell: `apps/game` as built, with its JavaScript and the WebAssembly helpers that are not the sim. Any image in it is made for the port, never original (INV-ORIGINALS-005) | Semantic version `MAJOR.MINOR.PATCH` | The build itself, and `<client base>/<client>/client.json` |
| **assets** | One complete set of the renderer's assets: shapes, textures, interiors, sounds, fonts, HUD images                                                                                            | Release id `YYYY.MM.DD.N`            | The assets index, `<assets base>/<assets>/index.json`      |

- **Sim and assets versions are opaque release ids.** They are pinned exactly, never compared as ranges, so they need
  no semantic meaning; the date form only keeps them readable and sortable. The **identity** of a sim version is the
  SHA-256 of each file it lists, the same hashes the match start record signs
  ([ADR 0020](../../adr/0020-match-integrity.md), decision 3.1) and the validator keeps (INV-NET-010). The release id is
  the name for that set of hashes.
- **The client version is semantic**, because sim releases accept a range of clients. A patch release changes nothing a
  sim or an assets set relies on; a minor release may add what a newer sim needs; a major release drops support for
  older sims.
- The content pack keeps its own `contentVersion` (`packages/game-schema`, ADR 0011). It is part of a sim release and
  is listed in its `release.json`; the sim version is what a match pins.

### What belongs to which

A file belongs to exactly one of the three:

- **Anything the simulation reads is in the sim release**, including data the renderer also needs. The renderer loads
  that data from the sim release by the same hash, never from a second copy in the assets: the ground the bots stand on
  and the ground drawn must be the same bytes (the shell already relies on this for the terrain split,
  [`../game/shell.md`](../game/shell.md#simulation-loop)).
- **A sim release holds only data derived for the simulation**, never an original or converted game file: the validator
  runs the sim release (INV-RELEASE-001) and may hold only derived data (INV-NET-010), and original files are never
  published (INV-ORIGINALS-005). The release holds what `tooling/sim-derive` writes for the validator: `terrain.ter`
  with only its heights, `shapes.blob` with only collision documents, and the content pack, each proved equal to the
  original by `sim-derive` before it is written ([`tooling/index.md`](../../../tooling/index.md#sim-derive)). The
  match feeds the sim the original `.ter` from `/__dev/` today ([`../game/shell.md`](../game/shell.md#simulation-loop));
  feeding it the derived documents is a task (T-372).
- **Code is in the client**, except the sim `.wasm`. The terrain and movie WebAssembly helpers the renderer uses are
  client code.
- **Everything the renderer and the audio only present** is in the assets.

This split is a design rule, not an invariant: the owner left it to whatever makes sense (2026-11-17). It holds while
it serves the reasons above; a better split replaces it through a new ADR.

## Who requires whom

```text
match / room / replay ──pins exactly──▶ sim version
                      └─pins exactly──▶ client version ──pins exactly──▶ assets version
sim version ──accepts a range of──▶ client versions   (which clients may start a match on it)
```

1. **A match pins one sim version** (INV-RELEASE-001). Every peer, host, dedicated server and the validator runs the
   same sim version. Different sim versions never play together.
2. **A match pins one client version.** Every peer in the match runs the same client version (owner, 2026-11-17), so
   every peer draws the same thing from the same assets. The client is chosen when the match is created, from the
   clients the sim accepts (usually the newest); it is in the room's settings and the start record, and it does not
   change while the match lasts.
3. **A sim version accepts a range of client versions**, written in its `release.json` as a semver range
   (`">=0.4.0 <0.5.0"`). Comparators are separated by spaces, never commas, the form npm's `semver` reads, so the
   client and the release tool read the same range. The range says which clients may create or join a match on that
   sim; it is how a client fix ships without a new sim: new matches pick the fixed client, running matches keep theirs.
   The range is the human promise; the [ABI check](#the-abi-check) is the mechanical backstop.
4. **A client version pins exactly one assets version** (INV-RELEASE-002), baked into the build. Shipping new assets
   means shipping a client that pins them, even when its code did not change; a client never runs against an assets
   set it was not tested with, because a different texture or shape is a visual parity change. A match's assets are
   therefore fixed too, through its client.
5. **Assets require nothing.** An assets set never names a sim or a client.

Consequences for releases:

| Change                                                             | New sim | New client          | New assets |
| ------------------------------------------------------------------ | ------- | ------------------- | ---------- |
| A HUD or renderer bug fixed, no asset touched (new matches only)   | no      | patch               | no         |
| Assets reconverted or a texture fixed                              | no      | patch (new pin)     | yes        |
| A rule, value or content-pack fix that changes an outcome          | yes     | no, if in range     | no         |
| The sim's frame layout or input block changes (ADR 0024, ADR 0029) | yes     | minor or major      | no         |
| A new map, bot or weapon                                           | yes     | minor (presents it) | yes        |

## Integrity

- **The client checks every sim file it fetches** against the SHA-256 in `release.json`, on the action path, before
  running it. A mismatch fails the match scene; nothing runs from unverified bytes.
- **Asset files are checked by size** against their manifest `bytes` as they arrive; a mismatch fails that bundle's
  load (a blocking bundle fails the scene, a deferred one is a diagnostic). Their `sha256` is checked by the release
  tooling, not by every client load.

## The ABI check

The client reads the sim through the fixed binary frame (ADR 0024: magic `BZFR`, a layout version) and writes inputs
through the fixed input block (ADR 0029). A sim release lists the frame layout and input block versions it exports;
a client build lists the ones it reads and writes. A client refuses to run a sim whose frame layout or input block it
does not know, even if the declared range includes it. A wrong range then fails loudly at load instead of drawing
garbage.

## Release files

All three are small JSON files, validated at the boundary like any delivered JSON
([asset-bundles.md](../game/engine/asset-bundles.md#validation)).

```jsonc
// <sim base>/2026.11.17.1/release.json
{
  "sim": "2026.11.17.1",
  "client": ">=0.4.0 <0.5.0",
  "abi": { "frame": 1, "input": 1 },
  "contentVersion": "mvp-1",
  "files": {
    "botzin_sim.wasm": { "bytes": 412345, "sha256": "…" },
    "content.json": { "bytes": 52011, "sha256": "…" },
    "maps/world_1/terrain.ter": { "bytes": 263000, "sha256": "…" },
    "maps/world_1/shapes.blob": { "bytes": 98000, "sha256": "…" }
  }
}

// <client base>/0.4.2/client.json   (the same values are compiled into the build)
{ "client": "0.4.2", "assets": "2026.11.10.1", "abi": { "frame": [1], "input": [1] } }

// <assets base>/2026.11.10.1/index.json   (bundle list: asset-bundles.md)
{ "assets": "2026.11.10.1", "bundles": { "maps/world_1": "maps/world_1/manifest.json" } }
```

## Serving

- **Every version is an immutable folder** (INV-RELEASE-003). In local mode a version counts as published once the
  release tool has written it; the tool refuses to write a version folder that already exists with different bytes. Once published, nothing under `<base>/<version>/`
  changes, so it can be cached forever (`Cache-Control: public, max-age=31536000, immutable`). A fix is a new version,
  never an overwrite.
- **Channels are the only mutable files**: `<client base>/channels/<name>.json` names the client version a channel
  serves (`{ "client": "0.4.2" }`), and `<sim base>/channels/<name>.json` names the sim version new matches use. They
  are fetched with `no-cache`.
- **Every client version has its own URL** (`<client base>/0.4.2/`). The site's root serves the client the `stable`
  channel names. `<client base>/releases.json` lists every published client with its version, so a page can find a
  client that fits a sim range.
- The sim and assets bases may be other origins or folders; the client gets all three from its build configuration and
  never hard-codes a CDN path. **Every client version is served from one origin**, because the active-match record
  lives in that origin's storage and every client version must read it.

### Local now, CDN later

Nothing is served publicly for now (owner, 2026-11-17), and publishing original or converted game assets needs the
original owners' grant (INV-ORIGINALS-005). The system still **behaves exactly as if it were served from a CDN**:

- **Local release mode.** Release tooling writes real version folders, with their `release.json`, `client.json`,
  `index.json`, manifests, `releases.json` and channel files, into a git-ignored local CDN directory (`work/cdn/sim/`,
  `work/cdn/client/`, `work/cdn/assets/`), served by a local static server with the same cache headers. The client is
  configured with those three bases. Every rule on this page (pins, ranges, ABI check, reloads, immutability) runs
  unchanged. Going public later is a change of the three bases and a publish step, nothing else. The local server is
  the release tool's own `serve` command (Rust, so it runs on Windows, Linux and macOS, INV-PLATFORM-005; T-365).
- **Development mode.** The dev server serves the working tree with the version `dev` for all three: the client is the
  dev server's own page, the sim base is `/__dev/sim/dev/` and the assets base `/__dev/assets/dev/`
  ([below](#when-versions-do-not-fit)), so iterating needs no release step. The loaders, manifests and checks are the
  same code in both modes.

## Carrying the versions

One value type, built once at boot and frozen:

```ts
type Versions = {
  readonly client: string; // this page's build; never changes without a reload
  readonly assets: string; // the assets this build pins; never changes without a reload
  readonly sim: string | null; // the sim the scene runs, or null for a scene with no sim
};
```

- **The engine holds `client` and `assets`** for the page's lifetime ([engine-and-scene.md](../game/engine/engine-and-scene.md)).
- **Every scene's params carry a `Versions`.** The scene manager fills `client` and `assets` from the engine; the
  navigating scene or the URL supplies `sim`. A scene's `resolve` refuses params whose `client` or `assets` differ from
  the engine's ([scene-management.md](../game/engine/scene-management.md#versions-on-every-transition)).
- **A scene that hands off passes its `Versions` on.** A lobby that starts a match passes the sim the room agreed on; the
  match passes the same value to the results screen.
- **The shell bus carries the active scene's `Versions`** so the HUD can show them and a bug report includes them.
- **Every log line's context and every error report include them** (`architecture/logging.md`).
- **The network carries them.** A peer's `hello`, the room's settings and the match start record carry all three. The
  start record already signs the sim files' hashes (ADR 0020); it also records the sim release id and the match's
  client and assets versions, which every peer must equal.
- **Replays carry them** in their header, so a replay opens with its own sim and its own client.
- **The active match is remembered on the device.** When a match starts, the client stores an active-match record in
  local storage and clears it when the match ends or is left. The record holds the room id and the match's
  `Versions`, **never the room secret**, which travels only in the URL fragment (INV-NET-003). Its format is frozen
  and versioned (`{ "format": 1, "room": "…", "versions": { … } }`), like `releases.json` and the channel files,
  because every client version reads it. An account service may keep the same record later (serverless or managed,
  INV-PLATFORM-004); it never holds the secret either.

## Opening the game during a match

A player who is in a match and opens the game (a new tab, a reload, a link to the game's page) gets the client that
match requires (INV-RELEASE-002):

1. Before loading any scene, the engine reads the active-match record.
2. If the record names a client version other than the page's, the page reloads into that client's URL
   (`<client base>/<version>/`), keeping the query and the `#` fragment. That client loads its own pinned assets. This
   step needs no secret.
3. If the page's client is the match's, the match is rejoined only when the current `#` fragment carries that room's
   secret; otherwise the page asks the player to open their invite link. The record alone never rejoins a room.
4. If the match's client is no longer published, the record is cleared and the page shows why, instead of loading a
   client that would draw the match differently from the other peers.
   If the list of published clients cannot be read, the record is kept and the page says the list could not be
   read: the client may still be published.

The same reload happens when a room, invite or replay names a client other than the page's.

## When versions do not fit

| Situation                                                        | What happens                                                                                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The pinned assets index is missing or names another version      | Boot fails with an error status; the page cannot draw                                                                                                                  |
| A room, invite or replay names a client other than this page's   | The page reloads into that client's URL, keeping the query and the `#` fragment (the room secret, INV-NET-003)                                                         |
| A new match is created on a sim whose range excludes this client | The page finds the newest client in `releases.json` the range accepts and reloads into it, as above                                                                    |
| The required client is not published, or none accepts that sim   | The scene fails with an error the HUD shows; nothing loads                                                                                                             |
| A joining peer runs another sim or client version                | The joiner reloads into the match's client (which runs the match's sim); a peer that still differs is refused before tick 0, as a different start-record hash is today |
| The ABI check fails                                              | The match scene fails; the release is wrong and the error says which layout version was missing                                                                        |

A development build uses the version `dev` for all three. `dev` fits only `dev`: a development page never joins a
released room, and a released page never loads a `dev` sim.

## Open

1. Channel names (`stable`, `beta`, …) and who moves them.
2. Retirement. A version folder is never edited (INV-RELEASE-003); retiring removes a whole folder, and only when no
   retained index, client, match or replay references it. Clients stay published while a match pinned to them can be
   rejoined and while replays naming them can be opened or challenged (ADR 0032). Who decides retirement is open.

## Covers

- `apps/game/src/engine/versions/versions.ts` the `Versions` type and `VersionMismatchError`
- `apps/game/src/engine/versions/` the client side: semantic versions and ranges (`semver.ts`), the release files
  (`release-files.ts`), the fit of a sim and a client (`compatibility.ts`), the ABI this build reads and writes
  (`abi.ts`), the versions compiled into the build (`build-versions.ts`), the active-match record (`active-match.ts`),
  the boot decision (`boot.ts`) and sim-file integrity (`integrity.ts`)
- `apps/game/src/engine/engine.ts` the boot check before the first scene
- `apps/game/src/pages/client.json.ts` the build's `client.json`
- `apps/game/e2e/versions.ts` the reload into a match's client against a served local CDN
- `tooling/release/src/` — local release publication, validation and serving.
- `packages/game-schema/schema/sim-release-v1.schema.json` — sim release schema.
- `packages/game-schema/schema/client-release-v1.schema.json` — client release schema.
- `packages/game-schema/schema/releases-v1.schema.json` — client release index schema.
- `packages/game-schema/schema/channel-v1.schema.json` — channel schema.
