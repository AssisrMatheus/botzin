# 0032. Three versions: sim, client and assets, pinned in one direction and carried everywhere

- **Status:** Accepted with changes R1-R7 (independent re-architect review, 2026-11-17; R1-R3 were blocking), all
  applied to the specs the same day ([Review](#review-2026-11-17)). V1-V3 are INV-RELEASE-001 to 003; V4 is a design
  rule. Owner answers: [below](#owner-answers-2026-11-17). Amended 2026-11-17 (owner): [dated versions and a client
  list](#amendment-2026-11-17-dated-versions-and-the-sims-client-list), which replace the semantic client version and the
  client range.
- **Date:** 2026-11-17

## Context

- **Owner requirements, 2026-11-17.** Three versions that talk to each other:
  - a **server/sim** version: a UI bug may be fixed in the shell without changing the sim; matches are played on a
    specific sim version, which requires a specific client;
  - a **client** version: the shell build, which says which assets version it requires;
  - an **assets** version, for all assets at once, never per asset; the shell may change while the assets stay.
  - The versions are carried back and forth between scenes and everywhere else.
- **What exists.** The content pack has a `contentVersion` (`packages/game-schema`, ADR 0011). ADR 0020 decision 3.1
  signs, in each match's start record, the SHA-256 of the sim `.wasm` and of every document the sim reads.
  INV-NET-010 keeps every released sim build and content set verifiable by hash. The shell reads a fixed frame with a
  layout version (ADR 0024) and writes a fixed input block (ADR 0029). The client is served from a CDN
  (INV-PLATFORM-004). There is no release version for the client or the assets.

## Decision

1. **Three versions.** _Sim_: a release of the sim `.wasm`, the content pack and the sim's map data, named by a release
   id and identified by its files' hashes. _Client_: the shell build, named by a dated version (amended, below). _Assets_: one complete set
   of renderer assets, named by a dated version ([`specs/release/versions.md`](../specs/release/versions.md#the-three-versions)).
2. **One direction of requirement.** A match pins one sim version and one client version exactly, and every
   participant runs both. A sim version lists the clients that may create or join a match on it (amended, below: an exact list, not a semver range). A client pins exactly one assets version. Assets require nothing. A player who opens the game while in a
   match loads the match's client.
3. **What belongs where.** Anything the sim reads is in the sim release, and the renderer reads it from there when it
   needs it too. A sim release holds only data derived for the simulation, never an original or converted game file
   (INV-NET-010, INV-ORIGINALS-005). Code is in the client, except the sim `.wasm`, and any image in the client is made
   for the port. Everything only presented is in the assets.
4. **A mechanical backstop.** A sim release lists its frame layout and input block versions; a client refuses a sim it
   cannot read, whatever the declared range says.
5. **Immutable folders, mutable channels, carried everywhere.** Each version is an immutable CDN folder; small channel
   files say what is current. One frozen `Versions` value (client, assets, sim) is held by the engine, put in every
   scene's params, shown through the shell bus, logged, sent in `hello`, room settings and the start record, and written
   into replay headers. A mismatch reloads the page into a client that fits, keeping the `#` fragment. The device keeps
   an active-match record (room id and `Versions`, never the room secret, INV-NET-003) in a frozen, versioned format;
   every client version is served from one origin so every version can read it. The client verifies sim files against
   their hashes before running them.

### 6. Invariant proposals for the owner

- **V1.** A match runs exactly one sim version; every participant (peers, host, dedicated server, validator) runs it.
- **V2.** A client build pins exactly one assets version and never runs against another.
- **V3.** A published version folder is never changed; a fix is a new version.
- **V4.** Data the simulation reads is versioned with the simulation, never with the assets.

### Owner answers, 2026-11-17

- **V1, V3:** accepted as INV-RELEASE-001 and INV-RELEASE-003.
- **V2:** accepted with a clarification, as INV-RELEASE-002: a match requires a specific client version, and a player
  in that match who opens the game loads that version.
- **V4:** "depends on what makes sense". Not an invariant; it stays a design rule in the spec, replaceable by a later
  ADR.
- **Peers' client versions:** every peer in a match runs the same client version.
- **Serving:** the versions will not be served publicly for now, but everything behaves as if they were: local version
  folders with the CDN's layout, headers and rules ([local now, CDN later](../specs/release/versions.md#local-now-cdn-later)).

### Review, 2026-11-17

The independent `re-architect` review accepted this ADR with changes R1-R7, all applied to
[`specs/release/versions.md`](../specs/release/versions.md) and
[`asset-bundles.md`](../specs/game/engine/asset-bundles.md) the same day:

| Id  | Change                                                                                                                   | Blocking |
| --- | ------------------------------------------------------------------------------------------------------------------------ | -------- |
| R1  | A sim release holds only derived data (heights, collision, statics blob, content pack); the raw `.ter` moves out (T-372) | yes      |
| R2  | The active-match record never holds the room secret; rejoining needs the secret in the `#` fragment                      | yes      |
| R3  | No original art in the client build                                                                                      | yes      |
| R4  | The record's format is frozen and versioned; every client version is served from one origin                              | no       |
| R5  | Retiring removes whole folders only, never one an index still references; local "published" defined                      | no       |
| R6  | The client hashes sim files before running them; asset files are size-checked on arrival                                 | no       |
| R7  | Client retention settled the same way in the spec and here                                                               | no       |

## Amendment, 2026-11-17: dated versions and the sim's client list

Owner decision, 2026-11-17 (T-395). It supersedes the semantic client version, the `YYYY.MM.DD.N` release ids and the
semver range in decisions 1 and 2, and the "semantic versions" row of [Why](#why):

1. **One form for all three versions.** A sim, client or assets version is a local date and time,
   `year-month-day-hour.min.sec`, **without zero padding** (2026-11-17 22:04:09 is `2026-11-17-22.4.9`). Local time, as
   the owner chose; the stamp is the machine's clock when the release tool or the assets bundler writes it. A
   development build stays `dev`.
2. **Compared by number, never as text.** Versions parse into six numbers and compare field by field (`22.10.0` is later
   than `22.9.0`), and a zero-padded or impossible date is refused, so there is one spelling per instant and the
   release tool, the client and the asset bundler agree on order.
3. **A sim lists its clients.** A sim's `release.json` holds `clients`, an array of the exact client versions it accepts,
   replacing the semver range; a client plays a sim only when listed and when its ABI layouts match (decision 4 is
   unchanged). A published release never changes (INV-RELEASE-003), so a client fix that a sim should accept means a new
   sim release listing the fixed client.

| Alternative                                          | Why it lost                                                                                                                                                                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep semantic client versions and the range          | The owner chose dated versions for everything; a range promised compatibility with clients nobody had tested against that sim                                                                            |
| Dated versions with zero padding (`22.04.09`)        | Two spellings of one number invite text comparison and mismatches between tools; the owner asked for the unpadded form                                                                                   |
| UTC instead of local time                            | The owner chose local time; the stamp is a name, not a clock reading anyone converts, and the tool's order is by the numbers it holds                                                                    |
| Stamps taken from the clock with no ordering check   | Two releases in one second collide, and the repeated hour of a daylight-saving change gives a later release a smaller version; refusing a stamp that is not newer is cheap and keeps "newest" meaningful |
| A sim release that names the client range and a list | Two sources of truth; the list is the stricter and the simpler rule to check mechanically                                                                                                                |

4. **Stamps only go forward** (orchestrator decision, recorded as an owner question, 2026-11-18). A publisher (release tool:
   sim and client; asset-pack: assets) refuses a version that is not strictly newer, by its numbers, than the newest
   version already published in that root, with a named error. Local time can repeat an hour when daylight saving
   time ends, and two publishes can land in one second; without this rule a later release could get an equal or smaller
   version and lose "newest".

Consequences: the release tool (`--clients`), the client's version module (`dated-version.ts`), the release, sim,
assets, client and channel schemas, the asset bundler's stamp and the local CDN (`work/cdn`, republished under dated
versions as local test data) follow; the code that carries versions as strings (T-367) is unchanged. Not decided here: the
local stamp is read from the host's clock and zone, so two machines may stamp the same instant differently; a version
is never recomputed from its text, and the publisher's rule above orders what one root holds.

## Why

| Alternative                                   | Why it lost                                                                                                                                                                       |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One version for everything                    | A HUD fix would need a new sim, and new sims fragment matchmaking and the validator's store for no outcome change                                                                 |
| Per-asset versions                            | The owner ruled it out; it also lets untested combinations of assets ship                                                                                                         |
| The client accepts a range of assets versions | An untested assets set is a visual parity change the client was never checked against; an exact pin costs only a patch release                                                    |
| The sim pins one exact client                 | Every UI fix would need a new sim release, which the owner's first requirement exists to avoid. The match pins one client instead, so a fix reaches new matches without a new sim |
| Content-hash URLs only, no release ids        | Hashes stay the identity (ADR 0020), but people, logs and channels need a name; the release id names a hash set                                                                   |
| Semantic versions for sim and assets          | They are never compared as ranges, so a semantic claim would carry no meaning                                                                                                     |

## Consequences

- The client build needs its version, its assets pin and its ABI list compiled in; release tooling writes
  `release.json`, `client.json`, `index.json`, `releases.json` and the channel files.
- Room protocol, start record and replay header gain version fields (ADR 0020's start record already carries the sim
  hashes).
- Publishing an assets version publicly needs the original owners' grant (INV-ORIGINALS-005). Until then every version
  is built and served locally with the CDN's layout and rules, so going public is a change of bases and a publish step.
- The client keeps an active-match record on the device so that opening the game during a match loads the match's
  client (INV-RELEASE-002).
- Clients stay published while a match pinned to them can be rejoined and while replays naming them can be opened or
  challenged.
