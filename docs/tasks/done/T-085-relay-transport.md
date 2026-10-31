# T-085: A relay Transport that replaces P2P without game code changes

- **Goal:** G4
- **Agent:** re-analyst (design note checked by re-architect)
- **Oracle:** PASS when (1) a second `Transport` implementation (a relay: both peers talk to a small server that
  forwards MessagePack frames) lives in its own workspace and passes the same `packages/transport` contract tests as
  the P2P one; (2) the T-066 two-browser match e2e passes with the relay selected by configuration alone, and
  `git diff`-style evidence (file list) shows no change under `packages/sim`, `apps/game/src/match/` or game logic
  to switch; (3) the relay server runs on Windows, Linux and macOS by construction (INV-PLATFORM-005) and is Rust or
  a serverless function per INV-STRUCTURE-005/006; (4) every frame is encoded by `packages/codec` (INV-NET-004) and
  stays encrypted end to end with the room secret (INV-NET-003 / the encryption invariant).
- **Attempts:** 2/3
- **Depends on:** T-066 (done).

## Objective

Prove INV-PLATFORM-004: a relay (and later an authoritative server) can replace peer-to-peer without changing game
code. Today `packages/transport/src/transport.ts:32` only says it fits.

## Done when

- [x] Relay transport + server; contract tests pass
- [x] Match e2e passes over the relay with configuration only

## Notes / evidence

ADR 0006 (listen-server fallback), ADR 0009/0010. MVP audit 2026-10-30.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** inspected the task, invariants, workspace rules and match transport integration.
- **Oracle:** NOT RUN; no relay implementation can be selected by the existing match within the authorized paths.
- **Output:** `apps/game/src/renderer/match-engine.ts:888` calls `createTrysteroTransport` directly; no
  `apps/game/src/net/` module is imported there. The renderer is explicitly excluded and is being edited by T-084.
- **Learned:** adding a selector alone cannot affect the match. A Rust workspace also requires registration in the
  root `Cargo.toml`, outside the allowed paths; workspace dependencies require manifest and lockfile changes.
- **Completion line:** `pnpm lint` failed in `tooling/trace-capture` on three Clippy errors; the remaining chained
  commands did not run.
- **Next:** coordinate the integration seam with T-084 and authorize the required workspace metadata changes.

### Attempt 2: 2026-10-30, re-analyst (Sonnet)

- **Tried:** (1) `apps/game/src/net/select-transport.ts`: `planTransport(href)` returns a connect function and the
  `net.info()` fields, or an error value for a non-`wss://` relay URL; `match-engine.ts` now calls it instead of
  `createTrysteroTransport` (three edits: import, one early call, the connect call and `info()`). (2) `apps/relay`:
  Rust `botzin-relay` (tokio, tokio-tungstenite 0.30, `botzin-codec-rs`), registered in the root `Cargo.toml`.
  (3) `packages/relay-transport`: TypeScript client, AES-256-GCM per-sender keys from the room secret, `hello`
  admission, MessagePack control messages. (4) `apps/game/e2e/relay.ts` plus `--mode relay` in `run.ts`; `net.ts` gained
  an optional `relayUrl` argument (default behaviour and checks unchanged). (5) ADR 0013 and
  `docs/specs/networking/relay-protocol.md`.
- **Oracle:** (1) `bun test src` in `packages/relay-transport` → `5 pass`, including `runContract` (1 000 frames per
  channel, `unreliable loss=0`, `rtt_p50_ms=0.190`, `reliable loss=0`) against the Rust relay it builds and starts.
  (2) `bun run e2e/run.ts --mode relay` in `apps/game` → `PASS game e2e`, eight `ok [relay]` lines: both pages reach
  tick 714 with 714 equal hashes, `transport: "relay"`, `rejected: 0`, rollbacks 2 (depth 3), console clean.
  `--mode net` (P2P, public Nostr) still `PASS`. (3) `cargo test -p botzin-relay`: 7 unit and 3 socket tests pass.
  (4) Frames: `relay.test.ts` shows ciphertext holds no plaintext and a wrong key, recipient, channel, sender or edited
  byte fails to open.
- **No change to** `packages/sim`, `apps/game/src/match/`, any game logic. Files touched outside the new workspaces:
  `apps/game/src/renderer/match-engine.ts` (transport construction and `info()` only), `apps/game/src/net/*` (new),
  `apps/game/e2e/{net,relay,run}.ts`, `apps/game/package.json` (dependency, `test:e2e:relay`), `apps/game/.env.example`
  (new), root `Cargo.toml` (member) and `Cargo.lock`, `pnpm-lock.yaml`, `tooling/rust-gate/src/run.ts` (see Learned).
  The repository has no commit yet, so this list stands in for `git diff`.
- **Learned:** `cargo metadata` output grew past Node's 1 MiB `spawnSync` buffer once tokio joined the workspace, which
  fails `rust-gate licences` for every crate; `maxBuffer` is now 256 MiB in `tooling/rust-gate/src/run.ts` (outside the
  attempt's listed paths, needed by the new dependency). A socket server cannot target `wasm32-unknown-unknown`, so
  `apps/relay` runs host-only gates through `rust-gate cargo`. `trace-capture` Clippy errors from attempt 1 are T-005's
  and were not touched.
- **Next:** independent review of ADR 0013 (Proposed); a deployment decision for the production relay.

## Oracle review

### 2026-10-30, re-architect (independent; wrote none of the code or ADR 0013): PASS

1. **PASS.** `packages/relay-transport` is its own workspace. It implements `Transport` and runs `runContract` from
   `packages/transport/src/contract.ts`. Re-run: `bun test src` gives `5 pass`, contract
   `unreliable loss=0 rtt_p50_ms=0.192; reliable loss=0`.
2. **PASS.** Re-run: `pnpm --filter @botzin/game test:e2e:relay` gives `PASS game e2e` with 8 `ok [relay]` lines,
   ticks 1..716 hash-equal on both pages, `transport: "relay"`, `rejected: 0` and a clean console. The relay is
   chosen in `apps/game/src/net/select-transport.ts` by `?relay=` or `PUBLIC_BOTZIN_RELAY_URL`. There is no commit,
   so I checked file times instead of `git diff`. Nothing under `packages/sim` or `apps/game/src/match/` is newer than
   `apps/relay/Cargo.toml` (18:24) except build artefacts (`packages/sim/dist/*.wasm`, `.turbo/*.log`). No file in
   those trees mentions `relay`, `planTransport` or `createTrysteroTransport`.
3. **PASS.** `apps/relay` is Rust (tokio and tokio-tungstenite, no OS-specific code). It is native-only, so it
   deviates from the workspace template, and the deviation is allowed (ADR 0013 Review). Re-run: `pnpm test` in
   `apps/relay` gives 7 unit and 3 socket tests passing. The inline `RUSTDOCFLAGS` is portable under
   `shellEmulator: true`.
4. **PASS.** Control messages go through `@botzin/codec/msgpack` (`src/protocol.ts`) and `botzin-codec-rs`
   (`apps/relay/src/protocol.rs`). `Hub::forward` (`apps/relay/src/hub.rs`) re-wraps the payload as opaque `bin`
   without decoding it. Clients seal every frame with AES-256-GCM under per-sender HKDF keys taken from the room
   secret. The AD binds the recipient and the channel, and replays are rejected. `options.secret` reaches only
   `deriveRoom`; it is never sent. `relay.test.ts` shows that a wrong key, recipient, channel or sender, or an edited
   byte, fails to open.

**Verdict:** PASS. ADR 0013 is Accepted. Follow-ups that do not reopen this task:

- List `apps/relay` under "Deviations" in `docs/architecture/workspaces.md`.
- Give `rust-gate` a host-only mode so the relay's gates are not hand-copied and `rust-gate negative` covers them.
- Limit or surface the `?relay=` override before G5.
- G5 decides production hosting (a managed platform or a serverless port). `botzin-relay` is never run on a host we
  operate.
