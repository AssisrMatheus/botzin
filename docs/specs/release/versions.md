# Sim, client and assets versions

> **Status:** Partly built (the `Versions` type and `VersionMismatchError`, T-362; the release tool, T-365; the client's
> boot check, record and fit rules, T-366; the dated version form and the sim's client list, T-395). Page 3 of the [engine series](../game/engine/index.md). Decision:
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
match runs the same client version; published version folders never change (INV-RELEASE-003). Local staging and
public hosting use the same CDN layout ([Serving](#serving)).

## The three versions

| Version    | Identifies                                                                                                                                                                                 | Form          | Declared in                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ---------------------------------------------------------- |
| **sim**    | One release of everything the simulation reads: the sim `.wasm`, the content pack, and the map data `tooling/sim-derive` derives for it (heights-only terrain, collision-only shapes blob) | Dated version | The sim release file, `<sim base>/<sim>/release.json`      |
| **client** | One build of the shell: `apps/game` as built, with its JavaScript and the WebAssembly helpers that are not the sim. Includes the bundled browser tab icon                                  | Dated version | The build itself, and `<client base>/<client>/client.json` |
| **assets** | One complete set of the renderer's assets: shapes, textures, interiors, sounds, fonts, HUD images                                                                                          | Dated version | The assets index, `<assets base>/<assets>/index.json`      |

- **One form for all three: a local date and time** (owner, 2026-11-17, T-395). A version is
  `year-month-day-hour.min.sec` in the local time of the machine that stamped it, **without zero padding**: 2026-11-17
  22:04:09 is `2026-11-17-22.4.9`, and 02 is written 2. Every number is a plain decimal with no leading zero (`0` alone
  is allowed), the date and the clock time are real (no month 13, no 31 November, no 29 February in a common year, hour
  0 to 23, minute and second 0 to 59), and nothing else is accepted: no suffix, no padding, no semantic version. A
  development build is `dev` ([below](#when-versions-do-not-fit)), never a dated version.
- **Versions compare by their numbers, never as text.** They are parsed into `[year, month, day, hour, minute, second]`
  and compared field by field, so `2026-11-17-22.10.0` is later than `2026-11-17-22.9.0` (as text it sorts before). Every
  place that orders versions (the client index, the newest client a sim lists, the newest assets version, the asset
  bundler's reuse of older manifests) does so on the parsed numbers. The release tool and the client parse the same
  form (`tooling/asset-pack/src/bundles.rs` `version_fields`, `apps/game/src/engine/versions/dated-version.ts`).
- **A version is a name, never a claim about compatibility.** Sim, client and assets versions are pinned exactly or
  listed exactly, never compared as ranges, so they carry no semantic meaning; the date only makes them readable and
  sortable. The **identity** of a sim version is the SHA-256 of each file it lists, the same hashes the match start
  record signs ([ADR 0020](../../adr/0020-match-integrity.md), decision 3.1) and the validator keeps (INV-NET-010). The
  version is the name for that set of hashes. Which clients a sim accepts is a list in its `release.json`
  ([below](#who-requires-whom)), not a property of the client's number.
- The content pack keeps its own `contentVersion` (`packages/game-schema`, ADR 0011). It is part of a sim release and
  is listed in its `release.json`; the sim version is what a match pins.

### What belongs to which

A file belongs to exactly one of the three:

- **Anything the simulation reads is in the sim release**, including data the renderer also needs. The renderer loads
  that data from the sim release by the same hash, never from a second copy in the assets: the ground the bots stand on
  and the ground drawn must be the same bytes (the shell already relies on this for the terrain split,
  [`../game/shell.md`](../game/shell.md#simulation-loop)).
- **A sim release holds only data derived for the simulation**, never an original or converted game file: the validator
  runs the sim release (INV-RELEASE-001) and may hold only derived data (INV-NET-010). The release holds what `tooling/sim-derive` writes for the validator: `terrain.ter`
  with only its heights (zero bytes when the map has no terrain block), `shapes.blob` with only collision documents, and the content pack, each proved equal to the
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
sim version ──lists exactly──▶ the client versions   (which clients may start a match on it)
            └─pins exactly──▶ assets version
```

1. **A match pins one sim version** (INV-RELEASE-001). Every peer, host, dedicated server and the validator runs the
   same sim version. Different sim versions never play together.
2. **A match pins one client version.** Every peer in the match runs the same client version (owner, 2026-11-17), so
   every peer draws the same thing from the same assets. The client is chosen when the match is created, from the
   clients the sim accepts (usually the newest); it is in the room's settings and the start record, and it does not
   change while the match lasts.
3. **A sim version lists the client versions it accepts**, in its `release.json` as `clients`, an array of dated
   versions: at least one, each published client written out, none twice (owner, 2026-11-17, T-395). The list says which
   clients may create or join a match on that sim, and a client plays a sim only when it is listed (the list is compared
   by parsing the numbers, [above](#the-three-versions)). A published version never changes (INV-RELEASE-003), so a
   client fix that a sim should accept means a **new sim release listing it** (the same files, a new list), never an
   edit of the old release; running matches keep their sim and client, new matches pick a listed client (usually the
   newest). The list is the human promise; the [ABI check](#the-abi-check) is the mechanical backstop.
4. **A client version pins exactly one assets version** (INV-RELEASE-002), baked into the build. Shipping new assets
   means shipping a client that pins them, even when its code did not change; a client never runs against an assets
   set it was not tested with, because a different texture or shape is a visual parity change. A match's assets are
   therefore fixed too. Each newly published sim records the same assets pin as its compatible clients.
5. **Assets require nothing.** An assets set never names a sim or a client.

Consequences for releases:

| Change                                                             | New sim                         | New client                                   | New assets |
| ------------------------------------------------------------------ | ------------------------------- | -------------------------------------------- | ---------- |
| A HUD or renderer bug fixed, no asset touched (new matches only)   | a release listing it, if wanted | yes                                          | no         |
| Asset export changes the published bytes                           | yes (new asset pin)             | yes (new pin)                                | yes        |
| A rule, value or content-pack fix that changes an outcome          | yes                             | no, if the new list names an existing client | no         |
| The sim's frame layout or input block changes (ADR 0024, ADR 0029) | yes                             | yes (reads the new layout)                   | no         |
| A new map, bot or weapon                                           | yes                             | yes (presents it)                            | yes        |

A "release listing it" has the same files as the sim before it and a longer `clients` list: it is a new sim version,
because the old release's list never changes (INV-RELEASE-003).

## Integrity

- **The client checks every sim file it fetches** against the SHA-256 in `release.json`, on the action path, before
  running it: `loadSimFiles` hashes `botzin_sim.wasm`, `content.json` and the map's `terrain.ter` and `shapes.blob`
  (`verifySimFile`) before the content is parsed, the terrain read or the sim instantiated. A hash mismatch, a size
  mismatch, a file the release does not list and a listed file the server does not serve are each an `IntegrityError`
  naming the file (its message starts with `IntegrityError:` because the shell shows only messages). The match scene
  fails before tick 0 with no session; nothing runs from unverified bytes.
- **Asset files are checked by size** against their manifest `bytes` as they arrive; a mismatch fails that bundle's
  load (a blocking bundle fails the scene, a deferred one is a diagnostic). Their `sha256` is checked by the release
  tooling, not by every client load.

## The ABI check

The client reads the sim through the fixed binary frame (ADR 0024: magic `BZFR`, a layout version) and writes inputs
through the fixed input block (ADR 0029). A sim release lists the frame layout and input block versions it exports;
a client build lists the ones it reads and writes. A client refuses to run a sim whose frame layout or input block it
does not know, even if the sim's list names it. A wrong list then fails loudly at load instead of drawing
garbage.

The current client writes input layouts 1 and 2. Both use 32-byte records. When writing layout 1, the client clears the first-person and free-look bits introduced in layout 2. The module still rejects unknown flag bits. The replay validator uses the simulation build named by the replay.

The check runs where the sim is loaded: `scenes/match/sim/sim-files.ts` reads `<sim base>/<sim>/release.json`, parses it
(`parseSimRelease`), and fits it to this build with `simFits` before fetching any other file. A development build
(`client` is `dev`) may run a released sim (`?sim=<version>` from the local CDN, owner answer Q2 of T-370): it checks
both layouts but **skips the sim's `clients` list**, which names released clients only. A released client still needs
to be listed, and never runs a `dev` sim.

## Release files

All three are small JSON files, validated at the boundary like any delivered JSON
([asset-bundles.md](../game/engine/asset-bundles.md#validation)).

```jsonc
// <sim base>/2026-11-17-22.4.9/release.json
{
  "sim": "2026-11-17-22.4.9",
  "assets": "2026-11-10-8.0.0",
  "clients": ["2026-11-17-22.5.0", "2026-11-17-22.6.0"],
  "abi": { "frame": 1, "input": 1 },
  "contentVersion": "mvp-1",
  "files": {
    "botzin_sim.wasm": { "bytes": 412345, "sha256": "…" },
    "content.json": { "bytes": 52011, "sha256": "…" },
    "maps/world_1/terrain.ter": { "bytes": 263000, "sha256": "…" },
    "maps/world_1/shapes.blob": { "bytes": 98000, "sha256": "…" }
  }
}

// <client base>/2026-11-17-22.6.0/client.json   (the same values are compiled into the build)
{ "client": "2026-11-17-22.6.0", "assets": "2026-11-10-8.0.0", "abi": { "frame": [1], "input": [1] } }

// <assets base>/2026-11-10-8.0.0/index.json   (bundle list: asset-bundles.md)
{ "assets": "2026-11-10-8.0.0", "bundles": { "maps/world_1": "maps/world_1/manifest.json" } }
```

## Serving

- **Every version is an immutable folder** (INV-RELEASE-003). In local mode a version counts as published once the
  release tool has written it; the tool refuses to write a version folder that already exists, whatever its bytes. Once published, nothing under `<base>/<version>/`
  changes, so it can be cached forever (`Cache-Control: public, max-age=31536000, immutable`). A fix is a new version,
  never an overwrite.
- **A publisher only stamps the local time** (owner, 2026-11-18). The release tool (sim and client versions) and
  `asset-pack bundle` (assets) take the machine's local date and time, or the version named with `--version`, and
  check nothing about order against the versions already published. Two publishes in the same second get the same
  stamp and meet the existing-folder refusal above; a stamp older than the newest published one (the repeated hour
  when daylight saving time ends) is published as it is. Whether a version is accepted is for whoever consumes it.
- **Channels are the only mutable files**: `<client base>/channels/<name>.json` names the client version a channel
  serves (`{ "client": "2026-11-17-22.6.0" }`), and `<sim base>/channels/<name>.json` names the sim version new matches use. They
  are fetched with `no-cache`.
- Public game links use `/en/game?version=<client>` and `/br/game?version=<client>`. Omitting the query selects the stable client.
- **Every client version has its own URL** (`<client base>/2026-11-17-22.6.0/`). The site's root serves the client the `stable`
  channel names. `<client base>/releases.json` lists every published client with its version, so a page can find a
  client a sim lists.
- The sim and assets bases may be other origins or folders; the client gets all three from its build configuration and
  never hard-codes a CDN path. **Every client version is served from one origin**, because the active-match record
  lives in that origin's storage and every client version must read it.

### Local now, CDN later

The owner authorized public CDN hosting of the playable game and its runtime assets on 2026-11-24
([release asset staging](versions.md#static-release-staging)). Local builds and public releases share the same version layout.

- **Local release mode.** Release tooling writes real version folders, with their `release.json`, `client.json`,
  `index.json`, manifests, `releases.json` and channel files, into a git-ignored local CDN directory (`work/cdn/sim/`,
  `work/cdn/client/`, `work/cdn/assets/`), served by a local static server with the same cache headers. The client is
  configured with those three bases. Every rule on this page (pins, client lists, ABI check, reloads, immutability) runs
  unchanged. The local server is
  the release tool's own `serve` command (Rust, so it runs on Windows, Linux and macOS, INV-PLATFORM-005; T-365).
- **Development mode.** The dev server serves the working tree with the version `dev` for all three: the client is the
  dev server's own page, the sim base is `/__dev/sim/dev/` and the assets base `/__dev/assets/dev/`
  ([below](#when-versions-do-not-fit)), so iterating needs no release step. The loaders, manifests and checks are the
  same code in both modes. The dev server also serves the working tree's assets index at `/__dev/assets/dev/index.json`: the asset groups found on disk (`dev/environment`, `dev/match`, `dev/terrain`), each at a route of that group, and `assets: "dev"`. The boot check (`checkRelease`, given `devAssetsBase` by the engine only when Vite's `DEV` holds) parses it like a released index, so a missing, malformed, empty or other-version index stops the dev page at boot with an error status. The dev server proxies `/sim/` to the local CDN (`BOTZIN_SIM_CDN`, default `http://127.0.0.1:8765`) so a released sim loads on the page's own origin (`tooling/release serve` sends no CORS headers); `PUBLIC_BOTZIN_SIM_BASE` (default `/sim`) is the sim base.

The apps' released assets come from each app's git-ignored `public/assets/` behind `PUBLIC_BOTZIN_ASSETS_BASE`
(T-427, ADR 0043, [asset bundles](../game/engine/asset-bundles.md#apps-public-assets-folder)): `asset-pack push` copies a
released version there with a development pointer, `dev/index.json`, which a page without a pinned version (the dev
server, a build without versions) reads; a release build reads its pinned version and carries no `public/assets/`.

The dev assets index lists `dev/shapes`, a manifest whose file entries map the served dev shape URLs to their SHA-256
hashes (T-401). A source missing from that dev manifest keeps the URL fallback.

### Workspace package versions

Each affected pnpm workspace and its paired Cargo crate take the game release’s UTC timestamp. The package form is `year.month.day-hour.min.sec`, a SemVer-compatible spelling of the CDN ID. Release planning follows Changesets and propagates updates through local runtime consumers and Cargo build dependencies. The client and simulation packages receive the stamp on every nonempty release because both publish a dated artifact. The deployed client and sim packages always match the stable artifact IDs. Unaffected packages keep their existing versions. On a push to `main`, the production workflow supplements authored Changesets with patch entries for the game and workspaces changed since the previous release marker. It consumes the notes, aligns package manifests and lockfiles, and writes a release commit on `main` before publishing. Its `release.json` carries the increasing UTC release ID. A retry at the release commit reuses that ID and its archive when available. [Contributor workflow](../../../CONTRIBUTING.md)

Dependency update entries link their seven-character commit label to the changeset commit when one is available.

### Static release staging

`pnpm --filter @botzin/game run stage:release <dated-client> [--previous <site>] [--sim-version <dated>] [--assets-version <dated>] [--out <dir>] [--base-assets <dir>]`
writes a self-contained static site under `work/cloudflare-site/` by default. The positional date supplies the
client ID and the default ID for new sim releases. Asset exports allocate an independent date when their contents change. Staging builds beside the output and swaps it in after
validation. A successful run prints the selected triple and `PASS stage-release <dated-client>`.

- **Local content export inputs.** `work/assets/`, `work/converted/`, `work/sim/dev/<map>/` (`sim-derive` output, every
  map), the released assets under `apps/game/public/assets/<dated>/` (`asset-pack push`; the newest by its numbers is
  the base), `originals/` (sounds and effect textures the dev routes fall back to) and the built
  `packages/{sim,terrain,movie}/dist/*.wasm`. The asset workstation restores these inputs and builds the WASM packages before staging. Upload its immutable exports directly to the content origin. Set `PUBLIC_ASSETS_BASE_URL` to the exported HTTPS assets directory for local shell staging and in the GitHub `production` environment. A client reads `<PUBLIC_ASSETS_BASE_URL>/<assets-version>/index.json`. The export stores `sim/`, `validation/` and `offline/` alongside `assets/`. Shell staging authenticates metadata reads with the private `BOTZIN_CONTENT_METADATA_TOKEN` environment secret and rejects redirects. The validator reads derived documents directly through its R2 binding. Each newly published client and simulation descriptor pins the chosen asset version. Match startup refuses different client and simulation pins. Historical simulation descriptors that omit the pin retain their explicit client compatibility list. The shell build reads the published pin and manifests. Set `simSource` in `apps/game/content-origin.json` to the exact Git revision that produced the exported simulation. CI builds the validator at that revision and checks both the rebuilt simulation and the validator’s embedded build ID against the published simulation SHA-256.
- **Current content.** Before anything is built, staging hashes `packages/game-schema/fixtures/content.mvp.json` and
  fails with `FAIL stage-release: work/sim/dev predates the committed content` when any derived map's manifest records
  another source (`content.sourceSha256`, `engine/versions/release-content.ts`). The inputs archive is refreshed by
  hand, so a stale pack once shipped a release whose drones neither showed nor healed while the dev server looked
  right; `release-content.test.ts` checks the committed archive the same way wherever LFS is hydrated.
- **Assets.** `assets/<v>/` holds the base version's bundles copied in (sizes and hashes checked, no reference to an
  older folder), `lobby/world` (`asset-pack bundle-lobby`) and the
  [game files bundle](../game/engine/asset-bundles.md#game-files-bundle). Staging compares the entire candidate tree against the
  pinned snapshot and the retained local exports. Identical file names and bytes (apart from the assets stamp in the
  root index) reuse the matching ID. A new tree gets a new dated ID. An explicit existing assets ID
  must match the candidate exactly.
- **Sim.** `release sim --assets <selected-assets-version> --maps <every map> --derived work/sim/dev` publishes one sim version carrying every derived map
  (one shared content pack; `--map` still publishes one), listing this client in `clients`; `sim/channels/stable.json`
  names it. When all sim file hashes and the ABI match the previous stable sim, the new manifest also carries forward
  its accepted client IDs. The old sim manifest keeps its original contents.
- **Client.** `astro build` with `PUBLIC_BOTZIN_CLIENT_VERSION`, `PUBLIC_BOTZIN_ASSETS_VERSION` and
  `PUBLIC_BOTZIN_SIM_VERSION` set to their respective IDs, the three bases at their defaults (`/client`, `/assets`, `/sim`), then
  `release client` and `client/channels/stable.json`. Other `PUBLIC_` variables (relay, signaling, lobby URL) pass
  through from the environment. A page whose URL names no `?sim=` runs `PUBLIC_BOTZIN_SIM_VERSION`
  (`build-versions.ts` `DEFAULT_SIM`), since a released client never runs the `dev` sim.
- **Root and headers.** `index.html` is the stable client's `/` page (its links are absolute), as `tooling/release
serve` answers `/`. `_headers` gives every dated folder `public, max-age=31536000, immutable` and the channels,
  `releases.json` `no-cache` and the root entry `no-store`, with no two rules matching one path.
- **Retention** (owner, 2026-12-01). Each deploy publishes the latest client plus only the older clients on which a
  room or match exists right now; every other older client folder is removed. `--previous` copies the previous
  site's dated folders. Without `--retain-clients` all of them are carried (the default, and the CI fail-safe).
  With `--retain-clients <dated,dated,...>` (the empty string means none) only the listed clients that exist in
  `--previous` are carried, with the `assets/<v>` each pins in its `client.json`; names not present are ignored and a
  malformed name fails the run (CI passes on only dated ids, since a room's client id is its browser's word). Every `sim/` folder is always carried, because the match validator and the sim
  manifests reference them. The previous stable client is always carried too: the directory is asked before the build, and rooms keep opening on that client, in tabs that already run it, until the new one is live; a later deploy removes it once no room remains on it. The checks that read the previous
  stable (its sim, its assets pin, the carried-forward client list and the assets comparison) read `--previous`, never
  the staged copy, so a pruned stable client does not break them. Publishing the new client enumerates the staged
  client folders in `client/releases.json`, so it lists exactly the retained clients plus the new one. Existing client
  and sim IDs are refused before publishing the new builds (INV-RELEASE-003). A first release can omit `--previous`.
  The pure choice of folders is `release-retention.ts`. CI asks the production directory for the live clients
  ([Live releases](../networking/classic-directory.md#live-releases)) before staging; when the answer is missing or
  malformed, it passes no `--retain-clients` and keeps everything, so uncertainty never deletes. The edge sends a
  request naming a removed client to the latest client, and the page forgets saved rooms and match records that name
  an unpublished client.
- **Check.** `release check` runs on the staged root before the swap; `tooling/release serve --root
work/cloudflare-site` serves it locally with the same paths and cache policy.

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
  start record already signs the sim files' hashes (ADR 0020); it also records the sim version and the match's
  client and assets versions, which every peer must equal.
  - **`hello`** (the transport's readiness message, `packages/transport/src/frame.ts`) carries `[assets, client, sim |
null]` as opaque strings the transport never parses; a malformed triple drops the frame. A transport reports them
    to its user as `peerVersions(peer)`, set before the peer is announced.
  - **Room settings** are the host's versions: the room is created on them, and a joiner reads them from the host's
    `hello` (until the ADR 0020 start record exists). `judgePeer` (`scenes/match/net/match-versions.ts`) compares by
    equality only: every version equal is ok; a joiner whose client differs reloads; anything else is refused.
  - **The gate** (`scenes/match/net/version-gate.ts`) wraps the transport: a peer is announced to the match only when it
    is ok, so the simulation never starts for a peer that differs (before tick 0). A joiner reloads through
    `decideBoot` (the published list, the URL with its query and `#` fragment); a peer that still differs after the
    reload, a host facing another client, an unpublished or unlistable match client and a `hello` with no versions are
    each refused, reported through `onConnectionFailed` and logged at error level with both sides' versions. The reload is logged with the URL up to its fragment, never the room secret (INV-NET-003).
  - **Replay header:** `header.versions: { sim, client, assets }`, opaque strings written by the recorder
    (`packages/sim/src/net/replay.rs`, `ReplayVersions`). Replay format version 2 added them (version 3 added the
    seats and signatures beside them, T-526; version 4 the departures, T-528; version 5 the `recovery` section, T-555, written only when a seat was absent, so
    a match without an absence still writes version 4); the recorder refuses a header with a blank version when recording
    starts, and the validator (`packages/validator/src/replay.rs`) refuses an older-version replay by name and a replay
    with a blank version as malformed, never reading either with defaults.
    The validator reads held release names and sim module hashes from their own `release.json` files. Before creating a match or computing a state hash, it refuses an unknown release by name and refuses a known release that differs from the selected release, naming both. It requires the selected release's sim module hash to equal the engine's build hash. Comparisons are exact. A `dev` replay skips release lookup and retains the build-hash check (T-398). The state hash and every sim value are unchanged. The ADR 0020 start record is the replay header's `start` with its
    seats (T-526, `docs/research/replay-format.md`).
- **Replays carry them** in their header, so a replay opens with its own sim and its own client.
- **The active match is remembered on the device.** When a match starts, the client stores an active-match record in
  local storage and clears it when the match ends or is left. The record holds the room id and the match's
  `Versions`, **never the room secret**, which travels only in the URL fragment (INV-NET-003). Its format is frozen
  and versioned (`{ "format": 1, "room": "…", "versions": { … } }`), like `releases.json` and the channel files,
  because every client version reads it. An account service may keep the same record later (serverless or managed,
  INV-PLATFORM-004); it never holds the secret either.
- **The rejoin link is remembered beside it** (owner, 2026-12-04; INV-NET-003 device-local exception). Under its own
  key (`botzin.activeMatch.rejoin`, `{ "format": 1, "link": "…", "room": "…", "seen": <epoch ms> }`), so the frozen
  record and the clients that read it stay unchanged, the match page keeps its own URL, fragment included, and the
  last wall time it ran. It writes the entry with the record and refreshes `seen` every 10 s from its pump while the
  device holds the record; clearing the record clears the entry. The entry never leaves the device. The match's record and its `hello` carry the match's own `Versions` (`data.params.versions`: the engine's assets and client, the sim the page named), each in its own field; `writeActiveMatch` and the body's call are pinned by tests that fail when two fields are swapped.

## Opening the game during a match

A player who is in a match and opens the game (a new tab, a reload, a link to the game's page) gets the client that
match requires (INV-RELEASE-002):

1. Before loading any scene, the engine reads the active-match record.
2. If the record names a client version other than the page's, the page reloads into that client's URL
   (`<client base>/<version>/`), keeping the query and the `#` fragment. That client loads its own pinned assets. This
   step needs no secret.
3. A directory member's newest tab acquires the profile lease and uses its saved admission to resume the room. For an active round it derives the secret again and enters the match automatically. A direct invite without directory admission takes its secret from the current fragment. A device with only a public match record needs the invite link.
   When the record's rejoin entry names the same room, the page offers that link instead: the lobby's status line is
   the whole link ("Return to your match in room …"). The room exists for this device only while its seat can be
   reclaimed: every peer keeps a lost seat for the seat grace (150 s, `SEAT_GRACE_MS`) and then removes it, so an
   entry last seen that long ago means the room is gone. That needs no server, so it holds online, offline and on a
   LAN alike. The page then clears the record and the entry and says nothing, on its own client or another (no
   reload, no read of the published list), unless its fragment opens that very room on its own client, which still
   rejoins. A same-client record without an entry is treated the same way; an entry still fresh while the lobby is
   open is dropped from the status line when the grace ends. A record from an older client, with no entry, keeps the
   steps below unchanged.
4. If the match's client is no longer published, the record is cleared and the page shows why, instead of loading a
   client that would draw the match differently from the other peers.
   If the list of published clients cannot be read, the record is kept and the page says the list could not be
   read: the client may still be published.

A landing always opens the latest published client (owner, 2026-12-01); offline, the installed release answers
([offline.md](offline.md#serving)). A saved room admission therefore pins its client only while its match is in
progress (`room-pin.ts`): the admission names the round its seat last learned. The page then follows the pin only
when the published list confirms the client. If the client is no longer published, the page forgets the admission,
boots on the current client and says why; if the list cannot be read, it keeps the admission, does not redirect and
says so. A room in the lobby stays on the latest client, where the directory no longer finds it.

The same reload happens when a room, invite or replay names a client other than the page's. Outside those flows, opening an older game page selects the stable channel automatically. Browser navigation from a dated locale bookmark enters the public locale URL with its original pin so the browser can first check for a round or match in progress.

## When versions do not fit

| Situation                                                              | What happens                                                                                                                                                           |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The pinned assets index is missing or names another version            | Boot fails with an error status; the page cannot draw                                                                                                                  |
| A room, invite or replay names a client other than this page's         | The page reloads into that client's URL, keeping the query and the `#` fragment (the room secret, INV-NET-003)                                                         |
| A new match is created on a sim whose `clients` list omits this client | The page finds the newest client in `releases.json` that the list names and reloads into it, as above                                                                  |
| The required client is not published, or none accepts that sim         | The scene fails with an error the HUD shows; nothing loads                                                                                                             |
| A joining peer runs another sim or client version                      | The joiner reloads into the match's client (which runs the match's sim); a peer that still differs is refused before tick 0, as a different start-record hash is today |
| The ABI check fails                                                    | The match scene fails; the release is wrong and the error says which layout version was missing                                                                        |

A development build uses the version `dev` for all three. `dev` fits only `dev`: a development page never joins a
released room, and a released page never loads a `dev` sim.

## Open

1. Channel names (`stable`, `beta`, …) and who moves them.
2. Retirement: decided by the owner on 2026-12-01. A version folder is never edited (INV-RELEASE-003); retiring
   removes a whole client folder at deploy time, and only a client on which no room or match currently exists (see
   Retention). Sims stay. A replay recorded on a removed client no longer opens on that client, which the owner
   accepted; it opens on the latest client or not at all.

## Covers

- `apps/game/src/engine/versions/versions.ts` the `Versions` type and `VersionMismatchError`
- `apps/game/src/engine/versions/` the client side: the dated version form, its parsing and comparison and the sim's client list (`dated-version.ts`), the release files
  (`release-files.ts`), the fit of a sim and a client (`compatibility.ts`), the ABI this build reads and writes
  (`abi.ts`), the versions compiled into the build (`build-versions.ts`), the active-match record (`active-match.ts`),
  the boot decision (`boot.ts`), the saved room's client pin (`room-pin.ts`), sim-file integrity (`integrity.ts`) and the check that staging runs on the
  derived content (`release-content.ts`) and the choice of which previous client folders a release keeps (`release-retention.ts`)
- `apps/game/src/engine/engine.ts` the boot check before the first scene
- `apps/game/src/shell/lobby/Lobby.tsx` the rejoin link in the lobby's status line
- `apps/game/src/scenes/match/net/net-session.ts` the rejoin entry written with the record and its heartbeat
- `apps/game/src/pages/_GameIsland.tsx` the saved room's client pin check before the redirect
- `apps/game/src/classic-network/client.ts` `forgetSavedRoom`
- `apps/game/src/pages/client.json.ts` the build's `client.json`
- `tooling/asset-pack/src/push.rs` the push of a released assets version into the apps' `public/assets/` (T-427)
- `apps/game/astro.config.mjs` the build's base and variables, reading `--mode <m>` and `--mode=<m>`
- `apps/game/e2e/versions.ts` the reload into a match's client against a served local CDN
- `packages/transport/src/frame.ts` the `hello` that carries the three versions and refuses a malformed one
- `packages/transport/src/transport.ts` `PeerVersions` and `Transport.peerVersions`
- `packages/transport/src/trystero.ts` the versions on the peer-to-peer transport: announced after the peer's `hello`
- `packages/relay-transport/src/relay.ts` the versions on the relay transport
- `apps/game/src/scenes/match/net/match-versions.ts` the peer judgement, by equality only
- `apps/game/src/scenes/match/net/version-gate.ts` the gate that holds a peer back before tick 0, or reloads the joiner
- `apps/game/src/scenes/match/net/select-transport.ts` the versions the page declares and the gate around its transport
- `packages/sim/src/net/replay.rs` `ReplayVersions` and the replay format version
- `packages/sim/src/net/session.rs` the blank-version refusal when recording starts
- `packages/validator/src/replay.rs` decoding the replay header's versions, refusing the old format
- `tooling/sim-derive/src/record.rs` the fixture replays' versions
- `tooling/sim-derive/src/tamper.rs` the tamper cases for the replay header's versions
- `apps/game/e2e/net-versions.ts` two peers on a real relay with a test double on one peer's client version
- `tooling/release/src/` — local release publication, validation and serving.
- `tooling/asset-pack/src/bundles.rs` — the dated version form (`version_fields`), the assets publisher's stamp and ordering.
- `packages/game-schema/schema/sim-release-v1.schema.json` — sim release schema.
- `packages/game-schema/schema/client-release-v1.schema.json` — client release schema.
- `packages/game-schema/schema/releases-v1.schema.json` — client release index schema.
- `packages/game-schema/schema/channel-v1.schema.json` — channel schema.
- `apps/game/src/scenes/match/sim/sim-files.ts` the released sim's fetch, ABI check and file hashing (T-392)
- `apps/game/src/engine/versions/release-check.ts` also checks the dev server's assets index (T-392)
- `packages/validator/src/releases.rs` release names and module hashes read from release files (T-398)
- `packages/validator/src/validate.rs` the pre-tick release identity and build checks (T-398)
- `packages/validator/src/cli.rs` loading held release files for validation (T-398)
- `packages/validator/src/verdict.rs` named release refusal reasons (T-398)
