# T-177: What a waiting player sees and controls while another player has the turn

- **Goal:** G2
- **Agent:** re-analyst (read-only research first)
- **Oracle:** PASS when `docs/research/` gains a section (new page or `camera.md`) that answers, each claim cited by
  script path:line or binary address, unverified claims marked `HYPOTHESIS`:
  1. **View:** what the camera of a player who is not acting shows during another player's turn, including the shot
     and the explosion. Is it a mirror of the acting player's camera, its own orbit or follow camera on the acting bot or
     projectile, or something else? Who drives it (server-ghosted camera object, client script, engine code)?
  2. **Control:** every input a waiting player has: key binds and `commandToServer` calls allowed or blocked outside
     the turn (move, aim, fire, weapon select, chat, menus, free-look, free-fly or observer camera, switching to a
     teammate bot's view, zoom). Name the gate for each (script check, server state, engine flag).
  3. **States:** whether the camera is a state machine (for example mirror, free camera, own-bot view) and, if so,
     every state, the input or event that enters and leaves each, and whether the player can return to the live view.
     Draw it as a table or diagram.
  4. **Port gap:** what the port does now for a waiting player, and a list of differences, filed as follow-up task
     texts in `work/t-177/followups.md` (the orchestrator files them).
     Evidence order: decompiled scripts and binary first; a memory read or capture of the original only to validate;
     owner descriptions only say where to look.
- **Attempts:** 1/3
- **Depends on:** —

## Objective

Know, from the original's code, what every other player sees and can do while they wait for their turn, so the port
can match it.

## Done when

- [x] Oracle item 1
- [x] Oracle item 2
- [x] Oracle item 3
- [x] Oracle item 4

## Notes / evidence

- Owner question (2026-11-09), where to look only: do waiting players watch a mirror of the live action, or can they
  leave it, fly around or look from their other bots' perspective, and then return to the live view?
- Start from `docs/research/camera.md` (T-169 measured the orbit camera on the live original), the decompiled
  scripts (`docs/research/scripts.md`), and the turn flow in `game.cs`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, static)

- Method: decompiled scripts (`game.cs`, `weapon.cs`, `editor.cs`, `default.bind.cs`), stock `camera.cc`, `camera.md`
  binary rows, port source. No Proton launch.
- Result: PASS on items 1-4 as research. Page `docs/research/waiting-player.md`; follow-up texts in
  `work/t-177/followups.md`. Verdict: a waiting player has its own `Camera` in server-scripted orbit mode on the acting
  bot, projectile, impact point or item; mouse orbits, nothing else changes the view; `Tab` only picks the next-turn bot;
  fly camera is unreachable (`isSecureBuild()` true). Port gives the chase camera before the shot.
- Open `HYPOTHESIS`: decoy `isControllable`; zoom effect on the orbit camera.
