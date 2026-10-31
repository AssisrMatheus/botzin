# T-090: Signaling, TURN and relay endpoints from configuration

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** PASS when (1) every network endpoint the match uses (signaling relays/trackers, STUN/TURN servers and
  credentials, the T-085 game relay) comes from configuration (`apps/game/.env.example` variables, with the T-088
  allowlist rules), and a scan test in `apps/game` fails if any endpoint URL is hard-coded in source; (2) the P2P and
  relay e2e pass with a public configuration (public signaling and public STUN; the game relay is always a local
  `botzin-relay`, since no public one exists and agents never deploy) and with a self-hosted configuration pointing
  at local services (a local signaling relay and a local TURN, started by the test); (3) the networking spec documents both setups; (4) no change
  under `packages/sim` or `apps/game/src/match/`.
- **Attempts:** 1/3
- **Depends on:** T-085, T-088 (done).

## Objective

Owner, 2026-10-30 (Q10): public or self-hosted signaling, TURN and relay are undecided, so the app must work with
either, chosen by configuration.

## Done when

- [ ] All endpoints from configuration; hard-coding scan test
- [ ] e2e pass with public and self-hosted configurations; spec updated

## Notes / evidence

`docs/research/open-questions.md` Q10; ADR 0013; T-018 builds a local STUN/TURN for its NAT harness and may share it.

## Questions

May the next attempt add a pinned, cross-platform TURN server dependency and its lockfile entries outside the
listed write scope, and what public T-085-compatible game relay should the public relay e2e use?

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** explicitly configured Nostr, STUN, TURN credentials and ICE mode in the game; forced Trystero's
  `relayConfig.urls` and `rtcConfig.iceServers` to suppress its built-in Nostr and STUN defaults. Added a source scan,
  configuration tests, environment documentation and a draft setup description.
- **Oracle:** FAIL, incomplete. Focused network tests: 6 pass. Public signaling P2P: PASS, tick 718 and 718 equal
  hashes using `wss://nos.lol` with no STUN or TURN. Earlier runs failed on relay rate-limit warnings and a browser
  evaluation error. Local game-relay e2e: PASS, tick 718, 718 equal hashes, foreign relay refused. Neither local
  signaling plus local TURN nor a public game relay was tested.
- **Learned:** Trystero 0.26's `peer.mjs` defaults to four public STUN servers unless `rtcConfig.iceServers` is set;
  its Nostr strategy supplies a relay list unless `relayConfig.urls` is set. No `turnserver` or container runtime
  is installed here, and the brief excludes dependency manifests and lockfiles. A reproducible cross-platform
  TURN server needs a pinned dependency, rather than an unpinned on-demand download. No public T-085-compatible
  game relay endpoint was supplied. The standalone `packages/transport` browser e2e also needs explicit signaling
  after defaults were removed; its page is outside the configuration-only package scope.
- **Completion line:** lint and format PASS; typecheck FAIL in concurrent T-005 `tooling/trace-capture/src/evrec.rs:8`
  on unresolved rustdoc link `stop_script`; chained test not reached. Separate `pnpm test` FAIL: `packages/sim`
  rollback sync test reports a hash mismatch (118 pass, 1 fail). Separate game test: 111 pass, 1 fail in the
  loaded-world browser timeout while browser tests were running concurrently. Game and transport typechecks PASS.
- **Next:** authorize the dependency metadata and standalone transport e2e page; supply a public compatible game
  relay, implement test-owned local Nostr and TURN services, verify relay-only candidates, and run all four cases.

### Attempt 1 continued: 2026-10-30, re-analyst (Codex)

- **Tried:** after clarification, pinned `node-turn` 0.0.6 and its TypeScript declarations in the game dev
  dependencies. The e2e starts a loopback Nostr event/subscription test relay, authenticated loopback TURN, and
  the existing local game relay when selected. Public mode supplies public Nostr and STUN; self mode defaults
  to relay-only ICE. Updated the standalone transport e2e page and the networking setup instructions.
- **TURN comparison:** [node-turn](https://github.com/Atlantis-Software/node-turn) implements a Node STUN/TURN
  server with long-term credentials and runs in the existing cross-platform runtime; it can be started and stopped
  by the test. [Pion TURN](https://github.com/pion/turn) is a portable Go TURN toolkit, but needs a separate Go
  server program and build chain. Chose node-turn for the scoped test harness; neither is a production choice.
- **Oracle:** PASS: endpoint configuration and source scan (6 focused tests); public P2P tick 710 and public game
  relay tick 717; self-hosted P2P tick 710 with relay-only ICE and self-hosted game relay tick 718. All hashes
  matched, consoles were clean and both relay runs refused an untrusted URL. Self mode started local signaling and
  TURN for both cases; only P2P uses them. No edits to `packages/sim` or `apps/game/src/match/`.
- **Other checks:** standalone transport e2e PASS (1,000 reliable and 1,000 unreliable frames). Completion line:
  lint and format PASS; typecheck stopped at the concurrent T-005 trace-capture `stop_script` rustdoc link. Separate
  `pnpm test` FAIL: game-schema's committed input schema is stale against T-005's updated documentation; the sim
  rollback hash test also reported FAIL during the run. These files are outside this task's scope.

## Clarification (2026-10-30, orchestrator)

Attempt 1 asked for a public game relay endpoint. None exists and agents never deploy, so the Oracle's "public
configuration" means public signaling and public STUN, with the game relay always local; the Oracle line was reworded
to say so (no other change). Manifest and lockfile changes for a pinned, widely adopted, cross-platform TURN server
and the standalone transport e2e page are allowed.

## Closed (2026-10-30, orchestrator)

PASS on re-run after T-092: `e2e/run.ts --mode net --configuration self` PASS (relay-only ICE through the local TURN,
both clients); `--mode relay --configuration self` PASS; `pnpm --filter @botzin/game test` 112 pass (endpoint scan
included). The public configuration relied on the worker's run (public Nostr signaling).
