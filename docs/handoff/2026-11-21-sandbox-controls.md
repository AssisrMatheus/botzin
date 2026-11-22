# Sandbox match controls, 2026-11-21

Open `?match&type=sandbox&debug&inspector` for local roster, supplies and turn controls. The match fixes its
type at startup. Ordinary local sessions refuse mutation commands, and network and ranked paths reject
sandbox setups. [Operator controls](../specs/game/scenes/match.md#sandbox-controls).

The RTX 3070 browser check exercised all three Inspector groups, a second-generation bot on team 2 and a
wrong-team kill refusal. It also opened an ordinary debug match and verified that both its panel and console
mutation commands were absent. Run it with `pnpm --dir apps/game exec bun run e2e/run.ts --only dev:sandbox`.

The independent review passed the resolver, Rust command, console and Inspector DOM checks. The production
bundle scan found zero lever markers and the debug build contained the sandbox panel.
