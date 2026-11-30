# 0020. Match integrity: signed inputs, in-sim input legality, checkpoint hashes, and ranked results only from re-simulation

- **Status:** Proposed (T-127, 2026-11-07). Needs an independent `re-architect` review (`adr/index.md`). The invariant
  proposals in [Decision 8](#8-invariant-proposals-for-the-owner) need the owner.
- **Date:** 2026-11-07

## Context

- **Owner requirement, 2026-11-07** (`requirements.md` G4, "Match integrity and anti-cheat"): protect every match as
  far as a browser game can, on every transport. Own-view client changes are accepted, and so is the extra access of a
  player who hosts when there is no hosted server. The design assumes the client can be read and changed. A running
  match must be shown valid. A ranked match's replay is uploaded and re-simulated by a validation service that does not
  run live matches and is faster than real time.
- **Owner, 2026-11-07** (`tasks/open/T-127-adr-match-integrity.md`, Notes): multiplayer need not be server-authoritative,
  and peer-to-peer rollback stays. INV-NET-002 (amended the same day) makes the topology a `Transport` choice:
  peer-to-peer, the relay, a player-hosted match, or a dedicated server run by us or by players. Rollback is the netcode
  on all of them. INV-PLATFORM-004 (amended): P2P and player-hosted matches never need a server we operate, dedicated
  servers are optional, and every other server piece, replay validation included, is serverless or managed.
- **What the port already has:**
  - **Every peer runs the whole sim and peers exchange only inputs** (ADR 0006 Decision 1; ADR 0011). `tick_with`
    (`packages/sim/src/tick.rs`) is a function of the content, the state, the inputs and a stateless world. No clock and
    no globals.
  - **Hashing:** the state hash is FNV-1a 64 over a canonical serde walk of `MatchState`
    (`packages/sim/src/hash.rs`). Determinism is pinned by `GOLDEN_HASH_10000` (`packages/sim/src/tests/sync.rs:43`)
    and by MVP oracle step 6 (`apps/game/e2e/mvp.ts:635-653`: every tick's hash is equal on both pages over the relay).
  - **Live checks in the rollback session** (`packages/sim/src/net/session.rs`):
    - Every confirmed tick's `(tick, hash)` is logged. Every 30th (`HASH_EVERY`) is sent as a checkpoint, and the first
      mismatch is recorded as a `Desync` (`advance_confirmed`, `check_hash`, `compare`, lines 646-710). ADR 0006 says
      "A mismatch is a bug: in the MVP the match stops with a diagnostic".
    - A remote frame counts only if its tick lies in `(confirmed, confirmed + MAX_AHEAD]` and it holds exactly one input
      of the remote client. The first frame for a tick wins (`receive`, lines 560-570).
  - **The tick path is being made allocation-free** (T-125). Rollback must fit ADR 0006 gate B: one save ≤ 1 ms, and a
    full-depth rollback ≤ 16 ms, within ADR 0010's window `W = 8`.
  - **Relay sealing** (ADR 0013): every frame is sealed with AES-256-GCM under keys derived from the room secret, one key
    per sender id (`packages/relay-transport/src/crypto.ts:70-76`, `info: frame|<senderId>`). The relay holds no secret,
    so it cannot read or forge a frame. Any room member, though, can derive every sender's key. The seal therefore proves
    "someone who knows the room secret", not "this player".
  - **The input type is wider than the original's `Move`.** `ClientInput` (`packages/game-schema/src/input.rs`) carries
    `f32` axes, yaw and pitch. The input codec rejects only NaN and infinity (`packages/input-codec/src/lib.rs:115-120`).
    The original clamps every axis to `[-1, 1]` and quantises it to 1/16, and quantises angles to `2π/65536` (`Move`
    clamp `bin:0x48c870`, unclamp `bin:0x48c7e0`, axis rule `bin:0x48c790`, pack `bin:0x48ced0`;
    `research/sim-core.md` (f)). The port does none of this.
  - **The match seed is chosen by whoever builds the setup.** In the shell it comes from the page URL
    (`apps/game/src/shell/Game.tsx:70-72`), and the sim takes it as agreed (`packages/sim/src/setup.rs:75-76`).
  - **A sim session has exactly two clients** (`NetSession::new`, `session.rs:237-252`). There is no observer mode.
- **Spike (this task, [below](#spike-t-127-re-simulating-a-recorded-mvp-match-headless)).** A recorded two-peer match
  of 18 750 ticks (10 min), with terrain and statics, re-simulates from its seed and input log and reproduces every
  tick's hash. It ran 2 543× faster than real time natively and 1 501× as WebAssembly under Bun. Forging one input is
  caught at its own tick. An out-of-range forward axis of 5.0 moves a bot 3.29× as far as 1.0, and both peers accept it
  without a desync.

## Decision

### 1. Threat model

Trust today:

- Each peer runs its own copy of the sim. The only authoritative data are the inputs both peers confirm.
- The relay forwards sealed bytes (ADR 0013).
- In a player-hosted match, the host forwards everyone's frames (ADR 0006 Decision 2 trust note).

In deterministic lockstep and rollback, a client that changes its own sim changes only its own screen. The other peer's
sim and the validator compute the outcome from the inputs. So the outcome is protected by protecting the inputs, the
code and content identity, and who reports the result.

| Threat                                                                                                   | Verdict                                                                                                                                                                                          | Caught by (decision)                                                                                                                            |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Own-view mods: renderer, HUD, camera, colours, sounds                                                    | **Accepted** (G4)                                                                                                                                                                                | Not caught, by design                                                                                                                           |
| Reading the whole match state (no fog of war in lockstep, [1500-archers])                                | **Accepted.** Every peer holds the full state. Botzin's turns, wind and positions are shown to both players (`HYPOTHESIS` that nothing else is hidden; T-121 and the HUD tasks would surface it) | Not caught                                                                                                                                      |
| Host advantage in a player-hosted match: sees and controls timing, can delay or drop others' frames      | **Accepted** without a hosted server (G4). The host still cannot forge another player's inputs                                                                                                   | Departure rule (ADR 0006); signatures (D3)                                                                                                      |
| Inspecting and changing the browser client (devtools, extensions, a patched `.wasm`)                     | **Assumed always possible** (G4; [gambetta-cs]; [sri] §3.3.4 note; [wasm-sec] protects the host from the module, not the module from the host)                                                   | Its _effects_ are caught by the rows below                                                                                                      |
| Forged input values outside the original's `Move` range (speed hack through `axes`)                      | **Must catch.** Today both peers accept it and stay in sync, so no hash catches it (spike)                                                                                                       | In-sim input legality (D3.4)                                                                                                                    |
| Impossible inputs: firing off turn, equipping a slot the bot lacks, inputs for a tick outside the window | **Must catch.** Off-turn fire is already ignored (`packages/sim/src/image.rs:288-297`; spike: the replay stays valid). Tick and client checks are in `session.rs:560-570`                        | In-sim legality (D3.4); session checks                                                                                                          |
| Forging another player's inputs (relay, host, server, or a room member deriving a sender key)            | **Must catch**                                                                                                                                                                                   | Per-player signatures (D3.3)                                                                                                                    |
| A changed sim or content that changes the outcome (more damage, no fall damage)                          | **Must catch**                                                                                                                                                                                   | Start record hashes (D3.1); checkpoint hashes (D3.2); re-simulation (D4)                                                                        |
| A desync used to cheat: stop agreeing, then claim the win or force a resync to one's own state           | **Must catch**                                                                                                                                                                                   | Ranked desync = dispute, never resync (D3.2); the validator names the diverging peer (D4)                                                       |
| Seed grinding: choosing a seed for turn order, spawns or wind                                            | **Must catch** in ranked                                                                                                                                                                         | Commit-reveal seed (D3.1)                                                                                                                       |
| A doctored replay: edited inputs, recomputed hashes, a fabricated opponent                               | **Must catch**                                                                                                                                                                                   | Signatures from both players over inputs and checkpoints; re-simulation (D4)                                                                    |
| A result reported for a match never played                                                               | **Must catch**                                                                                                                                                                                   | A ranked result comes only from re-simulating a replay both players' keys signed (D4, P1). Linking keys to accounts is the account system's job |
| Legal but machine-made inputs (a trajectory solver, an aim bot)                                          | **Out of scope** (D6). Inputs are legal and signed, and re-simulation cannot tell                                                                                                                | Not caught                                                                                                                                      |
| Withholding inputs (lag switch), rage quit                                                               | **Bounded by existing rules**: the stall and the 2 s departure with an agreed neutral input (ADR 0006). A dedicated server stamps arrival times (D5)                                             | ADR 0006; D5                                                                                                                                    |

### 2. Research: existing practice, and what fits

| Practice                                                   | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Fits?                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deterministic lockstep: send inputs, not state             | Fiedler, "Deterministic Lockstep" [gaffer-lockstep] (same initial state + same inputs = same result). Bettner, "1500 Archers on a 28.8" [1500-archers]: "check-summed the world", out-of-sync games were "tagged as 'out of sync' and the game stopped", and "Cheating to reveal information locally was still possible"                                                                                                                                    | **Yes.** It is ADR 0006's model. The checksum-and-stop part fits. The information-leak caveat is accepted (D1)                                                                                                                             |
| Rollback desync detection by periodic checksum exchange    | GGRS `DesyncDetection::On { interval }`, "comparing checksums between peers", raising `DesyncDetected { frame, local_checksum, remote_checksum }` [ggrs-lib], [ggrs-p2p]. GGPO's `SyncTestBackend` reruns frames and raises a sync error on a mismatch [ggpo-sync]. GGPO's own P2P backend has no checksum exchange ([ggpo-p2p], checked by search). Infil: GGPO "can tell your game when two machines are out of sync" [infil-5]                           | **Yes, already built:** checkpoints every 30 ticks (`session.rs`), and the sync test is `rollback.rs` `sync_test`. Kept as the live check (D3.2)                                                                                           |
| Per-tick whole-state CRC to find and report desyncs        | Factorio FFF #47 "CRC fun" [fff-47]: a debug mode CRCs the map every tick and throws a desynchronisation exception when a replay's CRC differs. FFF #55 [fff-55]: a heuristic CRC every tick, with a full-state mode                                                                                                                                                                                                                                        | **Partly.** A per-tick hash costs about one FNV pass. The spike's 12.6 µs/tick includes it. Live checks stay at every 30 ticks, the replay keeps checkpoint hashes, and the validator compares every tick it simulates against its own run |
| Validating records by re-simulating the replay server-side | TrackMania: in-game replay validation "since 2003"; in TM2 Nadeo validates Top-10 records overnight and removes invalid ones (community source, BigBang1112 Revalidate [revalidate]; **no official Nadeo source found**, so the TM2 details are `HYPOTHESIS`)                                                                                                                                                                                               | **Yes, it is the G4 requirement.** Our replay is an input log, so validation is a plain re-run of the same sim (D4)                                                                                                                        |
| Signed messages for attribution; MAC versus signature      | NIST SP 800-57 Pt 1 Rev 5 §3.7 [nist-57]: a MAC authenticates the source only if keys are unique per pair, while a digital signature can support non-repudiation. Ed25519 is RFC 8032 [rfc8032], deterministic per §8.2                                                                                                                                                                                                                                     | **Yes.** The AES-GCM seal is a shared-key MAC across the room, so it cannot prove which player sent an input. Per-player Ed25519 signatures can (D3.3)                                                                                     |
| Commit-reveal for shared randomness                        | Blum, "Coin Flipping by Telephone" [blum-coin]. Shamir, Rivest, Adleman, "Mental Poker" [mental-poker]                                                                                                                                                                                                                                                                                                                                                      | **Yes**, once per match for the seed (D3.1). Mental-poker-style hidden information is not needed (D1)                                                                                                                                      |
| Code integrity in the browser                              | SRI [sri] guards against "an attacker who can replace the file on the Content Delivery Network", and its note lets user agents allow users to modify resources. The WebAssembly security model [wasm-sec] sandboxes the module from the host, not the reverse                                                                                                                                                                                               | **SRI: yes**, as delivery integrity: it stops a compromised CDN from serving a cheating build to everyone. **It is not anti-cheat** (D6)                                                                                                   |
| WebAssembly float determinism                              | WebAssembly design, "Nondeterminism" [wasm-nondet]: only NaN bit patterns, relaxed SIMD, threads, resource exhaustion and host calls are nondeterministic                                                                                                                                                                                                                                                                                                   | **Yes.** The validator can run the exact client `.wasm`. The spike also shows native x86-64 and wasm32 agreeing over 18 750 ticks of one build. ADR 0006 gate C covers browsers                                                            |
| Server-authoritative play, "never trust the client"        | Gambetta, "Client-Server Game Architecture" [gambetta-cs] ("assume the worst"). Fiedler, "What Every Programmer Needs to Know About Game Networking" [gaffer-net]                                                                                                                                                                                                                                                                                           | **No** as the model: the owner ruled it out (T-127 Notes, INV-NET-002). **Yes** as a principle: the sim never trusts input values (D3.4), and a dedicated server can be the live arbiter without being authoritative (D5)                  |
| Serverless validation runtime                              | Cloudflare Workers limits [cf-limits]: Free 10 ms CPU per request; Paid 30 s by default, up to 5 min; 128 MB per isolate including WebAssembly memory. Durable Objects [cf-do]: each request or WebSocket message resets the CPU budget, storage in SQLite. AWS Lambda [aws-lambda]: 15 min, up to 10 240 MB. Precedent: odinlite runs a deterministic sim in a Durable Object (`../odinlite-game/docs/specs/game/simulation/durable-objects-instances.md`) | **Yes.** A 10-minute match re-simulates in 0.40 s of WebAssembly (spike), inside the Workers Paid default with about 75× headroom. The Free plan's 10 ms covers about 470 ticks, so it does not fit. The host is a G5 choice (D4)          |

### 3. Live match validity over P2P, the relay, a host or a server

1. **Match start record and seed.** Before tick 0, the peers exchange and both sign a start record:
   - the match id;
   - SHA-256 of the sim `.wasm` and of each document the sim reads (content, terrain, statics blob);
   - the setup without its seed;
   - each player's client id and Ed25519 public key;
   - a commitment `SHA-256(r_i)` to a 32-byte random value from each player.

   Once both commitments are signed, each player reveals `r_i`, and the seed is the first 8 bytes of
   `SHA-256(r_0 ‖ r_1)` ([blum-coin]). Different hashes, a reveal that does not match its commitment, or a missing
   signature refuse the match before tick 0. Casual matches may keep the URL seed. Ranked matches must use this one.

2. **Checkpoint hashes; what a mismatch means.** Keep ADR 0006's exchange: the FNV-64 hash of every 30th confirmed tick,
   already in `NetMessage.hashes`. Every confirmed hash also enters the signed chunk (3.3). On a mismatch:
   - **Casual:** stop with the diagnostic, as ADR 0006 says. A resync may come later.
   - **Ranked:** stop, mark the match **disputed**, and have each client keep its signed input chunks and checkpoint
     hashes as a dispute bundle for the validator (D4). The validator names the peer whose hash differs from the
     reference. A ranked match **never resyncs** to a peer's state, because that would let a modified client impose its
     state.

   FNV-64 is not collision-resistant, and it need not be. The outcome comes from re-simulating signed inputs, never from
   a client's hash. A cheater can always report honest hashes while showing itself a modified view, which is the
   accepted own-view case. The hash finds divergence early and locates a dispute.

3. **Per-player input signatures, one per chunk.** Each player holds a per-match Ed25519 key pair, generated
   non-extractable, whose public key is in the start record. Accounts can certify it later. When tick `t` (a multiple of 30) is confirmed, the player signs
   `{matchId, chunk = t/30, prevDigest, ownInputsDigest(t-29..t), stateHash(t)}`:
   - `ownInputsDigest` is SHA-256 over that player's own confirmed `ClientInput` encodings for the 30 ticks;
   - `prevDigest` chains every chunk to the previous one.

   The signature rides in the next messages until it is acknowledged, like the hashes do. The receiver checks it against
   the inputs it confirmed for that player.

   A mismatch proves that a forwarder (relay, host, server) changed a frame, or that the sender sent inputs it did not
   sign. Either way the ranked match stops as disputed. On direct P2P, frames have no forwarder: WebRTC DTLS is
   per-pair, ADR 0008. Forgery is caught within one chunk (0.96 s) plus the round trip. Rollback means a forged input
   could only ever change that window, and the dispute voids it.

   Why per chunk rather than per message:
   - Messages arrive about every frame. The spike sent 65 612 messages in 600 s for two peers, about 55 per second per
     peer. Per message, signing would cost 55 × 137 µs ≈ 7.5 ms of CPU per second (WebCrypto, spike).
   - Per chunk it costs one sign and one verify per 0.96 s per player: about 4.6 µs per tick at WebCrypto's measured
     137 µs per sign-and-verify pair.
   - A replay stores 64 bytes per player per chunk instead of every message.

4. **Input legality inside the sim.** Before a confirmed or predicted input touches the state, the sim reduces it to the
   original `Move`'s lattice:
   - **Axes:** below -1 → 0, above 1 → 32, otherwise `ftol((v + 1) × 16)`, decoded `(p - 16)/16` (`bin:0x48c790`,
     `bin:0x48c870`).
   - **Yaw and pitch:** `ftol(a × 10430.378350470453) & 0xffff` read as `s16 × 9.587379924285257e-05`
     (`research/sim-core.md` (f)).
   - **`equip_slot`:** checked against the bot's tray; a slot it lacks is ignored.

   Off-turn `fire` stays ignored, as today (`image.rs:288-297`). Every peer applies the same pure function, so a forged
   value is neutralised identically everywhere and never desyncs. That also makes the rule a port of the original's own
   code (AGENTS.md: implementation only from the original). Reduction is not detection: a clamped value is also reported
   as a `TickEvent` on its confirmed tick. An honest shell sends only on-lattice values, so one such event in a signed
   chunk is evidence of a modified client. Rate and ownership stay as built: one input per client per tick, first frame
   wins, only the remote client's id is accepted from the remote (`session.rs:560-570`).

5. **Allocation-free and within the rollback budget.** Nothing here runs during re-simulation:
   - Legality is a few float operations per input, with no allocation.
   - The chunk digest is an incremental SHA-256 over fixed-size encodings of confirmed inputs: a fixed-size context
     updated once per confirmed tick, never during rollback.
   - Signing and verifying run outside the tick on the shell's side of the bridge, through asynchronous WebCrypto Ed25519 [webcrypto-2], over
     bytes the WebAssembly side produced.

   This matches how ADR 0013 already places AES-GCM sealing in the TypeScript transport, and INV-STRUCTURE-005 lists the
   network transport as shell I/O. Ed25519 inside the WebAssembly module (ed25519-dalek [dalek], 291 µs per pair in the spike)
   is the measured alternative if a reviewer reads INV-STRUCTURE-005 as requiring crypto in WebAssembly. Either fits one
   sign-and-verify per 0.96 s. The gate B budget (≤ 16 ms per full-depth rollback) is unchanged, because no new work is
   added per re-simulated tick. The library choice is follow-up E, which compares at least these two candidates.

### 4. Ranked replays and the validation service

- **Replay format** (MessagePack with odinlite's codec, INV-NET-004, because uploading it is a network message):
  - `header`: format, version, the signed start record (3.1) with both commitments and reveals, `tickMs`, and the end
    tick and reason (verdict, departure, dispute);
  - `inputs`: per client, the confirmed inputs as `(tick, ClientInput)` runs, written only when the input changes. Most
    ticks are neutral or held;
  - `chunks`: per chunk, the tick, the state hash, each player's inputs digest, and each player's signature.

  The spike stored a full `TickInputs` map per tick: 2 382 404 B for 10 min (127 B/tick), 211 637 B under zstd -19.
  Encoding changes only is the recorder's job (follow-up B), and its size is `HYPOTHESIS` until measured.

- **Upload:** either player, or both, POST the replay over HTTPS to the validation function. It deduplicates by match
  id. A dispute bundle is the same format with the chunks up to the dispute.
- **Validation, in order, cheapest first:**
  1. Check the size and tick caps.
  2. Verify every signature and the chunk chain against the start record's keys.
  3. Recompute the seed from the reveals.
  4. Load the sim build and the documents by their SHA-256 from a content-addressed store, and refuse unknown ones.
  5. Re-simulate from tick 0 with the recorded inputs, checking each player's inputs digest and every checkpoint hash.
  6. Compute the result from the validator's own final state (`score.rs` verdict and scores). A client's claimed result
     is never used.

  Verdicts:
  - `valid` with the result;
  - `invalid` with the first failing tick and the reason (bad signature, digest, hash, or clamp event);
  - for a dispute, `disputed` with the player whose signed hash diverged from the reference.

- **Same sim, headless.** The validator runs the same `.wasm` artifact the clients ran, named by its hash, in a
  WebAssembly runtime: a Workers isolate, or `wasmtime` in Lambda or on any host. It needs no renderer, browser or
  network. The spike re-simulated through the game's own FFI `Session::create_with_shapes` and `step`
  (`packages/sim/src/ffi.rs:442,624`). The `.wasm` exports nothing for reading the state hash, so follow-up C adds an
  export.
- **Limits:**
  - **Time:** 0.40 s for 10 min of play in WebAssembly under Bun 1.4.3 (1 501× real time; 2 543× natively). The service
    caps the tick count; follow-up B sets the cap from the content's match limits.
  - **Size:** cap, for example, 1 MiB compressed. Follow-up B sets it from measurements.
  - **Abuse:** signature checks run before any simulation. Rate limits apply per key or account. Results are cached by
    match id and digest. Re-simulation is CPU-bound and stateless, so a Durable Object can also run it in chunks if a
    future mode outgrows one request's CPU limit ([cf-do]).
  - **Builds:** the validator keeps every released sim build and document set for as long as their ranked replays can
    be challenged.
- **Hosting is serverless or managed** (INV-PLATFORM-004). Which platform is a G5 decision.
- **Owner question (INV-ORIGINALS-002, Q14):** the validator needs `world_1.ter` and the statics' DTS files, which are
  original files. Keeping them on a managed service we control is not shipping them to players, but the owner must
  confirm before anything is deployed. Agents never deploy.

### 5. Every topology, same sim, same transport, same replay

| Topology                       | Who forwards frames          | What it can do to integrity                                                                                                                     | What it adds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2P (ADR 0008, WebRTC)         | Nobody (DTLS per pair)       | Nothing beyond the peers                                                                                                                        | -                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Relay (ADR 0013)               | The relay; sealed, no secret | Delay, drop, learn metadata. It cannot read. With signatures, it cannot forge                                                                   | -                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Player-hosted                  | The host player (star)       | Delay or drop others' frames: accepted host advantage (G4). It knows the room secret, so without signatures it could forge. With them it cannot | -                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Dedicated server (ours)        | The server                   | As player-hosted, but trusted to be neutral                                                                                                     | **A live arbiter, not an authority.** It runs the same sim crate as a non-playing observer that simulates confirmed ticks only (lockstep, no rollback, about 12.6 µs/tick native, spike). It checks signatures and legality and compares every checkpoint with its own reference hash, so it settles a dispute live. It stamps arrival times for the lag-switch and departure rules, which peers can only estimate. It co-signs each chunk, so its own match can count as validated at once (P1 allows the server as the re-simulator). Clients keep rollback (INV-NET-002) |
| Dedicated server (self-hosted) | The server                   | As player-hosted                                                                                                                                | The same observer checks, for its players. Its signature does not count for ranked play: the validator still re-simulates                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

The game code does not change between rows. Each row is a `Transport` (`packages/transport/src/transport.ts`) carrying
the same `NetMessage` envelope. Signatures and checkpoints are part of that envelope, the replay format is one
format, and the observer is a session mode beside `NetSession` (follow-up H), not a different simulation.

### 6. What stays out

- **Client obfuscation, anti-debugging, encrypted or packed `.wasm`, integrity self-checks, devtools and extension
  detection.** They slow attackers but do not stop them, because the client runs where the attacker controls it ([sri]
  note, [wasm-sec], [gambetta-cs]). They also cost debugging, levers and performance. Integrity rests on determinism,
  signatures and re-simulation.
- **Client attestation and kernel anti-cheat:** browsers offer neither to a web page.
- **Hiding state from clients** (server-side fog of war): this is incompatible with every peer simulating everything,
  and the owner kept P2P rollback.
- **Detecting legal but machine-made inputs** (a trajectory solver): re-simulation cannot see it. A later statistical
  review of ranked replays is possible, but not in scope.
- **A cryptographic state hash:** not needed, as explained in D3.2.
- **Signing every message, or every tick:** 55 signatures per second per peer, for no protection beyond one per chunk.
- **Server authority:** ruled out by the owner. A dedicated server arbitrates; it does not simulate for the clients.
- **SRI is adopted for delivery** (CDN integrity, G5), and not counted as anti-cheat.

### 7. Follow-up tasks (proposals; the orchestrator creates the files)

| Id  | Task                                                                                                                                                                                                                                          | Oracle                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A   | **Input legality in the sim:** port `Move` clamp, quantise and unclamp (`bin:0x48c870`, `bin:0x48c7e0`, `bin:0x48c790`), check `equip_slot` against the tray, and emit a clamp event                                                          | `cargo test -p botzin-sim`. Forward axis 5.0 moves a bot exactly as far as 1.0 (the spike baseline was 16.11 u against 4.90 u in 30 ticks). Every decoded value lies on the `Move` lattice. A clamp event appears only for off-lattice input. `GOLDEN_HASH_10000` is unchanged (its inputs are zeros) or re-pinned with a reason. The sync test passes. `rust-gate negative packages/sim` passes |
| B   | **Replay recorder:** the session records the start record, inputs as change runs, and chunk hashes and digests, and exports MessagePack                                                                                                       | The MVP e2e (`test:e2e:mvp`) exports a replay from each page, and the input and hash sections are byte-equal between the two pages. The size per minute is reported, and a cap is proposed from it. Re-simulator C validates both                                                                                                                                                                |
| C   | **Headless re-simulator:** a Rust crate and CLI plus a `.wasm` validator entry, running the shipped sim `.wasm` by hash. Adds a `botzin_sim_state_hash` export                                                                                | It accepts the replays from B and rejects a tamper set built from them with the exact verdict and tick: one input changed, one hash flipped, one document byte changed, one signature broken. It runs at ≥ 100× real time as WebAssembly under Bun, and on Windows, Linux and macOS                                                                                                              |
| D   | **Live desync verdict:** a ranked desync stops the match as disputed and writes the dispute bundle                                                                                                                                            | An in-process two-peer test with a test-only fault on one peer (one state field changed at tick T) reports the desync at the first checkpoint ≥ T on both peers. C names the faulty peer from the bundle. MVP step 6 still passes                                                                                                                                                                |
| E   | **Input signatures:** per-match Ed25519 keys, the start record, chained chunk signatures. Library chosen by comparing at least WebCrypto Ed25519 against ed25519-dalek in WebAssembly (spike: 137 µs against 291 µs per sign-and-verify pair) | A relay test double rewrites one of peer A's frames, and peer B reports a forged chunk within one chunk plus the round trip. A bad signature in the start record refuses the match. T-125's allocation test still counts zero allocations per tick. The cost per chunk is reported                                                                                                               |
| F   | **Commit-reveal seed** for ranked matches                                                                                                                                                                                                     | Both peers derive the same seed. A changed reveal refuses the match. C recomputes the seed from a replay's transcript                                                                                                                                                                                                                                                                            |
| G   | **Validation service skeleton** (serverless function over C; platform per G5)                                                                                                                                                                 | A local runtime (for example `wrangler dev` or a Lambda emulator) validates B's replays inside the CPU and memory limits, and rejects an over-cap upload before simulating it                                                                                                                                                                                                                    |
| H   | **Observer session** for dedicated servers (later)                                                                                                                                                                                            | An in-process test with two peers plus an observer over the in-memory transport. The observer's per-tick hashes equal the peers'. It flags a forged frame and a clamp event live                                                                                                                                                                                                                 |

Order: A has no dependencies and closes the only gap the spike showed is open today. B and C come next, then D, E and F.
G waits for G5, and H waits until dedicated servers are scheduled.

### 8. Invariant proposals for the owner

These are proposals only. The worker adds none of them (`invariants/index.md`).

- **P1. Ranked results come only from re-simulation.** A ranked result counts only after the validation service, or one
  of our own dedicated servers acting as the live re-simulator, has re-simulated the match's signed inputs with the
  same sim build and content. The result is the re-simulation's, never a client's claim.
- **P2. Only a player can author that player's inputs.** Every input a ranked match uses is signed by the player who
  sent it. No relay, host or server can submit or change another player's inputs.
- **P3. The simulation never trusts input values.** Every input is reduced to the original game's legal input range
  inside the simulation before it is used.
- **P4. No single party chooses a ranked match's randomness.** The seed comes from a commit-reveal between the players.
- **P5. Every released sim build and content set stays verifiable.** Each is identified by its hash and kept available
  to the validator for as long as its ranked replays can be challenged.
- **P6. No client-side anti-tamper.** The project does not ship obfuscation or anti-debugging. Match integrity rests on
  determinism, signatures and re-simulation.

## Why

- **The decision rejects a hosted authoritative server.** It would protect hidden state and stop forged inputs at the
  source. But the owner ruled it out, INV-PLATFORM-004 forbids requiring it, and Botzin's turn-based state has little to
  hide.
- **It rejects resyncing on desync**, because in ranked play that hands the match to whichever state is imposed. It
  stays possible for casual matches (ADR 0006's "later task").
- **It rejects HMAC with the room secret for attribution.** That is the seal ADR 0013 already provides, and any room
  member can derive each sender's key (`crypto.ts:70-76`), so it cannot attribute an input ([nist-57]).
- **It rejects signing every message**, which costs about 50× more CPU (7.5 ms against 0.14 ms per second per peer) for no added protection (D6).
- **It rejects validating only checkpoint hashes without re-simulation.** A client can report honest hashes from a
  second, honest sim, and the hashes say nothing about forged but consistent inputs: the spike's 5.0 axis kept both
  peers in sync.
- **It rejects detecting illegal input instead of clamping it.** Rejecting a frame would make the two peers' input
  streams diverge on which frames they accepted, and the original clamps.
- **It rejects client hardening** (D6).
- **For the validator runtime it compares the exact `.wasm` against a native build.** Native re-simulation is faster
  (2 543× against 1 501×), and the spike showed it agrees with WebAssembly. The exact artifact removes any
  compiler-target risk, and the service is far inside its budget either way.

## Consequences

- **Easier:** a ranked result needs neither a live server nor trust in either client. The dedicated server, the relay
  and P2P share one sim, one envelope and one replay format. A desync becomes evidence rather than only a bug report.
- **Harder:**
  - The sim must apply the `Move` lattice. `ClientInput` keeps `f32` fields, but only lattice values reach the rules.
  - The session gains a start handshake, keys and chunk signatures.
  - Released sim builds and documents must be kept addressable by hash.
  - A two-client `NetSession` needs an observer mode before dedicated servers exist.
- **Keep true:**
  - nothing in `tick_with` reads a value that is not in `MatchState`, the content or the confirmed inputs;
  - every irreversible result is computed from confirmed ticks (ADR 0006);
  - every new per-tick integrity step stays off the re-simulation path and allocation-free (T-125).
- **Relation to other ADRs:**
  - **ADR 0006:** extends Decision 1's desync check (ranked: dispute, never resync) and its host-trust note
    (signatures). It does not change rollback.
  - **ADR 0013:** adds attribution, which the seal cannot give.
  - **ADR 0010:** budget unchanged.
  - **ADR 0011:** the state and hash definitions are unchanged.

## Spike (T-127): re-simulating a recorded MVP match headless

- **Code:** `work/t-127/replay-spike` (scratch, git-ignored). Its own Cargo workspace over a frozen copy of the sim
  crates at `HEAD` `ea62f75` (`git archive` into `work/t-127/head`), so the concurrent `packages/sim` work cannot affect
  it. Run it from the repository root:
  - `cargo build --release --manifest-path work/t-127/Cargo.toml -p replay-spike`
  - `work/t-127/target/release/replay-spike 18750`
  - `cargo build --release --lib -p replay-spike --target wasm32-unknown-unknown` (in `work/t-127`)
  - `bun work/t-127/bench-wasm.ts`

  Outputs: `work/t-127/out-run.txt`, `work/t-127/out-wasm.txt`, `work/t-127/out/match.replay`.

- **Recording:**
  - Two `ffi::Session::create_net_with_shapes` peers, the code path the browser runs, play in one process. Each has the
    MVP documents the dev server serves: `content.mvp.json`, the original `world_1.ter`, and the map's six static DTS
    files as the shell's shape blob. The setup is `hotSeatSetup('world_1', [2, 3])`.
  - The simulated link has 60 ms one way (MVP `LAG_MS`), 0-20 ms jitter and 2 % loss: 1 250 of 65 612 messages were
    dropped. Peers run 60 Hz frames and the fixed 32 ms tick.
  - Scripted players follow `createFireScript`: one idle turn, then 10-tick trigger holds; every third turn aims and
    walks first.
  - Over 18 750 ticks (600 s) the run had 36 turns, 10 shots and a death (a self-kill, score -2). Rollbacks were 42 and
    35, maximum depth 2, input delay up to 3, 0 frames rejected, 0 desyncs.
  - **Every tick's confirmed hash was equal on both peers (18 750 of 18 750)**, which is MVP step 6 headless.
  - The recorder kept each peer's own frames, with no conflicting duplicates.
- **Re-simulation:** the replay file was decoded, its document hashes checked, and the match run through
  `Session::create_with_shapes` and `step`. It reproduced **all 18 750 per-tick hashes**.
  - Native (x86-64, release `opt-level = "s"`, LTO, AMD Ryzen 7 7800X3D): median 0.236 s for 600 s of play, **2 543× real
    time**, 12.6 µs per tick including the hash.
  - WebAssembly (`wasm32-unknown-unknown`, same profile) under Bun 1.4.3: median 0.400 s, **1 501× real time**,
    21.3 µs per tick. It validated the replay recorded natively, so native and WebAssembly agree.
- **Tampering:**
  - Yaw +0.05 on the active client at tick 2220 gives `Mismatch` at tick 2220.
  - Fire held by the waiting client at the same tick stays `Valid`: the sim ignores it.
  - One byte changed in the content gives `WrongDocuments(content)`.
  - One recorded hash flipped gives `Mismatch` at that tick.
- **Legality gap:** forward axis 5.0 for 30 ticks moved the bot 16.11 u, against 4.90 u for 1.0 (3.29×). The input
  codec and the sim accept it.
- **Ed25519, sign plus verify of 160 B:**
  - ed25519-dalek 2, native: 66-71 µs;
  - ed25519-dalek in WebAssembly under Bun: 291 µs;
  - WebCrypto under Bun 1.4.3: 137 µs.

  Safari's WebCrypto Ed25519 signatures are randomised rather than RFC 8032 deterministic ([mdn-bcd]). That is harmless
  here, because signatures are verified, never compared.

- **Limits:**
  - Two peers ran in one process with simulated time, so wall-clock and browser effects are not measured. ADR 0006 gate
    C and MVP step 6 cover browsers.
  - The sim is `HEAD` `ea62f75`, not the uncommitted `packages/sim` changes in progress.

## Sources

[1500-archers]: https://www.gamedeveloper.com/programming/1500-archers-on-a-28-8-network-programming-in-age-of-empires-and-beyond
[gaffer-lockstep]: https://gafferongames.com/post/deterministic_lockstep/
[gaffer-net]: https://gafferongames.com/post/what_every_programmer_needs_to_know_about_game_networking/
[gambetta-cs]: https://www.gabrielgambetta.com/client-server-game-architecture.html
[ggrs-lib]: https://github.com/gschup/ggrs/blob/main/src/lib.rs
[ggrs-p2p]: https://github.com/gschup/ggrs/blob/main/src/sessions/p2p_session.rs
[ggpo-sync]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/backends/synctest.cpp
[ggpo-p2p]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/backends/p2p.cpp
[infil-5]: https://words.infil.net/w02-netcode-p5.html
[fff-47]: https://factorio.com/blog/post/fff-47
[fff-55]: https://factorio.com/blog/post/fff-55
[revalidate]: https://github.com/BigBang1112/revalidate
[nist-57]: https://doi.org/10.6028/NIST.SP.800-57pt1r5
[rfc8032]: https://www.rfc-editor.org/rfc/rfc8032
[blum-coin]: https://doi.org/10.1145/1008908.1008911
[mental-poker]: https://hdl.handle.net/1721.1/148953
[sri]: https://www.w3.org/TR/SRI/
[wasm-sec]: https://github.com/WebAssembly/design/blob/main/Security.md
[wasm-nondet]: https://github.com/WebAssembly/design/blob/main/Nondeterminism.md
[cf-limits]: https://developers.cloudflare.com/workers/platform/limits/
[cf-do]: https://developers.cloudflare.com/durable-objects/platform/limits/
[aws-lambda]: https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
[mdn-bcd]: https://github.com/mdn/browser-compat-data/blob/main/api/SubtleCrypto.json
[webcrypto-2]: https://www.w3.org/TR/webcrypto-2/
[dalek]: https://github.com/dalek-cryptography/curve25519-dalek/blob/main/ed25519-dalek/README.md

- `1500-archers`: Bettner, "1500 Archers on a 28.8: Network Programming in Age of Empires and Beyond" (2001).
- `gaffer-lockstep`, `gaffer-net`: Glenn Fiedler, Gaffer on Games.
- `gambetta-cs`: Gabriel Gambetta, "Fast-Paced Multiplayer (Part I)".
- `ggrs-lib`, `ggrs-p2p`: GGRS, `src/lib.rs` (lines 158-169, 295-305) and `src/sessions/p2p_session.rs`
  (`compare_local_checksums_against_peers`, `send_checksum_report`).
- `ggpo-sync`, `ggpo-p2p`: GGPO, `backends/synctest.cpp` (lines 115-150) and `backends/p2p.cpp` (no checksum exchange).
- `infil-5`: Infil, "Netcode, part 5".
- `fff-47`, `fff-55`: Factorio Friday Facts #47 and #55. FFF #55 was seen through search results only.
- `revalidate`: BigBang1112, Revalidate README. A community source.
- `nist-57`: NIST SP 800-57 Part 1 Rev. 5, §3.7.
- `rfc8032`: Ed25519, §8.2 (determinism).
- `blum-coin`: Blum, ACM SIGACT News 15(1), 1983.
- `mental-poker`: Shamir, Rivest, Adleman, MIT/LCS/TM-125, 1979.
- `sri`: W3C Subresource Integrity, §1 and the note in §3.3.4.
- `wasm-sec`, `wasm-nondet`: WebAssembly design repository.
- `cf-limits`, `cf-do`, `aws-lambda`: platform limits pages, read 2026-11-07.
- `mdn-bcd`: browser support for `SubtleCrypto` Ed25519 sign and verify: Chrome 137, Firefox 129, Safari 17, with
  Safari's randomised-signature note.
- `webcrypto-2`: W3C Web Cryptography Level 2, §25 Ed25519.
- `dalek`: the ed25519-dalek README (`no_std`, batch verification).

## Owner answers (2026-11-07)

- **Invariants:** P1-P5 adopted as INV-NET-006 to INV-NET-010 (`invariants/networking.md`). P6 (no client-side
  anti-tamper) stays a decision of this ADR, not an invariant.
- **Originals on the validator:** no. The validation service holds only data derived for the simulation (terrain
  heights, collision hulls), never original or converted files (INV-ORIGINALS-002, INV-NET-010). Follow-ups C and G
  derive that data with a tool under `tooling/`.

## Orchestrator amendment (2026-11-07, T-133)

Decision 3.4 said an equip input naming an absent tray slot is ignored. The original unequips in that case
(`script:base/server/game.cs:1185` → `Player::equipItem`, `script:base/server/player.cs:1436`), so the port does what
the original does: an absent or out-of-range slot unequips. Legality means the sim reduces every input to an effect
the original allows (INV-NET-008), never a behaviour the original does not have.

## Amendment (2026-11-30, T-526): follow-ups E and F in the sim and the validator

- **Status of E and F:** the sim, the replay and the validator sides are built (T-526); the shell wiring that draws
  the secrets and nonces and carries the signatures between seats is T-528, and binding each seat key to the account's
  seat ticket in the room is T-527. The relay test double and the start-record refusal in E's oracle, and F's "both
  peers derive the same seed" over the network, land with T-528.
- **Library (E):** `ed25519-dalek` 3.0 inside the WebAssembly module, not WebCrypto in the shell. Decision 3.5 allowed
  either; the sim signing its own checkpoint keeps one implementation of the message, the digest and the verification
  for the session, the recorder and the validator (which has no WebCrypto), and needs no asynchronous round trip per
  chunk. It builds for `wasm32-unknown-unknown` without `getrandom` because the shell supplies each 32-byte secret.
  Signing runs once per chunk on the confirmed path, never during a rollback, and a signed recorder still allocates
  nothing per tick (T-125's rule). The secret lives in the module's memory, not in a non-extractable `CryptoKey`: the
  key only proves that this seat authored its inputs, and the player who could read it is that seat.
- **Chunk message:** `"botzin-chunk/1" ‖ matchId ‖ tick ‖ client ‖ runningDigest ‖ stateHash` (91 bytes). The running
  digest already covers every input from tick 1, so it replaces Decision 3.3's `prevDigest` and `ownInputsDigest(t-29..t)`
  pair. The match id is `SHA-256` of the whole start record (`net/integrity.rs`, `start_digest`), so every chunk
  signature also attests the header the seat played under; there is no separate start-record signature.
- **Seed (F):** as Decision 3.1, generalised to every human seat in ascending client id: the seed is the first 8 bytes of
  `SHA-256(r_0 ‖ r_1 ‖ …)` read as two little-endian words; CPU seats commit nothing (ADR 0061).
- **Start record:** the replay header's `start.seats` carries each human seat's key, account id (none for a guest),
  committed level (ADR 0062, Decision 2), commitment and reveal.
- **Validation order (Decision 4):** the seed is checked before the signatures because it is cheaper; each failure has
  its own reason (`CommitmentMismatch`, `SeedMismatch`, `MissingSignature`, `BadSignature`, `WrongSigner`, and
  `Unsigned` for a ranked validation of an unsigned replay). Format and flow: `research/replay-format.md`, "Signatures
  and seed (T-526)".

## Amendment (2026-11-30, T-528): follow-up G, the validation service

- **Status of G:** built as a Cloudflare Worker with one `MatchValidator` Durable Object per ranked match
  (`apps/match-validator`; spec `docs/specs/networking/match-validator.md`), started by the classic directory's match
  report (`docs/specs/networking/classic-directory.md`, "Match report and awards"). It runs the released
  `botzin_validator.wasm` with the ranked rules over documents fetched by hash from its static assets (derived data
  only, INV-NET-010), awards from its own final state (INV-NET-006) and commits or rolls back through the account
  worker. Measured under Bun: about 21 µs per tick with documents, checks and signatures (the 3402-tick signed fixture,
  two replays, 142 ms).
- **Upload cap:** a report frame is at most 1 MiB (the codec's frame), its replay at most 960 KiB; the recorder's
  65 536-tick cap keeps a signed replay under about 470 KB (`research/replay-format.md`). An over-cap upload is refused
  by the directory before anything is simulated.
- **Chunked re-simulation (Decision 4, "Limits"):** the validator steps the match (`Validation::begin` and `step`),
  back to back with no pacing, at most `STEP_TICKS` ticks per request or alarm, and re-arms the alarm at once while ticks
  remain. The sim exports no state, so an evicted isolate restarts the replay from tick 0.
- **Seat keys bound to the room (T-528, attempt 4):** a per-match key travels only peer to peer, so the directory
  could not tell the room's match from one a single seat signed alone with two keys of its own (Decision 3's "accounts
  can certify it later"). Each human seat now registers its key, its seed commitment and the match id with the
  directory before tick 0 under its member token (`rankKey`); the directory ranks only a replay of the registered match
  id whose header keys and commitments are the registered ones, the round's match id comes from the registrations
  (never from the first report), and the validator receives the keys with `/start` and refuses any replay whose
  header keys differ. A round a seat did not register for is unranked; play never waits on it.
- **Open:** INV-NET-010 asks the validator to keep every released sim build; this worker holds one
  `botzin_validator.wasm`, so a replay of an older build is invalid (`UnknownSimBuild`) until older validator modules are
  held beside it. Workers Free gives 10 ms of CPU per invocation (Cloudflare limits page), less than one match needs;
  see the spec's "Re-simulation".
