# Invariants: game data and persistence

> **Status:** Built

## INV-DATA-001: Rewritten game code is data-oriented; the engine is not rewritten for it

> **Status:** Active · **Decided:** 2026-10-30, owner answer on INV-PLATFORM-002 / ADR 0003; "stateless" confirmed
> by the owner the same day as game content, not live state

Only the parts of the game we have to rewrite follow this rule. Engine code we keep from Torque is not restructured
to fit it, and still runs as WebAssembly (INV-PLATFORM-002).

Data-oriented here means plain data, not necessarily an ECS. Every game thing (a bot, a weapon, an item, a
projectile, a map, a round) exists as a JSON object. Game content is stateless JSON: what a bot is, what a weapon
is and how much damage it does, what a map is. A content definition never holds live game state. What happens during play (health, position, ammo, the round, the
score) is a separate JSON state object that refers to definitions. Behaviour lives in code that reads these
objects; it is not attached to them.

## INV-DATA-002: Persistent storage goes through a swappable SQL adapter

> **Status:** Active · **Decided:** 2026-10-30, owner rule

Anything stored in a database is reached through an adapter over an SQL database. The first adapter is SQLite.
Replacing it with MySQL, or another SQL database, takes a new adapter and a rewritten seed, and nothing else: no
application, game or query-calling code changes. Any server-side database remains serverless or managed
(INV-PLATFORM-004).
