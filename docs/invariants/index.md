# Invariants

> **Status:** Built

An invariant is a rule the project owner decided, which the port must keep whatever the task. Code and
architecture docs describe how things work today and change with them; invariants describe what must stay true,
and only the owner changes them.

## Rules

- **An agent never edits, reinterprets or removes an invariant, and never writes code that breaks one.** When a
  task would change one, contradicts one or is ambiguous against one, stop and tell the user which invariant and
  why, before writing code. Never resolve the conflict by assuming.
- **Read the files your task touches before planning.**
- **The folder grows; it is not rewritten.** A new owner decision becomes a new invariant, added only after the user
  confirms it. A reversed invariant is marked `Retired` with the date and the decision that replaced it; its text
  stays.
- **State the rule, not the implementation.** How the port enforces a rule belongs in `architecture/`.
- **Consider pinning an invariant with a test** whose name carries the id (`INV-PLATFORM-001: …`).
- In review, a change that breaks an invariant is a blocking finding.

## Files

| File                             | Domain                                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [`assets.md`](assets.md)         | Renderer assets: glTF, WebP/AVIF, Ogg preferred; originals allowed                                                                |
| [`data.md`](data.md)             | Data-oriented game data and the swappable SQL adapter                                                                             |
| [`levers.md`](levers.md)         | Dev and debug levers: grouped, tweakable, agent-drivable parameters                                                               |
| [`networking.md`](networking.md) | MessagePack, rollback on any transport, encryption, rooms, ranked integrity                                                       |
| [`originals.md`](originals.md)   | The original game files, permission and distribution                                                                              |
| [`platform.md`](platform.md)     | Renderer, runtime, hosting; Windows/Linux/macOS; agent-browser; frame-rate motion                                                 |
| [`release.md`](release.md)       | Sim, client and assets versions: one sim per match, a client pins its assets, a match its client, published versions never change |
| [`structure.md`](structure.md)   | Modularity, languages (TS shell, Rust/WASM core), where code lives                                                                |
| [`ui.md`](ui.md)                 | Web/shell UI: data-driven, deterministic, pure; interpolated animation                                                            |
