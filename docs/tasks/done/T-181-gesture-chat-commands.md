# T-181: Gestures as chat commands (`/1` to `/10`)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) Bun tests show that a chat line `/1` to `/10` submitted with Enter plays gesture N through
  T-179's sim command and is not sent as a chat message, and that the Ctrl+digit gesture bind is gone; (2) the handling
  of any other `/` line follows the original's `messageHud.cs` and `chatHud.cs` (cited), with a test; (3) the owner's
  decision is recorded in `research/play-gui.md` (chat) and here; and (4) `test:e2e`, Classic 10/10, `test:e2e:mvp`
  7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-179, T-180

## Objective

A player plays gesture N by typing `/N` (1 to 10) in the chat and pressing Enter, instead of the original's Ctrl+1..0
bind, which the browser reserves for tab switching.

## Done when

- [x] Parser: `/1`..`/10` map to gestures 1..10 and reach the sim through T-179's command (Bun test)
- [x] A `/N` line is consumed as a command, never sent as chat (Bun test)
- [x] The Ctrl+digit gesture bind is removed (Bun test)
- [x] Other `/` lines handled as the original's scripts do (cited, Bun test)
- [x] Owner decision recorded in `research/play-gui.md` (chat section)
- [x] Suites pass (orchestrator)

## Notes / evidence

- **Owner decision (2026-11-09):** gestures are chat commands, `/1` to `/10` then Enter, a deliberate deviation from
  the original's input (`ctrl 1..0` bind, see T-179). The browser reserves Ctrl+digit for tab switching.
- Rules otherwise unchanged, from T-179's port: `game.cs:1175` `serverCmdPlayGr`, `player.cs:1401`; any client at any
  time; a dead bot does nothing; no cooldown.
- Answered: no `/` command in the original; `messageHud.cs:104-110` sends every non-empty trimmed line, `server/message.cs:60-65` only clamps and broadcasts. An unknown `/x` is therefore sent as text.

## Questions

## Attempt log

### Attempt 1 (2026-11-09)

- Added `shell/hud/chat-commands.ts` (+ test), `chat-store` `onGesture` (a `/N` line is consumed, not sent or logged), `controls.gesture(n)`, wired in `renderer/match-engine.ts`; removed the Ctrl+digit bind (chord now unbound); `/x` and `/0`, `/11` stay chat text.
- Checks: `bun test src/match src/shell/hud` 245 pass; game typecheck and lint clean; Prettier applied. Suites not run (orchestrator).

- **Orchestrator review (2026-11-09): PASS.** Diff read: Ctrl returns early only on tray digit codes; `/N` is
  consumed before sending. Suites on this tree (`work/s-0109d/`): Classic 10/10, e2e exit 0, MVP 7/7 twice, presets
  PASS, `waiting-camera` 6/6, completion line exit 0. Done.
