# Orchestrator session, 2026-11-09 (afternoon): T-165, T-176, T-177 done, T-132 partial, T-178 to T-180

The owner asked for T-132, T-165 and T-175's gaps in parallel, then added T-177 (what a waiting player sees). The
worker cap was four, and heavy jobs ran at 16 GB each, one at a time under `work/.heavy.lock`. The session ends on
the owner's request: this machine's Helium cannot load any page, localhost included. The owner suspects the
network setup and restarts the machine after this handoff.

## What landed

| Task                | Result                                                                                                                                                                                                                                                                      | Commit    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| T-172               | Particle lifetimes quantised as the client holds them (`>> 5`). The owner dropped the side-by-side look comparison: emitters are random, and the code and data match the original's.                                                                                        | `abfc1c3` |
| T-165               | Fixed binary sim frame read in place (ADR 0024, **accepted by the owner**). Radar, sun flare and smoke trail draw single-pass, and empty particle layers are hidden. 87-90 KB per drawn frame against 100.6 KB; bound 92 KB. The 4 KB target is out of reach in three r186. | `f1952e3` |
| T-176               | Classic HUD: name tags scale with the 4:3 box; chat, broadcast line, lag icon and crosshair are ported; a waiting client hides the tray (HideInv). Classic row 1 re-blessed for the name tag only (viewed).                                                                 | `2ff855c` |
| T-132               | Classic to Modern preset switch with selective bloom, resources back to baseline. ADR 0018 `programsSize` amendment **accepted by the owner**. Items 1-4, 6 and 7 pass; **item 5 open**.                                                                                    | `9350d99` |
| T-177               | A waiting player has its own server-scripted orbit camera (`game.cs:523`, `850-864`); there is no free camera or other-bot view. Filed T-178, T-179 and T-180.                                                                                                              | `f1e7ce6` |
| T-178, T-179, T-180 | Waiting player's orbit camera, gestures, HUD feeds and networked chat.                                                                                                                                                                                                      | `4956661` |

## This session's last commits

- `ad85a53`: T-132 item 5 tooling (`e2e/perf.ts --real-display`) and ADR 0024 marked Accepted.
- `4956661`: T-178 (a waiting client orbits the acting bot; its mouse moves only the orbit), T-179 (gestures 1-10 as a
  sim command, `GestureStarted` event code 11) and T-180 (chat in MessagePack on the reliable channel, kill lines from
  the damage kind and victim client, lag icon and crosshair feeds). They are in one commit because their sim, frame
  and `match-engine.ts` hunks interleave.
- Suites on that tree (`work/s-0109c/`): e2e exit 0, Classic 10/10, MVP 7/7 twice, presets PASS, `waiting-camera`
  6/6 after an orchestrator check change (a waiting client may show the end-of-turn `item` orbit in `starting`,
  `game.cs:837-848`), completion line exit 0.
- Not committed (not ours): `.agents/`, `.claude/skills/`, `console.log`, `r4949.txt`, `skills-lock.json`.

## Open

- **T-132 item 5:** bloom's on-minus-off GPU ms on the RTX 3070 at the ADR 0012 reference clocks. The tooling is
  ready: `cd apps/game && bun run e2e/perf.ts --real-display`, without `--native`, which drops the Wayland and mute
  flags. The window caption is `botzin-perf`. Both remote routes failed:
  - Headed agent-browser on the Wayland display hung at `open` (os error 11), twice.
  - Claude in Chrome got `ERR_CONNECTION_REFUSED` on localhost. `list_connected_browsers` reported macOS, but the
    owner then found that this host's Helium loads no page at all.

  After the restart, first check that Helium on this host loads `http://127.0.0.1:<port>/`. Details:
  memory `reference-chrome-gpu-timing.md`, `work/t-132/perf/`.

- **Gestures key (T-179):** the original's `Ctrl+1..8` very likely collide with the browser's tab shortcuts, which a
  page cannot override. The owner should choose a key. Ask.
- **Host load:** the MVP suite's two SwiftShader browsers use about 11 of the 16 cores, and Steam's
  `fossilize_replay` used 4 more, which starved Helium. Do not run browser suites while the owner uses the machine.
- **Orphans to watch:** a failed `perf.ts` run leaves its `bun run dev` server behind. `astro dev` (7.4) registers a
  background server, and `astro dev stop` stops it. A `pkill -f` pattern can match the calling shell's own command
  line; anchor it.

## Owner decisions this session

- T-172: the explosion look is accepted on code and data parity, because random emitters make frames incomparable.
- Workers: up to four; heavy jobs at `MemoryMax=16G`, one at a time.
- ADR 0018 amendment (`total - programsSize`) accepted; ADR 0024 accepted.
- No LAN dev server for timing: the connected browser looked remote. That route is moot until Helium works.

## Next three

1. After the restart: T-132 item 5 on the real GPU, then close T-132.
2. The gestures key choice (T-179 follow-up), if the owner wants one.
3. The owner's next queue: other weapons, bots and maps.
